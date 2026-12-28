<?php
declare(strict_types=1);

if (!defined('EVENT_APP')) { http_response_code(403); exit; }

// ===============================================================
// پورتال کارفرما: لینک امن فقط‌خواندنی + تایید آنلاین پیش‌فاکتور
// توکن ۳۲ بایتی تصادفی است؛ اطلاعات تیم (نام، تلفن، شبا) و لاگ‌ها نمایش داده نمی‌شوند.
// ===============================================================
$ROUTES += [
    'portal_enable'   => ['h_portal_enable', 'office', 'POST'],
    'portal_disable'  => ['h_portal_disable', 'office', 'POST'],
    'portal_view'     => ['h_portal_view', 'public', 'GET'],
    'portal_approve'  => ['h_portal_approve', 'public', 'POST'],
];

function h_portal_enable(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    $ev = event_access($user, $eventId, 'finance');
    $token = (!empty($in['regenerate']) || !$ev['portal_token']) ? bin2hex(random_bytes(32)) : $ev['portal_token'];
    q('UPDATE events SET portal_token = ? WHERE id = ?', [$token, $eventId]);
    if ($token !== $ev['portal_token']) log_action($eventId, $ev['portal_token'] ? 'لینک پورتال کارفرما تعویض شد (لینک قبلی باطل شد).' : 'لینک پورتال کارفرما ساخته شد.');
    return ['success' => true, 'token' => $token];
}

function h_portal_disable(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    event_access($user, $eventId, 'finance');
    q('UPDATE events SET portal_token = NULL WHERE id = ?', [$eventId]);
    log_action($eventId, 'لینک پورتال کارفرما غیرفعال شد.');
    return ['success' => true];
}

function portal_event_or_fail($token): array
{
    $token = is_string($token) ? $token : '';
    $ip = client_ip();
    $fails = (int)q_val("SELECT COUNT(*) FROM login_attempts WHERE ip = ? AND username = '#portal' AND created_at > (NOW() - INTERVAL 15 MINUTE)", [$ip]);
    if ($fails >= 20) throw new ApiError('تعداد درخواست‌های نامعتبر زیاد است. کمی بعد دوباره تلاش کنید.', 429);
    $ev = preg_match('/^[a-f0-9]{64}$/', $token) ? q_one('SELECT e.*, o.name AS org_name, o.logo AS org_logo, v.name AS venue_name, v.address AS venue_address, v.gps_link AS venue_gps FROM events e LEFT JOIN organizations o ON o.id = e.org_id LEFT JOIN venues v ON v.id = e.venue_id WHERE e.portal_token = ? AND e.is_template = 0', [$token]) : null;
    if (!$ev) {
        q("INSERT INTO login_attempts (ip, username) VALUES (?, '#portal')", [$ip]);
        throw new ApiError('این لینک معتبر نیست یا غیرفعال شده است.', 404);
    }
    return $ev;
}

function h_portal_view(array $in): array
{
    $ev = portal_event_or_fail($in['token'] ?? '');
    $id = (int)$ev['id'];
    $fin = event_finance($id, $ev);
    $phases = [];
    foreach (q_all('SELECT timing_tag, COUNT(*) AS total, SUM(is_done = 1) AS done FROM event_tasks WHERE event_id = ? GROUP BY timing_tag', [$id]) as $r) {
        $phases[] = ['phase' => $r['timing_tag'] ?: 'سایر', 'total' => (int)$r['total'], 'done' => (int)$r['done']];
    }
    $ord = fn($p) => ($i = array_search($p, TIMINGS, true)) === false ? 99 : $i;
    usort($phases, fn($a, $b) => $ord($a['phase']) <=> $ord($b['phase']));
    return [
        'event' => [
            'id' => $id, 'title' => $ev['title'], 'status' => $ev['status'], 'status_label' => EVENT_STATUSES[$ev['status']] ?? $ev['status'],
            'start_date' => $ev['start_date'], 'end_date' => $ev['end_date'], 'guest_count' => (int)$ev['guest_count'],
            'org_name' => $ev['org_name'], 'org_logo' => $ev['org_logo'], 'venue_name' => $ev['venue_name'], 'venue_address' => $ev['venue_address'], 'venue_gps' => $ev['venue_gps'],
            'contact_name' => $ev['contact_name'], 'discount' => $ev['discount'], 'tax_percent' => $ev['tax_percent'],
            'client_approved_at' => $ev['client_approved_at'], 'client_approved_name' => $ev['client_approved_name'], 'client_note' => $ev['client_note'],
            'client_approved_total' => $ev['client_approved_total'], 'approval_outdated' => approval_outdated($id, $ev),
        ],
        'invoice_hash' => invoice_hash($id, $ev),
        'services' => q_all('SELECT service_name, cost_type, unit, qty, unit_price, frozen_price FROM event_services WHERE event_id = ? ORDER BY id', [$id]),
        'payments' => q_all('SELECT amount, paid_at, method FROM payments WHERE event_id = ? ORDER BY paid_at', [$id]),
        'fin' => ['subtotal' => $fin['subtotal'], 'discount' => $fin['discount'], 'tax' => $fin['tax'], 'total' => $fin['total'], 'paid' => $fin['paid'], 'remaining' => $fin['remaining'], 'tbd' => $fin['tbd']],
        'phases' => $phases,
    ];
}

function h_portal_approve(array $in): array
{
    $ev = portal_event_or_fail($in['token'] ?? '');
    $id = (int)$ev['id'];
    $name = in_str($in, 'name', 100, true, 'نام تاییدکننده');
    $note = in_str($in, 'note', 1000, false, 'توضیحات');
    $pdo = db();
    $pdo->beginTransaction();
    $ev = q_one('SELECT * FROM events WHERE id = ? FOR UPDATE', [$id]);
    if ($ev['status'] === 'cancelled') throw new ApiError('این رویداد لغو شده است و پیش‌فاکتور آن قابل تایید نیست.', 409);
    $hash = invoice_hash($id, $ev);
    $fin = event_finance($id, $ev);
    $total = $fin['total'];
    // مبلغ نهایی تا وقتی ردیف بدون قیمت مانده معلوم نیست؛ پس چیزی برای تایید وجود ندارد
    if ($fin['tbd'] > 0) throw new ApiError("قیمت {$fin['tbd']} ردیف هنوز نهایی نشده است. پس از تکمیل قیمت‌ها می‌توانید پیش‌فاکتور را تایید کنید.", 409);
    if ($total > MAX_MONEY) throw new ApiError('مبلغ فاکتور بیش از حد بزرگ است. با مجری رویداد تماس بگیرید.', 409);
    $again = !empty($ev['client_approved_at']);
    if ($again && !approval_outdated($id, $ev)) throw new ApiError('این پیش‌فاکتور قبلاً تایید شده است.');
    // فقط همان نسخه‌ای تایید می‌شود که کارفرما روی صفحه دیده است
    $seen = is_string($in['invoice_hash'] ?? null) ? $in['invoice_hash'] : '';
    if ($seen !== '' && !hash_equals($hash, $seen)) throw new ApiError('پیش‌فاکتور در همین فاصله تغییر کرده است. نسخه جدید را ببینید و دوباره تایید کنید.', 409);
    q('UPDATE events SET client_approved_at = NOW(), client_approved_name = ?, client_note = ?, client_approved_total = ?, client_approved_hash = ? WHERE id = ?', [$name, $note ?: null, $total, $hash, $id]);
    $what = ($again ? 'نسخه جدید پیش‌فاکتور' : 'پیش‌فاکتور') . ' به مبلغ ' . number_format($total) . ' تومان';
    q('INSERT INTO event_logs (event_id, user_name, action) VALUES (?, ?, ?)', [$id, 'کارفرما: ' . $name, "{$what} از طریق پورتال کارفرما تایید شد." . ($note ? " توضیح: $note" : '')]);
    notify_event_managers($id, "کارفرما ({$name}) {$what} برای رویداد «{$ev['title']}» را تایید کرد.", 'success', $id, 'portal');
    $pdo->commit();
    return ['success' => true];
}

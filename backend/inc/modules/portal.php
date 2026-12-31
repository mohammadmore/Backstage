<?php
declare(strict_types=1);

if (!defined('EVENT_APP')) { http_response_code(403); exit; }

// ===============================================================
// پورتال کارفرما: لینک امن با پیش‌فاکتور و تایید آنلاین، مراحل کار، برنامه، اقساط، پیام و فایل دوطرفه
// توکن ۳۲ بایتی تصادفی است؛ اطلاعات تیم (نام، تلفن، شبا) و لاگ‌ها نمایش داده نمی‌شوند.
// ===============================================================
$ROUTES += [
    'portal_enable'   => ['h_portal_enable', 'office', 'POST'],
    'portal_disable'  => ['h_portal_disable', 'office', 'POST'],
    'portal_view'     => ['h_portal_view', 'public', 'GET'],
    'portal_approve'  => ['h_portal_approve', 'public', 'POST'],
    'portal_message'  => ['h_portal_message', 'public', 'POST'],
    'portal_upload'   => ['h_portal_upload', 'public', 'POST'],
    'portal_file'     => ['h_portal_file', 'public', 'GET'],
    'portal_settings' => ['h_portal_settings', 'office', 'POST'],
    'portal_send_link'=> ['h_portal_send_link', 'office', 'POST'],
    'portal_thread'   => ['h_portal_thread', 'office', 'GET'],
    'portal_reply'    => ['h_portal_reply', 'office', 'POST'],
];

function h_portal_enable(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    $ev = event_access($user, $eventId, 'finance');
    remember_site_url();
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
    $gs = q_one("SELECT COUNT(*) AS total, COALESCE(SUM(rsvp = 'yes'), 0) AS yes, COALESCE(SUM(rsvp = 'no'), 0) AS no, COALESCE(SUM(checked_in_at IS NOT NULL), 0) AS checked_in FROM guests WHERE event_id = ?", [$id]);
    $mgr = get_setting('portal_manager', '0') === '1' && $ev['manager_id'] ? q_one('SELECT full_name AS name, phone FROM users WHERE id = ?', [$ev['manager_id']]) : null;
    $program = array_values(array_filter(program_rows([$ev])[$id] ?? [], fn($p) => (int)$p['client_visible'] === 1));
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
        'milestones' => portal_milestones($ev, $fin),
        'program' => array_map(fn($p) => ['starts_at' => $p['starts_at'], 'duration_min' => $p['duration_min'], 'title' => $p['title'], 'place' => $p['place'], 'done' => $p['done_at'] !== null], $program),
        'plan' => plan_rows($id, (float)$fin['paid']),
        'pay_to' => ['card' => (string)get_setting('pay_card', ''), 'iban' => (string)get_setting('pay_iban', ''), 'owner' => (string)get_setting('pay_owner', '')],
        'contact' => ['studio_phone' => (string)get_setting('studio_phone', ''), 'manager' => $mgr],
        'files' => q_all('SELECT id, orig_name, mime, size, created_at, from_client FROM attachments WHERE event_id = ? AND (client_visible = 1 OR from_client = 1) ORDER BY id DESC', [$id]),
        'max_bytes' => max_attachment_bytes(),
        'messages' => q_all('SELECT id, from_client, kind, author, body, created_at FROM portal_messages WHERE event_id = ? ORDER BY id', [$id]),
        'guest_stats' => $gs,
        'guests' => (int)$ev['portal_guests'] === 1 ? q_all('SELECT full_name, organization, category, rsvp, checked_in_at IS NOT NULL AS checked_in FROM guests WHERE event_id = ? ORDER BY full_name', [$id]) : [],
    ];
}

/** مراحل قابل فهم برای کارفرما به‌جای تعداد وظایف داخلی: done | now | next */
function portal_milestones(array $ev, array $fin): array
{
    $id = (int)$ev['id'];
    $open = [];
    foreach (q_all('SELECT timing_tag, SUM(is_done = 0) AS open FROM event_tasks WHERE event_id = ? GROUP BY timing_tag', [$id]) as $r) $open[$r['timing_tag']] = (int)$r['open'];
    $now = time();
    $w = event_window($ev['start_date'], $ev['end_date']);
    $over = $ev['status'] === 'completed' || ($w && $now > $w[1]);
    $steps = [
        ['تایید پیش‌فاکتور', !empty($ev['client_approved_at']) && !approval_outdated($id, $ev)],
        ['دریافت پرداخت اول', (float)$fin['paid'] > 0],
        ['برنامه‌ریزی و هماهنگی', isset($open['پیش‌تولید']) && $open['پیش‌تولید'] === 0],
        ['آماده‌سازی نهایی محل', isset($open['روز قبل از رویداد']) && $open['روز قبل از رویداد'] === 0],
        ['برگزاری رویداد', (bool)$over],
    ];
    if (isset($open['پس‌تولید'])) $steps[] = ['تحویل عکس، فیلم و گزارش', $over && $open['پس‌تولید'] === 0];
    $out = []; $current = false;
    foreach ($steps as $i => [$label, $done]) {
        // پس از برگزاری، مرحله‌های آماده‌سازی گذشته‌اند حتی اگر تیم تیک نزده باشد
        if ($over && in_array($i, [2, 3], true)) $done = true;
        $state = $done ? 'done' : ($current ? 'next' : 'now');
        if (!$done) $current = true;
        $out[] = ['label' => $label, 'state' => $state];
    }
    return $out;
}

const PORTAL_KINDS = ['question' => 'سوال', 'change' => 'درخواست تغییر', 'receipt' => 'رسید پرداخت', 'message' => 'پیام'];
const PORTAL_MAX_FILES = 60;

/** سقف پیام و فایل کارفرما در ساعت، تا لینک لورفته رویداد را پر نکند */
function portal_throttle(int $eventId): void
{
    if ((int)q_val('SELECT COUNT(*) FROM portal_messages WHERE event_id = ? AND from_client = 1 AND created_at > (NOW() - INTERVAL 1 HOUR)', [$eventId]) >= 30) throw new ApiError('تعداد پیام‌ها زیاد است. کمی بعد دوباره تلاش کنید یا تماس بگیرید.', 429);
}

function portal_add_message(array $ev, string $kind, string $name, string $body): void
{
    q('INSERT INTO portal_messages (event_id, from_client, kind, author, body) VALUES (?, 1, ?, ?, ?)', [$ev['id'], $kind, $name, $body]);
    q('INSERT INTO event_logs (event_id, user_name, action) VALUES (?, ?, ?)', [$ev['id'], 'کارفرما: ' . $name, PORTAL_KINDS[$kind] . ' از صفحه کارفرما: ' . mb_substr($body, 0, 300)]);
    notify_event_managers((int)$ev['id'], PORTAL_KINDS[$kind] . " از کارفرما ({$name}) در رویداد «{$ev['title']}»: " . mb_substr($body, 0, 160), $kind === 'change' ? 'issue' : 'info', (int)$ev['id'], 'portal');
}

function h_portal_message(array $in): array
{
    $ev = portal_event_or_fail($in['token'] ?? '');
    portal_throttle((int)$ev['id']);
    $kind = in_array($in['kind'] ?? '', ['question', 'change', 'message'], true) ? $in['kind'] : 'message';
    portal_add_message($ev, $kind, in_str($in, 'name', 100, true, 'نام'), in_str($in, 'body', 2000, true, 'متن پیام'));
    return ['success' => true];
}

function h_portal_upload(array $in): array
{
    $ev = portal_event_or_fail($in['token'] ?? '');
    $id = (int)$ev['id'];
    portal_throttle($id);
    $name = in_str($in, 'name', 100, true, 'نام');
    $kind = ($in['kind'] ?? '') === 'receipt' ? 'receipt' : 'message';
    if ((int)q_val('SELECT COUNT(*) FROM attachments WHERE event_id = ? AND from_client = 1', [$id]) >= PORTAL_MAX_FILES) throw new ApiError('تعداد فایل‌های این رویداد به حداکثر رسیده است. با مجری تماس بگیرید.');
    [, $orig] = store_upload($id, null, 'کارفرما: ' . mb_substr($name, 0, 80), null, true);
    $note = in_str($in, 'note', 500, false, 'توضیح');
    portal_add_message($ev, $kind, $name, "فایل «{$orig}» فرستاده شد." . ($note !== '' ? "\n" . $note : ''));
    return ['success' => true];
}

function h_portal_file(array $in): array
{
    $ev = portal_event_or_fail($in['token'] ?? '');
    $a = q_one('SELECT * FROM attachments WHERE id = ? AND event_id = ? AND (client_visible = 1 OR from_client = 1)', [in_id($in, 'id', 'فایل'), $ev['id']]) ?? throw new ApiError('فایل یافت نشد.', 404);
    return send_attachment($a, !empty($in['inline']));
}

// ---------- سمت تیم ----------
function h_portal_settings(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    event_access($user, $eventId, 'finance');
    if (array_key_exists('contact_phone', $in)) q('UPDATE events SET contact_phone = ? WHERE id = ?', [in_phone($in, 'contact_phone', 'موبایل کارفرما', true) ?: null, $eventId]);
    if (array_key_exists('portal_guests', $in)) q('UPDATE events SET portal_guests = ? WHERE id = ?', [in_bool($in, 'portal_guests') ? 1 : 0, $eventId]);
    return ['success' => true];
}

/** پیامک لینک صفحه رویداد به کارفرما (دستی؛ به روشن بودن خبرهای خودکار وابسته نیست) */
function h_portal_send_link(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    $ev = event_access($user, $eventId, 'finance');
    if (!$ev['portal_token']) throw new ApiError('ابتدا لینک پورتال را بسازید.');
    if (!$ev['contact_phone']) throw new ApiError('موبایل کارفرما ثبت نشده است.');
    if (sms_provider() === 'none') throw new ApiError('سرویس پیامک در تنظیمات غیرفعال است. لینک را کپی و خودتان بفرستید.');
    remember_site_url();
    $text = in_str($in, 'text', 300, false, 'متن') ?: "صفحه رویداد «{$ev['title']}» آماده است. پیش‌فاکتور، برنامه و فایل‌ها را اینجا ببینید:";
    if (!sms_queue($ev['contact_phone'], $text . portal_link_line($ev))) throw new ApiError('شماره موبایل کارفرما معتبر نیست.');
    q('UPDATE events SET client_notified_hash = ? WHERE id = ?', [invoice_hash($eventId, $ev), $eventId]);
    log_action($eventId, 'لینک صفحه رویداد با پیامک برای کارفرما فرستاده شد.');
    return ['success' => true];
}

function h_portal_thread(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    event_access($user, $eventId, 'finance');
    $rows = q_all('SELECT id, from_client, kind, author, body, created_at, seen_at FROM portal_messages WHERE event_id = ? ORDER BY id', [$eventId]);
    q('UPDATE portal_messages SET seen_at = NOW() WHERE event_id = ? AND from_client = 1 AND seen_at IS NULL', [$eventId]);
    return ['messages' => $rows, 'files' => q_all('SELECT id, orig_name, mime, size, created_at, uploaded_by, from_client, client_visible FROM attachments WHERE event_id = ? AND (client_visible = 1 OR from_client = 1) ORDER BY id DESC', [$eventId]), 'sms' => sms_enabled('client')];
}

function h_portal_reply(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    $ev = event_access($user, $eventId, 'finance');
    $body = in_str($in, 'body', 2000, true, 'متن پاسخ');
    q("INSERT INTO portal_messages (event_id, from_client, kind, author, body) VALUES (?, 0, 'message', ?, ?)", [$eventId, $user['full_name'], $body]);
    $sent = sms_to_client($ev, "پاسخ تازه درباره رویداد «{$ev['title']}»: " . mb_substr($body, 0, 150), true);
    return ['success' => true, 'sms' => $sent];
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

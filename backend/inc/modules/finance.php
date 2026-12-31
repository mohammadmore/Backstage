<?php
declare(strict_types=1);

if (!defined('EVENT_APP')) { http_response_code(403); exit; }

// ===============================================================
// پرداخت‌ها و اقساط، دستمزد نیروها، تسویه، گزارش‌ها، امتیازدهی
// ===============================================================
$ROUTES += [
    'add_payment'      => ['h_add_payment', 'office', 'POST'],
    'edit_payment'     => ['h_edit_payment', 'office', 'POST'],
    'delete_payment'   => ['h_delete_payment', 'office', 'POST'],
    'set_staff_fee'    => ['h_set_staff_fee', 'office', 'POST'],
    'fill_default_fees'=> ['h_fill_default_fees', 'office', 'POST'],
    'mark_fee_paid'    => ['h_mark_fee_paid', 'office', 'POST'],
    'delete_staff_fee' => ['h_delete_staff_fee', 'office', 'POST'],
    'get_payouts'      => ['h_get_payouts', 'office', 'GET'],
    'get_reports'      => ['h_get_reports', 'office', 'GET'],
    'rate'             => ['h_rate', 'planner', 'POST'],
];

// نام همکار در ردیف دستمزد، حتی اگر حساب او حذف شده باشد (u = users، f = event_staff_fees)
const FEE_NAME_SQL = "COALESCE(u.full_name, CONCAT(f.staff_name, ' (حذف‌شده)'), 'همکار حذف‌شده')";

function in_date(array $in, string $key, string $label): ?string
{
    $v = trim(to_en_digits((string)($in[$key] ?? '')));
    if ($v === '') return null;
    $v = substr(str_replace('T', ' ', $v), 0, 10);
    $d = DateTime::createFromFormat('!Y-m-d', $v);
    if (!$d || $d->format('Y-m-d') !== $v) throw new ApiError("$label نامعتبر است.");
    return $v;
}

// ---------- پرداخت‌ها ----------
/** بازپرداخت با مبلغ منفی در همان جدول ذخیره می‌شود؛ پس جمع پرداخت‌ها همیشه خالص دریافتی است */
function payment_fields(array $in): array
{
    $amount = in_money($in, 'amount', 'مبلغ');
    if (!$amount || $amount <= 0) throw new ApiError('مبلغ پرداخت را وارد کنید.');
    $date = in_date($in, 'paid_at', 'تاریخ پرداخت') ?? date('Y-m-d');
    $method = in_str($in, 'method', 50, false, 'روش پرداخت');
    if ($method !== '' && !in_array($method, PAYMENT_METHODS, true)) $method = 'سایر';
    $note = in_str($in, 'note', 255, false, 'توضیح');
    return [in_bool($in, 'is_refund') ? -$amount : $amount, $date, $method ?: null, $note ?: null];
}

/** «پرداخت ۱٬۰۰۰ تومانی» یا «بازپرداخت ۱٬۰۰۰ تومانی» */
function payment_label(float $amount): string
{
    return ($amount < 0 ? 'بازپرداخت ' : 'پرداخت ') . number_format(abs($amount)) . ' تومانی';
}

/** جمع پرداخت‌ها پس از تغییر نباید منفی شود (بازپرداخت بیشتر از دریافتی)؛ رویداد قفل می‌شود تا دو ثبت هم‌زمان از آن رد نشوند */
function assert_paid_after(int $eventId, float $delta): void
{
    q_one('SELECT id FROM events WHERE id = ? FOR UPDATE', [$eventId]);
    $paid = (float)q_val('SELECT COALESCE(SUM(amount), 0) FROM payments WHERE event_id = ?', [$eventId]);
    if ($delta < 0 && $paid + $delta < -0.001) throw new ApiError('جمع بازپرداخت‌ها از مبلغ دریافت‌شده (' . number_format($paid) . ' تومان) بیشتر می‌شود.');
}

function h_add_payment(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    event_access($user, $eventId, 'finance');
    [$amount, $date, $method, $note] = payment_fields($in);
    $pdo = db();
    $pdo->beginTransaction();
    assert_paid_after($eventId, $amount);
    q('INSERT INTO payments (event_id, amount, paid_at, method, note, created_by) VALUES (?, ?, ?, ?, ?, ?)', [$eventId, $amount, $date, $method, $note, $user['full_name']]);
    log_action($eventId, payment_label($amount) . ($method ? " ($method)" : '') . ' ثبت شد.');
    $pdo->commit();
    return ['success' => true, 'fin' => event_finance($eventId)];
}

function h_edit_payment(array $in, array $user): array
{
    $id = in_id($in, 'id', 'پرداخت');
    $eventId = (int)q_val('SELECT event_id FROM payments WHERE id = ?', [$id]);
    if (!$eventId) throw new ApiError('پرداخت یافت نشد.', 404);
    event_access($user, $eventId, 'finance');
    [$amount, $date, $method, $note] = payment_fields($in);
    $pdo = db();
    $pdo->beginTransaction();
    $p = q_one('SELECT * FROM payments WHERE id = ? FOR UPDATE', [$id]);
    if (!$p) throw new ApiError('پرداخت یافت نشد.', 404);
    assert_paid_after($eventId, $amount - (float)$p['amount']);
    q('UPDATE payments SET amount = ?, paid_at = ?, method = ?, note = ? WHERE id = ?', [$amount, $date, $method, $note, $id]);
    $changes = [];
    if (abs($amount - (float)$p['amount']) >= 0.01) $changes[] = 'مبلغ به ' . payment_label($amount);
    if ($date !== $p['paid_at']) $changes[] = "تاریخ از {$p['paid_at']} به {$date}";
    if ($method !== $p['method']) $changes[] = 'روش از «' . ($p['method'] ?: '—') . '» به «' . ($method ?: '—') . '»';
    if ($note !== $p['note']) $changes[] = 'توضیح';
    if ($changes) log_action($eventId, payment_label((float)$p['amount']) . " مورخ {$p['paid_at']} ویرایش شد: " . implode('، ', $changes) . '.');
    $pdo->commit();
    return ['success' => true, 'fin' => event_finance($eventId)];
}

function h_delete_payment(array $in, array $user): array
{
    $p = q_one('SELECT * FROM payments WHERE id = ?', [in_id($in, 'id', 'پرداخت')]);
    if (!$p) throw new ApiError('پرداخت یافت نشد.', 404);
    event_access($user, (int)$p['event_id'], 'finance');
    $pdo = db();
    $pdo->beginTransaction();
    assert_paid_after((int)$p['event_id'], -(float)$p['amount']);
    q('DELETE FROM payments WHERE id = ?', [$p['id']]);
    log_action((int)$p['event_id'], payment_label((float)$p['amount']) . ' مورخ ' . $p['paid_at'] . ' حذف شد.');
    $pdo->commit();
    return ['success' => true];
}

// ---------- دستمزد نیروها ----------
function h_set_staff_fee(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    event_access($user, $eventId, 'finance');
    $uid = in_id($in, 'user_id', 'همکار');
    $u = q_one('SELECT id, full_name FROM users WHERE id = ? AND ' . staff_role_sql(), [$uid]);
    if (!$u) throw new ApiError('همکار یافت نشد.');
    $amount = in_money($in, 'amount', 'دستمزد') ?? 0;
    $note = in_str($in, 'note', 255, false, 'توضیح');
    $pdo = db();
    $pdo->beginTransaction();
    $old = q_one('SELECT amount, paid_at FROM event_staff_fees WHERE event_id = ? AND user_id = ? FOR UPDATE', [$eventId, $uid]);
    if ($old && $old['paid_at'] && abs((float)$old['amount'] - $amount) >= 0.01) {
        throw new ApiError("دستمزد «{$u['full_name']}» قبلاً به مبلغ " . number_format((float)$old['amount']) . ' تومان تسویه شده است. برای تغییر مبلغ، ابتدا تسویه را لغو کنید.');
    }
    q('INSERT INTO event_staff_fees (event_id, user_id, amount, note) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE amount = VALUES(amount), note = VALUES(note)', [$eventId, $uid, $amount, $note ?: null]);
    if (!$old) log_action($eventId, "دستمزد «{$u['full_name']}» برای این رویداد " . number_format($amount) . ' تومان ثبت شد.');
    elseif (abs((float)$old['amount'] - $amount) >= 0.01) log_action($eventId, "دستمزد «{$u['full_name']}» " . money_change((float)$old['amount'], $amount) . ' تغییر کرد.');
    $pdo->commit();
    return ['success' => true];
}

/** پر کردن دستمزد پیش‌فرض برای همه نیروهای درگیر که هنوز دستمزد ندارند */
function h_fill_default_fees(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    event_access($user, $eventId, 'finance');
    $n = q('INSERT IGNORE INTO event_staff_fees (event_id, user_id, amount)
        SELECT DISTINCT ?, u.id, COALESCE(u.default_fee, 0) FROM event_tasks t JOIN users u ON u.id = t.assignee_id WHERE t.event_id = ?', [$eventId, $eventId])->rowCount();
    if ($n) log_action($eventId, "دستمزد پیش‌فرض برای {$n} همکار ثبت شد.");
    return ['success' => true, 'added' => $n];
}

function h_mark_fee_paid(array $in, array $user): array
{
    $f = q_one('SELECT f.*, ' . FEE_NAME_SQL . ' AS full_name FROM event_staff_fees f LEFT JOIN users u ON u.id = f.user_id WHERE f.id = ?', [in_id($in, 'id', 'دستمزد')]);
    if (!$f) throw new ApiError('ردیف دستمزد یافت نشد.', 404);
    event_access($user, (int)$f['event_id'], 'finance');
    $paid = in_bool($in, 'paid');
    $date = $paid ? (in_date($in, 'paid_at', 'تاریخ تسویه') ?? date('Y-m-d')) : null;
    q('UPDATE event_staff_fees SET paid_at = ? WHERE id = ?', [$date, $f['id']]);
    log_action((int)$f['event_id'], ($paid ? "دستمزد «{$f['full_name']}» تسویه شد" : "تسویه دستمزد «{$f['full_name']}» لغو شد") . ' (' . number_format((float)$f['amount']) . ' تومان).');
    return ['success' => true];
}

function h_delete_staff_fee(array $in, array $user): array
{
    $f = q_one('SELECT f.*, ' . FEE_NAME_SQL . ' AS full_name FROM event_staff_fees f LEFT JOIN users u ON u.id = f.user_id WHERE f.id = ?', [in_id($in, 'id', 'دستمزد')]);
    if (!$f) throw new ApiError('ردیف دستمزد یافت نشد.', 404);
    event_access($user, (int)$f['event_id'], 'finance');
    q('DELETE FROM event_staff_fees WHERE id = ?', [$f['id']]);
    log_action((int)$f['event_id'], "دستمزد «{$f['full_name']}» به مبلغ " . number_format((float)$f['amount']) . ' تومان' . ($f['paid_at'] ? " (تسویه‌شده در {$f['paid_at']})" : '') . ' حذف شد.');
    return ['success' => true];
}

/** دستمزدهای تسویه‌نشده به تفکیک همکار (با شماره شبا) */
function h_get_payouts(array $in, array $user): array
{
    if (!$user['perms']['payouts']) throw new ApiError('شما به گزارش تسویه نیروها دسترسی ندارید.', 403);
    $rows = q_all("SELECT f.id, f.event_id, f.amount, f.note, f.paid_at, e.title AS event_title, e.start_date, f.user_id, " . FEE_NAME_SQL . " AS full_name, u.iban, u.phone
        FROM event_staff_fees f JOIN events e ON e.id = f.event_id LEFT JOIN users u ON u.id = f.user_id
        WHERE " . (!empty($in['all']) ? '1=1' : 'f.paid_at IS NULL') . ' AND f.amount > 0 ORDER BY full_name, e.start_date');
    $by = [];
    foreach ($rows as $r) {
        $k = (int)$r['user_id'];
        if (!isset($by[$k])) $by[$k] = ['user_id' => $k, 'full_name' => $r['full_name'], 'iban' => $r['iban'], 'phone' => $r['phone'], 'total' => 0, 'items' => []];
        $by[$k]['total'] += (float)$r['amount'];
        $by[$k]['items'][] = $r;
    }
    return array_values($by);
}

// ---------- گزارش‌ها ----------
/** تاریخ شمسی یک تاریخ میلادی: [سال، ماه، روز] */
function jalali_parts(string $date): array
{
    [$gy, $gm, $gd] = array_map('intval', explode('-', substr($date, 0, 10)));
    $gy2 = $gm > 2 ? $gy + 1 : $gy;
    $days = 355666 + 365 * $gy + intdiv($gy2 + 3, 4) - intdiv($gy2 + 99, 100) + intdiv($gy2 + 399, 400) + $gd
        + [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334][$gm - 1];
    $jy = -1595 + 33 * intdiv($days, 12053);
    $days %= 12053;
    $jy += 4 * intdiv($days, 1461);
    $days %= 1461;
    if ($days > 365) { $jy += intdiv($days - 1, 365); $days = ($days - 1) % 365; }
    return $days < 186 ? [$jy, 1 + intdiv($days, 31), 1 + $days % 31] : [$jy, 7 + intdiv($days - 186, 30), 1 + ($days - 186) % 30];
}

/** ماه شمسی، مثل «1406-01» (نوروز ۲۰ یا ۲۱ مارس است؛ پس ماه میلادی مبنای درستی نیست) */
function jalali_month_key(string $date): string
{
    [$y, $m] = jalali_parts($date);
    return sprintf('%04d-%02d', $y, $m);
}

function to_fa_digits(string $s): string
{
    return strtr($s, ['0' => '۰', '1' => '۱', '2' => '۲', '3' => '۳', '4' => '۴', '5' => '۵', '6' => '۶', '7' => '۷', '8' => '۸', '9' => '۹']);
}

/** «۱۲ اردیبهشت ۱۴۰۶» برای متن اعلان و پیامک */
function jalali_date(string $date): string
{
    [$y, $m, $d] = jalali_parts($date);
    return to_fa_digits("$d " . ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'][$m - 1] . " $y");
}

function jalali_datetime(string $dt): string
{
    return jalali_date($dt) . ' ساعت ' . to_fa_digits(substr($dt, 11, 5));
}

function h_get_reports(array $in, array $user): array
{
    $from = in_date($in, 'from', 'شروع بازه') ?? date('Y-m-d', strtotime('-11 months', strtotime(date('Y-m-01'))));
    $to = in_date($in, 'to', 'پایان بازه') ?? date('Y-m-d');
    [$scope, $sp] = event_scope_sql($user);
    $events = q_all("SELECT e.* FROM events e WHERE e.is_template = 0 AND $scope AND DATE(COALESCE(e.start_date, e.created_at)) BETWEEN ? AND ?", [...$sp, $from, $to]);
    $tot = ['events' => count($events), 'revenue' => 0, 'paid' => 0, 'outstanding' => 0, 'fees' => 0, 'expenses' => 0, 'profit' => 0, 'tbd_rows' => 0];
    $status = array_fill_keys(array_keys(EVENT_STATUSES), 0);
    // پیش‌نویس و لغوشده درآمد و طلب نیستند؛ جدا جمع می‌شوند تا دیده شوند ولی ارقام اصلی را بزرگ نکنند
    $excluded = [];
    $committed = []; $active = [];
    $months = [];
    $receivables = [];
    $finance = events_finance($events);
    foreach ($events as $e) {
        $f = $finance[(int)$e['id']];
        $status[$e['status']] = ($status[$e['status']] ?? 0) + 1;
        if ($e['status'] !== 'cancelled') $active[] = (int)$e['id'];
        if (!in_array($e['status'], COMMITTED_STATUSES, true)) {
            $x = $excluded[$e['status']] ?? ['status' => $e['status'], 'events' => 0, 'total' => 0, 'paid' => 0, 'fees' => 0];
            $x['events']++; $x['total'] += $f['total']; $x['paid'] += $f['paid']; $x['fees'] += $f['fees'];
            $excluded[$e['status']] = $x;
            continue;
        }
        $committed[] = (int)$e['id'];
        $tot['revenue'] += $f['total']; $tot['paid'] += $f['paid']; $tot['fees'] += $f['fees']; $tot['expenses'] += $f['expenses']; $tot['tbd_rows'] += $f['tbd'];
        if ($f['remaining'] > 0) { $tot['outstanding'] += $f['remaining']; $receivables[] = ['id' => (int)$e['id'], 'title' => $e['title'], 'start_date' => $e['start_date'], 'total' => $f['total'], 'paid' => $f['paid'], 'remaining' => $f['remaining']]; }
        $m = jalali_month_key((string)($e['start_date'] ?? $e['created_at']));
        $months[$m] = $months[$m] ?? ['month' => $m, 'revenue' => 0, 'paid' => 0, 'events' => 0];
        $months[$m]['revenue'] += $f['total']; $months[$m]['paid'] += $f['paid']; $months[$m]['events']++;
    }
    $tot['profit'] = $tot['revenue'] - $tot['fees'] - $tot['expenses'];
    ksort($months);
    usort($receivables, fn($a, $b) => $b['remaining'] <=> $a['remaining']);
    $in = implode(',', $active ?: [0]);
    $inCommitted = implode(',', $committed ?: [0]);
    $tasks = q_one("SELECT COUNT(*) AS total, SUM(is_done = 1) AS done, SUM(is_done = 0 AND due_at IS NOT NULL AND due_at < NOW()) AS overdue, SUM(has_issue = 1) AS issues FROM event_tasks WHERE event_id IN ($in)");
    $topStaff = q_all("SELECT u.id, u.full_name, u.rating_score, u.rating_count, COUNT(*) AS tasks, SUM(t.is_done = 1) AS done, COUNT(DISTINCT t.event_id) AS events
        FROM event_tasks t JOIN users u ON u.id = t.assignee_id WHERE t.event_id IN ($in) GROUP BY u.id ORDER BY done DESC, tasks DESC LIMIT 10");
    $topServices = q_all("SELECT SUBSTRING_INDEX(service_name, ' - ', 1) AS name, COUNT(*) AS cnt, COALESCE(SUM(frozen_price), 0) AS revenue
        FROM event_services WHERE event_id IN ($inCommitted) GROUP BY name ORDER BY revenue DESC, cnt DESC LIMIT 10");
    $topVenues = q_all("SELECT v.name, COUNT(*) AS cnt, v.rating_score, v.rating_count FROM events e JOIN venues v ON v.id = e.venue_id WHERE e.id IN ($in) GROUP BY v.id ORDER BY cnt DESC LIMIT 5");
    $fin = $user['perms']['finance'];
    if (!$fin) { foreach (['revenue', 'paid', 'outstanding', 'fees', 'expenses', 'profit'] as $k) unset($tot[$k]); $receivables = []; $excluded = []; }
    return [
        'range' => ['from' => $from, 'to' => $to],
        'totals' => $tot, 'excluded' => array_values($excluded), 'status' => $status, 'months' => array_values($months), 'tasks' => $tasks,
        'top_staff' => $topStaff, 'top_services' => $topServices, 'top_venues' => $topVenues,
        'receivables' => array_slice($receivables, 0, 20),
    ];
}

// ---------- امتیازدهی ----------
function h_rate(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    $ev = event_access($user, $eventId, 'tasks');
    $type = ($in['target_type'] ?? '') === 'venue' ? 'venue' : 'staff';
    $tid = in_id($in, 'target_id', 'مورد امتیازدهی');
    $score = in_int($in, 'score', 0, 5, 'امتیاز') ?? 0;
    if ($type === 'venue' && (int)$ev['venue_id'] !== $tid) throw new ApiError('این مکان مربوط به این رویداد نیست.');
    if ($type === 'staff' && !is_event_member($tid, $eventId)) throw new ApiError('این همکار در این رویداد وظیفه‌ای نداشته است.');
    if ($score === 0) {
        q('DELETE FROM ratings WHERE event_id = ? AND target_type = ? AND target_id = ?', [$eventId, $type, $tid]);
    } else {
        q('INSERT INTO ratings (event_id, target_type, target_id, score, comment, rated_by) VALUES (?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE score = VALUES(score), comment = VALUES(comment), rated_by = VALUES(rated_by)', [$eventId, $type, $tid, $score, in_str($in, 'comment', 500) ?: null, $user['full_name']]);
    }
    refresh_ratings($type, [$tid]);
    $r = q_one('SELECT rating_score, rating_count FROM ' . ($type === 'venue' ? 'venues' : 'users') . ' WHERE id = ?', [$tid]);
    return ['success' => true, 'avg' => (float)($r['rating_score'] ?? 0), 'count' => (int)($r['rating_count'] ?? 0)];
}

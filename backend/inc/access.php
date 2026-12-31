<?php
declare(strict_types=1);

if (!defined('EVENT_APP')) { http_response_code(403); exit; }

// ---------------------------------------------------------------
// دسترسی سطح رویداد
//   read    : دیدن جزئیات
//   tasks   : مدیریت وظایف، تیم، مهمانان، پیوست‌ها، وضعیت
//   finance : فاکتور، پرداخت‌ها، هزینه نیروها
// مدیر کل: همه رویدادها | مدیر پروژه: فقط رویدادهایی که مدیرشان است
// حسابدار: دیدن همه + بخش مالی
// ---------------------------------------------------------------
function event_access(array $user, int $eventId, string $mode = 'read'): array
{
    $ev = q_one('SELECT * FROM events WHERE id = ?', [$eventId]);
    if (!$ev) throw new ApiError('رویداد یافت نشد.', 404);
    if (!can_event($user, $ev, $mode)) {
        throw new ApiError($user['role'] === 'manager' ? 'این رویداد به شما سپرده نشده است.' : 'شما به این بخش از رویداد دسترسی ندارید.', 403);
    }
    return $ev;
}

function can_event(array $user, array $ev, string $mode = 'read'): bool
{
    if ($user['is_admin']) return true;
    if ($user['role'] === 'manager') {
        if ((int)$ev['manager_id'] === (int)$user['id']) return true;
        return $mode === 'read' && (int)($ev['is_template'] ?? 0) === 1; // قالب‌ها برای همه مدیران قابل استفاده‌اند
    }
    if ($user['role'] === 'accountant') return in_array($mode, ['read', 'finance'], true);
    return false;
}

/** شرط SQL محدودکننده لیست رویدادها برای کاربر */
function event_scope_sql(array $user, string $alias = 'e'): array
{
    if ($user['perms']['all_events']) return ['1=1', []];
    if ($user['role'] === 'manager') return ["$alias.manager_id = ?", [$user['id']]];
    return ['1=0', []];
}

function assignable_sql(string $alias = ''): string
{
    $a = $alias ? "$alias." : '';
    return "{$a}role IN ('" . implode("','", ASSIGNABLE_ROLES) . "')";
}

/** آیا کاربر در این رویداد وظیفه‌ای دارد؟ (برای دسترسی کارمند به پذیرش مهمان و پیوست‌ها) */
function is_event_member(int $userId, int $eventId): bool
{
    return (bool)q_val('SELECT EXISTS(SELECT 1 FROM event_tasks WHERE event_id = ? AND assignee_id = ?) OR EXISTS(SELECT 1 FROM event_members WHERE event_id = ? AND user_id = ?)
        OR EXISTS(SELECT 1 FROM event_program WHERE event_id = ? AND owner_id = ?)', [$eventId, $userId, $eventId, $userId, $eventId, $userId]);
}

// ---------------------------------------------------------------
// اعلان‌ها (داخل برنامه + پیامک)
// ---------------------------------------------------------------
/** مدیر پروژه رویداد، فقط اگر هنوز نقش مدیر پروژه دارد (۰ = ندارد) */
function event_manager_id(int $eventId): int
{
    return (int)(q_val("SELECT e.manager_id FROM events e JOIN users u ON u.id = e.manager_id AND u.role = 'manager' WHERE e.id = ?", [$eventId]) ?? 0);
}

/** خبر سپرده شدن رویداد به مدیر پروژه (وقتی خودش این کار را نکرده باشد) */
function notify_new_manager(?int $managerId, int $eventId, string $title): void
{
    $me = current_user();
    if (!$managerId || ($me && (int)$me['id'] === $managerId)) return;
    notify($managerId, "مدیریت رویداد «{$title}» به شما سپرده شد.", 'info', $eventId);
}

/** مدیران کل (صندوق مشترک) + مدیر پروژه رویداد */
function notify_event_managers(int $eventId, string $msg, string $type = 'info', ?int $refId = null, ?string $smsKey = null): void
{
    notify(0, $msg, $type, $refId ?? $eventId);
    $mgr = event_manager_id($eventId);
    if ($mgr) notify($mgr, $msg, $type, $refId ?? $eventId);
    if ($smsKey && sms_enabled($smsKey)) {
        $ids = array_map('intval', array_column(q_all("SELECT id FROM users WHERE role IN ('" . implode("','", ADMIN_ROLES) . "') AND phone <> ''"), 'id'));
        if ($mgr) $ids[] = $mgr;
        foreach (array_unique($ids) as $uid) sms_to_user($uid, $msg);
    }
}

/** اعلان (و پیامک، اگر روشن باشد) به چند نفر، بدون خود کسی که کار را انجام داده است */
function notify_people(array $userIds, string $msg, string $type, int $eventId, ?string $smsKey = null): void
{
    $me = (int)(current_user()['id'] ?? 0);
    foreach (array_unique(array_map('intval', $userIds)) as $uid) {
        if (!$uid || $uid === $me) continue;
        notify($uid, $msg, $type, $eventId);
        if ($smsKey && sms_enabled($smsKey)) sms_to_user($uid, $msg);
    }
}

/** همه کسانی که هنوز در این رویداد کاری دارند: متصدی کار باز، مسئول برنامه و اعضای حضور */
function event_people(int $eventId): array
{
    return array_map('intval', array_column(q_all('SELECT assignee_id AS id FROM event_tasks WHERE event_id = ? AND assignee_id IS NOT NULL AND is_done = 0
        UNION SELECT owner_id FROM event_program WHERE event_id = ? AND owner_id IS NOT NULL UNION SELECT user_id FROM event_members WHERE event_id = ?', [$eventId, $eventId, $eventId]), 'id'));
}

/** پیش‌نیاز انجام یا حذف شد: متصدی کارهایی که منتظرش بودند خبردار می‌شود */
function notify_unlocked(int $taskId, int $eventId, string $doneTitle): void
{
    $by = [];
    foreach (q_all('SELECT title, assignee_id FROM event_tasks WHERE depends_on_id = ? AND is_done = 0 AND assignee_id IS NOT NULL', [$taskId]) as $t) $by[(int)$t['assignee_id']][] = $t['title'];
    if (!$by) return;
    $ev = (string)q_val('SELECT title FROM events WHERE id = ?', [$eventId]);
    foreach ($by as $uid => $titles) {
        $what = count($titles) === 1 ? "«{$titles[0]}»" : count($titles) . ' کار شما';
        notify_people([$uid], "نوبت شماست: پیش‌نیاز «{$doneTitle}» تمام شد و {$what} در رویداد «{$ev}» آماده شروع است.", 'success', $eventId, 'unlock');
    }
}

/** اطلاع‌رسانی تخصیص وظیفه به متصدی جدید */
function notify_assignment(int $userId, int $eventId, array $taskTitles): void
{
    if (!$userId || !$taskTitles) return;
    $me = current_user();
    if ($me && (int)$me['id'] === $userId) return;
    $ev = (string)q_val('SELECT title FROM events WHERE id = ?', [$eventId]);
    $n = count($taskTitles);
    $msg = $n === 1
        ? "وظیفه «{$taskTitles[0]}» در رویداد «{$ev}» به شما محول شد."
        : "{$n} وظیفه در رویداد «{$ev}» به شما محول شد.";
    notify($userId, $msg, 'info', $eventId);
    if (sms_enabled('assign')) sms_to_user($userId, $msg);
}

// ---------------------------------------------------------------
// موعد وظایف
// ---------------------------------------------------------------
function due_from_offset(?string $start, ?int $offsetMin): ?string
{
    if (!$start || $offsetMin === null) return null;
    return date('Y-m-d H:i:s', strtotime($start) + $offsetMin * 60);
}

/**
 * پس از تغییر زمان رویداد، موعد وظایف جابجا می‌شود.
 * موعد نسبت به شروع ذخیره شده است؛ پس وظایف فازهای وابسته به پایان («پایان رویداد» و «پس‌تولید») که هنوز
 * موعد پیش‌فرض دارند، اول با پایان جدید هماهنگ می‌شوند. موعدی که دستی تعیین شده فقط با شروع رویداد جابجا می‌شود.
 */
function recompute_due_dates(int $eventId, ?string $oldStart, ?string $oldEnd): void
{
    $ev = q_one('SELECT start_date, end_date FROM events WHERE id = ?', [$eventId]);
    $start = $ev['start_date'] ?? null;
    foreach (TIMING_DEFAULT_OFFSET as $timing => $v) {
        if (is_int($v)) continue;
        // حالت بدون پایان هم پیش‌فرض حساب می‌شود: وظیفه‌ای که پیش از معلوم شدن پایان ساخته شده است
        $was = array_values(array_unique([default_due_offset($timing, $oldStart, $oldEnd), default_due_offset($timing, $oldStart, null)]));
        q('UPDATE event_tasks SET due_offset_min = ? WHERE event_id = ? AND timing_tag = ? AND due_from_end = 0 AND due_offset_min IN (' . implode(',', $was) . ')', [default_due_offset($timing, $start, $ev['end_date'] ?? null), $eventId, $timing]);
    }
    // موعدی که در سرویس «نسبت به پایان» تعریف شده، به اندازه تغییر طول رویداد جابجا می‌شود
    $delta = event_length_min($start, $ev['end_date'] ?? null) - event_length_min($oldStart, $oldEnd);
    if ($delta !== 0) q('UPDATE event_tasks SET due_offset_min = due_offset_min + ? WHERE event_id = ? AND due_from_end = 1 AND due_offset_min IS NOT NULL', [$delta, $eventId]);
    if ($start) {
        q('UPDATE event_tasks SET due_at = DATE_ADD(?, INTERVAL due_offset_min MINUTE) WHERE event_id = ? AND due_offset_min IS NOT NULL', [$start, $eventId]);
    } else {
        q('UPDATE event_tasks SET due_at = NULL WHERE event_id = ? AND due_offset_min IS NOT NULL', [$eventId]);
    }
}

// ---------------------------------------------------------------
// خلاصه مالی رویداد
// ---------------------------------------------------------------
function event_finance(int $eventId, ?array $ev = null): array
{
    $ev = $ev ?? q_one('SELECT discount, tax_percent FROM events WHERE id = ?', [$eventId]) ?? [];
    return events_finance([['id' => $eventId] + $ev])[$eventId];
}

/**
 * محاسبه مالی چند رویداد با تعداد ثابتی کوئری (فهرست رویدادها و گزارش‌ها)
 * @param array $events ردیف‌های events با id، discount و tax_percent
 * @return array<int, array> شناسه رویداد => ارقام
 */
function events_finance(array $events): array
{
    $sums = ['event_services' => [], 'payments' => [], 'event_staff_fees' => [], 'event_expenses' => []];
    foreach (array_chunk(array_map(fn($e) => (int)$e['id'], $events), 1000) as $ids) {
        $in = implode(',', $ids);
        foreach (q_all("SELECT event_id, COALESCE(SUM(frozen_price), 0) AS total, SUM(frozen_price IS NULL) AS tbd FROM event_services WHERE event_id IN ($in) GROUP BY event_id") as $r) $sums['event_services'][(int)$r['event_id']] = $r;
        foreach (['payments', 'event_staff_fees', 'event_expenses'] as $t) {
            foreach (q_all("SELECT event_id, COALESCE(SUM(amount), 0) AS total FROM `$t` WHERE event_id IN ($in) GROUP BY event_id") as $r) $sums[$t][(int)$r['event_id']] = $r;
        }
    }
    $out = [];
    foreach ($events as $ev) {
        $id = (int)$ev['id'];
        $sub = (float)($sums['event_services'][$id]['total'] ?? 0);
        // تخفیف هیچ‌وقت بیشتر از جمع ردیف‌ها اثر نمی‌کند (مثلاً وقتی بعد از ثبت تخفیف، ردیفی حذف شده باشد)
        $discount = min((float)($ev['discount'] ?? 0), $sub);
        $tax = (($sub - $discount) * (int)($ev['tax_percent'] ?? 0)) / 100;
        $total = round($sub - $discount + $tax);
        $paid = (float)($sums['payments'][$id]['total'] ?? 0);
        $fees = (float)($sums['event_staff_fees'][$id]['total'] ?? 0);
        $expenses = (float)($sums['event_expenses'][$id]['total'] ?? 0);
        $out[$id] = [
            'subtotal' => $sub, 'discount' => $discount, 'tax' => round($tax), 'total' => $total,
            'paid' => $paid, 'remaining' => $total - $paid, 'fees' => $fees, 'expenses' => $expenses, 'profit' => $total - $fees - $expenses, 'tbd' => (int)($sums['event_services'][$id]['tbd'] ?? 0),
            'pay_status' => $total <= 0 ? 'none' : ($paid >= $total ? ($paid > $total ? 'over' : 'settled') : ($paid > 0 ? 'partial' : 'unpaid')),
        ];
    }
    return $out;
}

/** اثر انگشت فاکتور: با هر تغییر در شرح، تعداد، قیمت، تخفیف یا مالیات عوض می‌شود */
function invoice_hash(int $eventId, array $ev, ?array $services = null): string
{
    $num = fn($v) => $v === null ? null : number_format((float)$v, 2, '.', '');
    $rows = []; $sub = 0.0;
    foreach ($services ?? q_all('SELECT service_name, qty, unit_price, frozen_price FROM event_services WHERE event_id = ? ORDER BY id', [$eventId]) as $r) {
        $rows[] = [(string)$r['service_name'], (int)$r['qty'], $num($r['unit_price']), $num($r['frozen_price'])];
        $sub += (float)$r['frozen_price'];
    }
    return hash('sha256', jenc([$rows, $num(min((float)($ev['discount'] ?? 0), $sub)), (int)($ev['tax_percent'] ?? 0)]));
}

/** آیا فاکتور پس از تایید کارفرما تغییر کرده است؟ */
function approval_outdated(int $eventId, array $ev, ?array $services = null): bool
{
    $h = (string)($ev['client_approved_hash'] ?? '');
    return !empty($ev['client_approved_at']) && $h !== '' && !hash_equals($h, invoice_hash($eventId, $ev, $services));
}

/** میانگین امتیاز همکاران یا مکان‌ها از روی جدول ratings (ids خالی = همه) */
function refresh_ratings(string $type, ?array $ids = null): void
{
    if ($ids === []) return;
    $table = $type === 'venue' ? 'venues' : 'users';
    $target = $type === 'venue' ? 'venue' : 'staff';
    q("UPDATE `$table` x LEFT JOIN (SELECT target_id, AVG(score) AS a, COUNT(*) AS c FROM ratings WHERE target_type = '$target' GROUP BY target_id) r ON r.target_id = x.id
        SET x.rating_score = COALESCE(ROUND(r.a, 2), 0), x.rating_count = COALESCE(r.c, 0)" . ($ids === null ? '' : ' WHERE x.id IN (' . implode(',', array_map('intval', $ids)) . ')'));
}

/** بازه زمانی رویداد برای بررسی تداخل (اگر پایان ندارد ۱۲ ساعت فرض می‌شود) */
function event_window(?string $start, ?string $end): ?array
{
    if (!$start) return null;
    $s = strtotime($start);
    $e = $end ? strtotime($end) : $s + 12 * 3600;
    return [$s, max($e, $s + 60)];
}

/** تداخل مکان و نیرو با سایر رویدادها */
function event_conflicts(int $eventId): array
{
    $ev = q_one('SELECT id, status, venue_id, start_date, end_date FROM events WHERE id = ?', [$eventId]);
    if (!$ev || $ev['status'] === 'cancelled' || !($w = event_window($ev['start_date'], $ev['end_date']))) return ['venue' => [], 'staff' => [], 'busy' => (object)[], 'away' => (object)[]];
    $from = date('Y-m-d H:i:s', $w[0] - 12 * 3600); $to = date('Y-m-d H:i:s', $w[1]);
    $others = q_all("SELECT e.id, e.title, e.venue_id, e.start_date, e.end_date, v.name AS venue_name FROM events e LEFT JOIN venues v ON v.id = e.venue_id
        WHERE e.id <> ? AND e.is_template = 0 AND e.status NOT IN " . CLOSED_STATUS_SQL . " AND e.archived_at IS NULL AND e.start_date IS NOT NULL AND e.start_date < ? AND COALESCE(e.end_date, DATE_ADD(e.start_date, INTERVAL 12 HOUR)) > ?", [$eventId, $to, $from]);
    $venue = []; $overIds = [];
    foreach ($others as $o) {
        $ow = event_window($o['start_date'], $o['end_date']);
        if (!$ow || $ow[0] >= $w[1] || $ow[1] <= $w[0]) continue;
        $overIds[(int)$o['id']] = $o;
        if ($ev['venue_id'] && (int)$o['venue_id'] === (int)$ev['venue_id']) $venue[] = ['event_id' => (int)$o['id'], 'title' => $o['title'], 'venue_name' => $o['venue_name'], 'start_date' => $o['start_date'], 'end_date' => $o['end_date']];
    }
    $busy = [];
    if ($overIds) {
        $in = implode(',', array_map('intval', array_keys($overIds)));
        foreach (q_all("SELECT DISTINCT t.assignee_id, t.event_id FROM event_tasks t WHERE t.assignee_id IS NOT NULL AND t.is_done = 0 AND t.event_id IN ($in)") as $r) {
            $busy[(int)$r['assignee_id']][] = $overIds[(int)$r['event_id']]['title'];
        }
    }
    $mine = array_map('intval', array_column(q_all('SELECT DISTINCT assignee_id FROM event_tasks WHERE event_id = ? AND assignee_id IS NOT NULL AND is_done = 0', [$eventId]), 'assignee_id'));
    $staff = [];
    $away = staff_away($w[0], $w[1]);
    foreach ($mine as $uid) if (isset($busy[$uid]) || isset($away[$uid])) $staff[] = ['user_id' => $uid, 'full_name' => (string)q_val('SELECT full_name FROM users WHERE id = ?', [$uid]), 'events' => array_values(array_unique($busy[$uid] ?? [])), 'away' => $away[$uid] ?? null];
    foreach ($busy as $k => $v) $busy[$k] = array_values(array_unique($v));
    return ['venue' => $venue, 'staff' => $staff, 'busy' => (object)$busy, 'away' => (object)$away];
}

/** همکارانی که در این بازه (timestamp) روز نبودن ثبت کرده‌اند: شناسه => دلیل */
function staff_away(int $from, int $to): array
{
    $out = [];
    foreach (q_all('SELECT user_id, reason FROM staff_busy WHERE from_date <= ? AND to_date >= ?', [date('Y-m-d', $to - 1), date('Y-m-d', $from)]) as $r) $out[(int)$r['user_id']] = (string)($r['reason'] ?: 'در دسترس نیست');
    return $out;
}

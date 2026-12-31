<?php
declare(strict_types=1);

if (!defined('EVENT_APP')) { http_response_code(403); exit; }

// ===============================================================
// روز رویداد: برنامه دقیقه‌به‌دقیقه، ساعت حضور نیروها، تجهیزات
// و بخش شخصی همکار: پذیرش کار، روزهای نبودن، دستمزد من، اعلان گوشی
// زمان برنامه و حضور نسبت به شروع رویداد ذخیره می‌شود و با تغییر تاریخ رویداد خودش جابجا می‌شود.
// ===============================================================
$ROUTES += [
    'save_program'     => ['h_save_program', 'planner', 'POST'],
    'delete_program'   => ['h_delete_program', 'planner', 'POST'],
    'shift_program'    => ['h_shift_program', 'planner', 'POST'],
    'program_done'     => ['h_program_done', 'user', 'POST'],
    'save_equipment'   => ['h_save_equipment', 'planner', 'POST'],
    'delete_equipment' => ['h_delete_equipment', 'planner', 'POST'],
    'move_equipment'   => ['h_move_equipment', 'user', 'POST'],
    'save_member'      => ['h_save_member', 'planner', 'POST'],
    'member_arrive'    => ['h_member_arrive', 'user', 'POST'],
    'respond_task'     => ['h_respond_task', 'user', 'POST'],
    'get_my_info'      => ['h_get_my_info', 'user', 'GET'],
    'save_busy'        => ['h_save_busy', 'user', 'POST'],
    'delete_busy'      => ['h_delete_busy', 'user', 'POST'],
    'push_subscribe'   => ['h_push_subscribe', 'user', 'POST'],
    'push_unsubscribe' => ['h_push_unsubscribe', 'user', 'POST'],
    'push_test'        => ['h_push_test', 'user', 'POST'],
];

const DAY_MAX_OFFSET = 60 * 24 * 60; // دقیقه؛ دو ماه پیش یا پس از شروع

/** رویدادی که کاربر مدیر آن است یا در آن کاری دارد */
function day_event_access(array $user, int $eventId): array
{
    $ev = q_one('SELECT * FROM events WHERE id = ?', [$eventId]);
    if (!$ev) throw new ApiError('رویداد یافت نشد.', 404);
    if (can_event($user, $ev, 'tasks')) return [$ev, true];
    if (is_event_member((int)$user['id'], $eventId)) return [$ev, false];
    throw new ApiError('شما در این رویداد کاری ندارید.', 403);
}

/** زمان واردشده => فاصله از شروع رویداد (دقیقه) */
function in_event_offset(array $in, string $key, string $label, array $ev, bool $required): ?int
{
    $at = in_datetime($in, $key, $label);
    if ($at === null) {
        if ($required) throw new ApiError("$label الزامی است.");
        return null;
    }
    if (empty($ev['start_date'])) throw new ApiError('ابتدا تاریخ شروع رویداد را در «ویرایش اطلاعات» ثبت کنید.');
    $off = (int)round((strtotime($at) - strtotime($ev['start_date'])) / 60);
    if (abs($off) > DAY_MAX_OFFSET) throw new ApiError("$label باید حداکثر دو ماه با شروع رویداد فاصله داشته باشد.");
    return $off;
}

// ---------- برنامه ----------
/** برنامه چند رویداد با زمان واقعی هر بخش: شناسه رویداد => ردیف‌ها */
function program_rows(array $events): array
{
    $start = [];
    foreach ($events as $e) $start[(int)$e['id']] = $e['start_date'];
    if (!$start) return [];
    $out = [];
    foreach (q_all('SELECT p.*, u.full_name AS owner_name FROM event_program p LEFT JOIN users u ON u.id = p.owner_id WHERE p.event_id IN (' . implode(',', array_keys($start)) . ') ORDER BY p.offset_min, p.id') as $r) {
        $id = (int)$r['event_id'];
        $r['starts_at'] = due_from_offset($start[$id], (int)$r['offset_min']);
        $out[$id][] = $r;
    }
    return $out;
}

function program_or_fail(int $id): array
{
    return q_one('SELECT * FROM event_program WHERE id = ?', [$id]) ?? throw new ApiError('این بخش از برنامه پیدا نشد.', 404);
}

function h_save_program(array $in, array $user): array
{
    $id = in_int($in, 'id', 1, null, 'بخش برنامه');
    $old = $id ? program_or_fail($id) : null;
    $eventId = $old ? (int)$old['event_id'] : in_id($in, 'event_id', 'رویداد');
    $ev = event_access($user, $eventId, 'tasks');
    $title = in_str($in, 'title', 200, true, 'عنوان');
    // قالب تاریخ ندارد؛ زمان آن دست نمی‌خورد
    $off = $old && empty($ev['start_date']) ? (int)$old['offset_min'] : in_event_offset($in, 'starts_at', 'زمان شروع', $ev, true);
    $owner = in_int($in, 'owner_id', 1, null, 'مسئول');
    if ($owner && $owner !== (int)($old['owner_id'] ?? 0)) staff_user_or_fail($owner);
    $vals = [$off, in_int($in, 'duration_min', 1, 10080, 'مدت (دقیقه)'), $title, in_str($in, 'place', 150, false, 'محل') ?: null, in_str($in, 'note', 500, false, 'توضیح') ?: null, $owner, in_bool($in, 'client_visible') ? 1 : 0];
    if ($id) q('UPDATE event_program SET offset_min = ?, duration_min = ?, title = ?, place = ?, note = ?, owner_id = ?, client_visible = ? WHERE id = ?', [...$vals, $id]);
    else {
        if ((int)q_val('SELECT COUNT(*) FROM event_program WHERE event_id = ?', [$eventId]) >= 300) throw new ApiError('برنامه هر رویداد حداکثر ۳۰۰ بخش دارد.');
        q('INSERT INTO event_program (offset_min, duration_min, title, place, note, owner_id, client_visible, event_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [...$vals, $eventId]);
        $id = (int)db()->lastInsertId();
    }
    $changed = !$old || (int)$old['owner_id'] !== (int)$owner || (int)$old['offset_min'] !== $off;
    if ($owner && $changed && empty($ev['is_template'])) {
        notify_people([$owner], "برنامه «{$ev['title']}»: «{$title}» با شماست، " . jalali_datetime(due_from_offset($ev['start_date'], $off)) . '.', 'info', $eventId);
    }
    return ['success' => true, 'id' => $id];
}

function h_delete_program(array $in, array $user): array
{
    $p = program_or_fail(in_id($in, 'id', 'بخش برنامه'));
    event_access($user, (int)$p['event_id'], 'tasks');
    q('DELETE FROM event_program WHERE id = ?', [$p['id']]);
    return ['success' => true];
}

/** عقب یا جلو بردن یک بخش و همه بخش‌های انجام‌نشده پس از آن (وقتی برنامه روز رویداد دیر می‌شود) */
function h_shift_program(array $in, array $user): array
{
    $p = program_or_fail(in_id($in, 'id', 'بخش برنامه'));
    $eventId = (int)$p['event_id'];
    $ev = event_access($user, $eventId, 'tasks');
    $min = in_int($in, 'minutes', -1440, 1440, 'دقیقه') ?? 0;
    if ($min === 0) throw new ApiError('تعداد دقیقه را وارد کنید.');
    $cond = 'event_id = ? AND done_at IS NULL AND (offset_min > ? OR (offset_min = ? AND id >= ?))';
    $args = [$eventId, $p['offset_min'], $p['offset_min'], $p['id']];
    $owners = array_column(q_all("SELECT DISTINCT owner_id FROM event_program WHERE owner_id IS NOT NULL AND $cond", $args), 'owner_id');
    $n = q("UPDATE event_program SET offset_min = offset_min + ? WHERE $cond", [$min, ...$args])->rowCount();
    $what = abs($min) . ' دقیقه ' . ($min > 0 ? 'عقب افتاد' : 'جلو کشیده شد');
    log_action($eventId, "برنامه از «{$p['title']}» به بعد {$what} ({$n} بخش).");
    notify_people($owners, "برنامه «{$ev['title']}» از «{$p['title']}» به بعد {$what}.", 'issue', $eventId, 'change');
    return ['success' => true, 'moved' => $n];
}

function h_program_done(array $in, array $user): array
{
    $p = program_or_fail(in_id($in, 'id', 'بخش برنامه'));
    [, $manage] = day_event_access($user, (int)$p['event_id']);
    if (!$manage && (int)$p['owner_id'] !== (int)$user['id']) throw new ApiError('فقط مسئول این بخش یا مدیر می‌تواند آن را علامت بزند.', 403);
    q('UPDATE event_program SET done_at = ' . (in_bool($in, 'done') ? 'COALESCE(done_at, NOW())' : 'NULL') . ' WHERE id = ?', [$p['id']]);
    return ['success' => true];
}

// ---------- تجهیزات ----------
function equipment_or_fail(int $id): array
{
    return q_one('SELECT * FROM event_equipment WHERE id = ?', [$id]) ?? throw new ApiError('این قلم پیدا نشد.', 404);
}

function h_save_equipment(array $in, array $user): array
{
    $id = in_int($in, 'id', 1, null, 'قلم');
    $old = $id ? equipment_or_fail($id) : null;
    $eventId = $old ? (int)$old['event_id'] : in_id($in, 'event_id', 'رویداد');
    event_access($user, $eventId, 'tasks');
    $vals = [in_str($in, 'name', 150, true, 'نام وسیله'), in_int($in, 'qty', 1, 100000, 'تعداد') ?? 1, in_str($in, 'note', 255, false, 'توضیح') ?: null];
    if ($id) q('UPDATE event_equipment SET name = ?, qty = ?, note = ? WHERE id = ?', [...$vals, $id]);
    else {
        if ((int)q_val('SELECT COUNT(*) FROM event_equipment WHERE event_id = ?', [$eventId]) >= 500) throw new ApiError('فهرست تجهیزات هر رویداد حداکثر ۵۰۰ قلم دارد.');
        q('INSERT INTO event_equipment (name, qty, note, event_id) VALUES (?, ?, ?, ?)', [...$vals, $eventId]);
        $id = (int)db()->lastInsertId();
    }
    return ['success' => true, 'id' => $id];
}

function h_delete_equipment(array $in, array $user): array
{
    $e = equipment_or_fail(in_id($in, 'id', 'قلم'));
    event_access($user, (int)$e['event_id'], 'tasks');
    q('DELETE FROM event_equipment WHERE id = ?', [$e['id']]);
    return ['success' => true];
}

/** خروج از انبار، برگشت یا برگرداندن آخرین ثبت */
function h_move_equipment(array $in, array $user): array
{
    $e = equipment_or_fail(in_id($in, 'id', 'قلم'));
    $eventId = (int)$e['event_id'];
    day_event_access($user, $eventId);
    $step = (string)($in['step'] ?? '');
    if ($step === 'out') {
        $n = in_int($in, 'qty', 1, 100000, 'تعداد خروج') ?? (int)$e['qty'];
        q('UPDATE event_equipment SET out_qty = ?, out_at = NOW(), out_by = ?, back_qty = NULL, back_at = NULL, back_by = NULL WHERE id = ?', [$n, $user['full_name'], $e['id']]);
        log_action($eventId, "«{$e['name']}» ({$n} عدد) از انبار خارج شد.");
    } elseif ($step === 'back') {
        if ($e['out_at'] === null) throw new ApiError('این قلم هنوز از انبار خارج نشده است.');
        $n = in_int($in, 'qty', 0, (int)$e['out_qty'], 'تعداد برگشتی') ?? (int)$e['out_qty'];
        q('UPDATE event_equipment SET back_qty = ?, back_at = NOW(), back_by = ? WHERE id = ?', [$n, $user['full_name'], $e['id']]);
        $short = (int)$e['out_qty'] - $n;
        log_action($eventId, "«{$e['name']}»: {$n} عدد برگشت" . ($short ? " و {$short} عدد کم است." : '.'));
        if ($short) notify_event_managers($eventId, "کسری تجهیزات: {$short} عدد «{$e['name']}» برنگشته است (ثبت: {$user['full_name']}).", 'issue', $eventId);
    } elseif ($step === 'undo') {
        q('UPDATE event_equipment SET ' . ($e['back_at'] !== null ? '' : 'out_qty = NULL, out_at = NULL, out_by = NULL, ') . 'back_qty = NULL, back_at = NULL, back_by = NULL WHERE id = ?', [$e['id']]);
        log_action($eventId, "آخرین ثبت خروج/برگشت «{$e['name']}» لغو شد.");
    } else throw new ApiError('عملیات نامعتبر است.');
    return ['success' => true];
}

// ---------- حضور نیروها ----------
function member_rows(array $ev): array
{
    $rows = q_all('SELECT m.user_id, m.call_offset_min, m.note, m.arrived_at, u.full_name, u.phone FROM event_members m JOIN users u ON u.id = m.user_id WHERE m.event_id = ? ORDER BY m.call_offset_min IS NULL, m.call_offset_min, u.full_name', [$ev['id']]);
    foreach ($rows as &$r) $r['call_at'] = due_from_offset($ev['start_date'], $r['call_offset_min'] !== null ? (int)$r['call_offset_min'] : null);
    unset($r);
    return $rows;
}

function h_save_member(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    $ev = event_access($user, $eventId, 'tasks');
    $u = staff_user_or_fail(in_id($in, 'user_id', 'همکار'));
    if (in_bool($in, 'remove')) {
        q('DELETE FROM event_members WHERE event_id = ? AND user_id = ?', [$eventId, $u['id']]);
        return ['success' => true];
    }
    $off = in_event_offset($in, 'call_at', 'ساعت حضور', $ev, true);
    $note = in_str($in, 'note', 255, false, 'توضیح') ?: null;
    $old = q_one('SELECT call_offset_min, note FROM event_members WHERE event_id = ? AND user_id = ?', [$eventId, $u['id']]);
    q('INSERT INTO event_members (event_id, user_id, call_offset_min, note) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE call_offset_min = VALUES(call_offset_min), note = VALUES(note)', [$eventId, $u['id'], $off, $note]);
    if (!$old || $old['call_offset_min'] === null || (int)$old['call_offset_min'] !== $off || $old['note'] !== $note) {
        notify_people([(int)$u['id']], "ساعت حضور شما در «{$ev['title']}»: " . jalali_datetime(due_from_offset($ev['start_date'], $off)) . ($note ? " ({$note})" : '') . '.', 'info', $eventId, 'change');
    }
    return ['success' => true];
}

/** «رسیدم»: خود همکار یا مدیر */
function h_member_arrive(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    [, $manage] = day_event_access($user, $eventId);
    $uid = in_int($in, 'user_id', 1, null, 'همکار') ?? (int)$user['id'];
    if ($uid !== (int)$user['id'] && !$manage) throw new ApiError('فقط حضور خودتان را می‌توانید ثبت کنید.', 403);
    if (!is_event_member($uid, $eventId)) throw new ApiError('این همکار در این رویداد کاری ندارد.');
    if (in_bool($in, 'undo')) q('UPDATE event_members SET arrived_at = NULL WHERE event_id = ? AND user_id = ?', [$eventId, $uid]);
    else q('INSERT INTO event_members (event_id, user_id, arrived_at) VALUES (?, ?, NOW()) ON DUPLICATE KEY UPDATE arrived_at = COALESCE(arrived_at, NOW())', [$eventId, $uid]);
    return ['success' => true];
}

// ---------- بخش شخصی همکار ----------
/** برنامه، تجهیزات، هم‌تیمی‌ها و ساعت حضور برای داشبورد همکار */
function my_event_extras(array $events, int $me): array
{
    $out = [];
    if (!$events) return $out;
    $byId = array_column($events, null, 'id');
    $in = implode(',', array_map('intval', array_keys($byId)));
    $program = program_rows($events);
    foreach (array_keys($byId) as $id) $out[(int)$id] = ['program' => $program[(int)$id] ?? [], 'equipment' => [], 'team' => [], 'call' => null];
    foreach (q_all("SELECT * FROM event_equipment WHERE event_id IN ($in) ORDER BY id") as $r) $out[(int)$r['event_id']]['equipment'][] = $r;
    foreach (q_all("SELECT event_id, call_offset_min, note, arrived_at FROM event_members WHERE user_id = ? AND event_id IN ($in)", [$me]) as $r) {
        $out[(int)$r['event_id']]['call'] = ['call_at' => due_from_offset($byId[$r['event_id']]['start_date'], $r['call_offset_min'] !== null ? (int)$r['call_offset_min'] : null), 'note' => $r['note'], 'arrived_at' => $r['arrived_at']];
    }
    $phone = get_setting('team_phones', '1') === '1' ? 'u.phone' : 'NULL';
    foreach (q_all("SELECT x.event_id, u.id, u.full_name, $phone AS phone, GROUP_CONCAT(DISTINCT x.role SEPARATOR '، ') AS roles
        FROM (SELECT event_id, assignee_id AS uid, NULLIF(role_tag, '') AS role FROM event_tasks WHERE event_id IN ($in) AND assignee_id IS NOT NULL
            UNION SELECT event_id, user_id, NULL FROM event_members WHERE event_id IN ($in)
            UNION SELECT event_id, owner_id, NULL FROM event_program WHERE event_id IN ($in) AND owner_id IS NOT NULL) x
        JOIN users u ON u.id = x.uid WHERE u.id <> ? GROUP BY x.event_id, u.id ORDER BY u.full_name", [$me]) as $r) {
        $out[(int)$r['event_id']]['team'][] = ['id' => (int)$r['id'], 'full_name' => $r['full_name'], 'phone' => $r['phone'], 'roles' => $r['roles']];
    }
    return $out;
}

/** پذیرش یا رد کار محول‌شده؛ event_id یعنی پذیرش همه کارهای بی‌پاسخ من در رویداد */
function h_respond_task(array $in, array $user): array
{
    $me = (int)$user['id'];
    if (!empty($in['event_id'])) {
        $n = q("UPDATE event_tasks SET accept_state = 'accepted', accept_note = NULL, accept_by = ? WHERE event_id = ? AND assignee_id = ? AND is_done = 0 AND (accept_state IS NULL OR accept_by IS NULL OR accept_by <> ?)", [$me, in_id($in, 'event_id', 'رویداد'), $me, $me])->rowCount();
        return ['success' => true, 'accepted' => $n];
    }
    $t = task_with_event(in_id($in, 'task_id', 'وظیفه'));
    if ((int)$t['assignee_id'] !== $me) throw new ApiError('این وظیفه به شما تعلق ندارد.', 403);
    $ok = in_bool($in, 'accept');
    $note = $ok ? null : in_str($in, 'note', 255, true, 'دلیل');
    q('UPDATE event_tasks SET accept_state = ?, accept_note = ?, accept_by = ? WHERE id = ?', [$ok ? 'accepted' : 'declined', $note, $me, $t['id']]);
    if (!$ok) {
        $eventId = (int)$t['event_id'];
        $ev = (string)q_val('SELECT title FROM events WHERE id = ?', [$eventId]);
        log_action($eventId, "{$user['full_name']} نمی‌تواند وظیفه «{$t['title']}» را انجام دهد: {$note}");
        notify_event_managers($eventId, "{$user['full_name']} نمی‌تواند «{$t['title']}» را در رویداد «{$ev}» انجام دهد: {$note}. متصدی دیگری انتخاب کنید.", 'issue', $eventId, 'issue');
    }
    return ['success' => true];
}

function h_get_my_info(array $in, array $user): array
{
    return [
        'busy' => q_all('SELECT id, from_date, to_date, reason FROM staff_busy WHERE user_id = ? AND to_date >= ? ORDER BY from_date', [$user['id'], date('Y-m-d', strtotime('-7 days'))]),
        'fees' => q_all('SELECT e.title, e.start_date, f.amount, f.paid_at FROM event_staff_fees f JOIN events e ON e.id = f.event_id WHERE f.user_id = ? AND f.amount > 0 ORDER BY f.paid_at IS NOT NULL, e.start_date DESC LIMIT 200', [$user['id']]),
        'push_key' => push_public_key(),
    ];
}

function h_save_busy(array $in, array $user): array
{
    $from = in_date($in, 'from_date', 'از تاریخ') ?? throw new ApiError('تاریخ شروع را انتخاب کنید.');
    $to = in_date($in, 'to_date', 'تا تاریخ') ?? $from;
    if ($to < $from) throw new ApiError('تاریخ پایان نمی‌تواند قبل از شروع باشد.');
    if ($to < date('Y-m-d')) throw new ApiError('این بازه گذشته است.');
    if (strtotime($to) - strtotime($from) > 366 * 86400) throw new ApiError('هر بازه حداکثر یک سال است.');
    if ((int)q_val('SELECT COUNT(*) FROM staff_busy WHERE user_id = ? AND to_date >= CURDATE()', [$user['id']]) >= 100) throw new ApiError('تعداد بازه‌ها زیاد است.');
    $reason = in_str($in, 'reason', 150, false, 'توضیح') ?: null;
    q('INSERT INTO staff_busy (user_id, from_date, to_date, reason) VALUES (?, ?, ?, ?)', [$user['id'], $from, $to, $reason]);
    // اگر همان روزها کاری به او سپرده شده، مدیر آن رویداد باید بداند
    $hit = q_all('SELECT e.id, e.title FROM events e WHERE e.is_template = 0 AND e.archived_at IS NULL AND e.status NOT IN ' . CLOSED_STATUS_SQL . ' AND e.start_date IS NOT NULL AND DATE(e.start_date) <= ? AND DATE(COALESCE(e.end_date, e.start_date)) >= ?
        AND EXISTS(SELECT 1 FROM event_tasks t WHERE t.event_id = e.id AND t.assignee_id = ? AND t.is_done = 0)', [$to, $from, $user['id']]);
    foreach ($hit as $e) notify_event_managers((int)$e['id'], "{$user['full_name']} از " . jalali_date($from) . ' تا ' . jalali_date($to) . " در دسترس نیست و در رویداد «{$e['title']}» کار باز دارد.", 'issue', (int)$e['id']);
    return ['success' => true, 'conflicts' => array_column($hit, 'title')];
}

function h_delete_busy(array $in, array $user): array
{
    q('DELETE FROM staff_busy WHERE id = ? AND user_id = ?', [in_id($in, 'id', 'بازه'), $user['id']]);
    return ['success' => true];
}

// ---------- اعلان گوشی ----------
function h_push_subscribe(array $in, array $user): array
{
    if (push_public_key() === null) throw new ApiError('هاست شما امکان اعلان گوشی را ندارد (افزونه openssl یا curl).');
    $ep = in_str($in, 'endpoint', 1000, true, 'نشانی اعلان');
    $u = parse_url($ep);
    if (($u['scheme'] ?? '') !== 'https' || isset($u['port']) || isset($u['user']) || !preg_match(PUSH_HOSTS, (string)($u['host'] ?? ''))) throw new ApiError('سرویس اعلان این مرورگر پشتیبانی نمی‌شود.');
    $p = in_str($in, 'p256dh', 120, true, 'کلید'); $a = in_str($in, 'auth', 40, true, 'کلید');
    if (strlen(b64u_dec($p)) !== 65 || strlen(b64u_dec($a)) !== 16) throw new ApiError('کلید اعلان نامعتبر است.');
    // یک گوشی همیشه به آخرین کسی تعلق دارد که در آن وارد شده است
    q('INSERT INTO push_subscriptions (user_id, endpoint, endpoint_hash, p256dh, auth) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), p256dh = VALUES(p256dh), auth = VALUES(auth)', [$user['id'], $ep, hash('sha256', $ep), $p, $a]);
    foreach (array_slice(q_all('SELECT id FROM push_subscriptions WHERE user_id = ? ORDER BY id DESC', [$user['id']]), PUSH_MAX_DEVICES) as $r) q('DELETE FROM push_subscriptions WHERE id = ?', [$r['id']]);
    return ['success' => true];
}

function h_push_unsubscribe(array $in, array $user): array
{
    q('DELETE FROM push_subscriptions WHERE endpoint_hash = ? AND user_id = ?', [hash('sha256', in_str($in, 'endpoint', 1000, true, 'نشانی اعلان')), $user['id']]);
    return ['success' => true];
}

function h_push_test(array $in, array $user): array
{
    $subs = q_all('SELECT * FROM push_subscriptions WHERE user_id = ?', [$user['id']]);
    if (!$subs) throw new ApiError('اعلان روی هیچ گوشی یا مرورگری برای شما روشن نشده است.');
    $body = push_payload(branding()['system_name'], 'اعلان آزمایشی: همه چیز درست کار می‌کند.', '#/my');
    $codes = push_send(array_map(fn($s) => $s + ['payload' => $body], $subs));
    if (array_filter($codes, fn($c) => $c >= 200 && $c < 300)) return ['success' => true];
    throw new ApiError(in_array(0, $codes, true) || !$codes ? 'سرور به سرویس اعلان مرورگر وصل نشد. ممکن است هاست این ارتباط را بسته باشد؛ در این حالت از پیامک استفاده کنید.' : 'سرویس اعلان درخواست را نپذیرفت (کد ' . implode('، ', $codes) . '). اعلان را خاموش و دوباره روشن کنید.', 502);
}

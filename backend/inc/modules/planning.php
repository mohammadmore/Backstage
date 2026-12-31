<?php
declare(strict_types=1);

if (!defined('EVENT_APP')) { http_response_code(403); exit; }

// ===============================================================
// تقویم، تداخل‌ها، وظایف عقب‌افتاده، کپی رویداد و قالب‌ها
// ===============================================================
$ROUTES += [
    'get_calendar'     => ['h_get_calendar', 'office', 'GET'],
    'check_conflicts'  => ['h_check_conflicts', 'office', 'GET'],
    'get_overdue'      => ['h_get_overdue', 'office', 'GET'],
    'duplicate_event'  => ['h_duplicate_event', 'planner', 'POST'],
    'delete_template'  => ['h_delete_template', 'planner', 'POST'],
    'delete_event'     => ['h_delete_event', 'admin', 'POST'],
    'archive_events'   => ['h_archive_events', 'planner', 'POST'],
    'unarchive_event'  => ['h_unarchive_event', 'planner', 'POST'],
    'archive_count'    => ['h_archive_count', 'office', 'GET'],
];

/**
 * رویدادهای یک بازه برای تقویم + تداخل مکان و نیرو.
 * مدیر پروژه همه رویدادها را در تقویم می‌بیند (برای جلوگیری از تداخل) ولی فقط رویدادهای خودش قابل ورود است.
 */
function h_get_calendar(array $in, array $user): array
{
    $from = in_datetime(['v' => ($in['from'] ?? '') . (strlen((string)($in['from'] ?? '')) === 10 ? ' 00:00' : '')], 'v', 'شروع بازه') ?? date('Y-m-01 00:00:00');
    $to = in_datetime(['v' => ($in['to'] ?? '') . (strlen((string)($in['to'] ?? '')) === 10 ? ' 23:59' : '')], 'v', 'پایان بازه') ?? date('Y-m-t 23:59:59');
    $rows = q_all("SELECT e.id, e.title, e.status, e.archived_at, e.start_date, e.end_date, e.venue_id, e.manager_id, e.guest_count, v.name AS venue_name, o.name AS org_name
        FROM events e LEFT JOIN venues v ON v.id = e.venue_id LEFT JOIN organizations o ON o.id = e.org_id
        WHERE e.is_template = 0 AND e.start_date IS NOT NULL AND e.start_date <= ? AND COALESCE(e.end_date, DATE_ADD(e.start_date, INTERVAL 12 HOUR)) >= ?
        ORDER BY e.start_date ASC", [$to, $from]);
    $ids = array_map(fn($r) => (int)$r['id'], $rows);
    $staffByEvent = [];
    if ($ids) {
        foreach (q_all('SELECT DISTINCT t.event_id, t.assignee_id, u.full_name FROM event_tasks t JOIN users u ON u.id = t.assignee_id WHERE t.is_done = 0 AND t.event_id IN (' . implode(',', $ids) . ')') as $r) {
            $staffByEvent[(int)$r['event_id']][] = ['id' => (int)$r['assignee_id'], 'name' => $r['full_name']];
        }
    }
    // تشخیص تداخل‌ها
    $win = [];
    foreach ($rows as $r) $win[(int)$r['id']] = event_window($r['start_date'], $r['end_date']);
    $conf = [];
    $n = count($rows);
    for ($i = 0; $i < $n; $i++) for ($j = $i + 1; $j < $n; $j++) {
        $a = $rows[$i]; $b = $rows[$j];
        if (array_intersect([$a['status'], $b['status']], ['completed', 'cancelled']) || $a['archived_at'] || $b['archived_at']) continue;
        $wa = $win[(int)$a['id']]; $wb = $win[(int)$b['id']];
        if ($wa[0] >= $wb[1] || $wb[0] >= $wa[1]) continue;
        if ($a['venue_id'] && (int)$a['venue_id'] === (int)$b['venue_id']) {
            $conf[(int)$a['id']][] = "هم‌زمانی مکان «{$a['venue_name']}» با «{$b['title']}»";
            $conf[(int)$b['id']][] = "هم‌زمانی مکان «{$b['venue_name']}» با «{$a['title']}»";
        }
        $sa = array_column($staffByEvent[(int)$a['id']] ?? [], 'name', 'id');
        $sb = array_column($staffByEvent[(int)$b['id']] ?? [], 'name', 'id');
        foreach (array_intersect_key($sa, $sb) as $name) {
            $conf[(int)$a['id']][] = "«{$name}» هم‌زمان در «{$b['title']}»";
            $conf[(int)$b['id']][] = "«{$name}» هم‌زمان در «{$a['title']}»";
        }
    }
    foreach ($rows as $r) {
        if (in_array($r['status'], ['completed', 'cancelled'], true) || $r['archived_at']) continue;
        [$f, $t] = $win[(int)$r['id']];
        $away = staff_away($f, $t);
        foreach ($staffByEvent[(int)$r['id']] ?? [] as $s) if (isset($away[$s['id']])) $conf[(int)$r['id']][] = "«{$s['name']}» در این تاریخ در دسترس نیست ({$away[$s['id']]})";
    }
    foreach ($rows as &$r) {
        $r['can_open'] = can_event($user, $r + ['is_template' => 0], 'read');
        $r['staff'] = $staffByEvent[(int)$r['id']] ?? [];
        $r['conflicts'] = $conf[(int)$r['id']] ?? [];
    }
    unset($r);
    return $rows;
}

/** بررسی تداخل مکان قبل از ثبت (ویزارد و ویرایش رویداد) */
function h_check_conflicts(array $in, array $user): array
{
    $start = in_datetime($in, 'start_date', 'تاریخ شروع');
    $end = in_datetime($in, 'end_date', 'تاریخ پایان');
    $venueId = in_int($in, 'venue_id', 1, null, 'مکان');
    $exclude = in_int($in, 'exclude_id', 1, null, 'رویداد') ?? 0;
    if (!$start) return ['venue' => [], 'venues_busy' => (object)[]];
    $w = event_window($start, $end);
    $rows = q_all("SELECT e.id, e.title, e.venue_id, e.start_date, e.end_date FROM events e
        WHERE e.id <> ? AND e.is_template = 0 AND e.status NOT IN " . CLOSED_STATUS_SQL . " AND e.archived_at IS NULL AND e.venue_id IS NOT NULL AND e.start_date IS NOT NULL
          AND e.start_date < ? AND COALESCE(e.end_date, DATE_ADD(e.start_date, INTERVAL 12 HOUR)) > ?", [$exclude, date('Y-m-d H:i:s', $w[1]), date('Y-m-d H:i:s', $w[0])]);
    $busy = [];
    foreach ($rows as $r) $busy[(int)$r['venue_id']][] = $r['title'];
    return ['venue' => $venueId && isset($busy[$venueId]) ? $busy[$venueId] : [], 'venues_busy' => (object)$busy];
}

/** وظایف عقب‌افتاده (موعد گذشته و انجام‌نشده) */
function h_get_overdue(array $in, array $user): array
{
    [$where, $params] = event_scope_sql($user);
    return q_all("SELECT t.id, t.title, t.due_at, t.timing_tag, t.event_id, e.title AS event_title, u.full_name AS assignee_name
        FROM event_tasks t JOIN events e ON e.id = t.event_id LEFT JOIN users u ON u.id = t.assignee_id
        WHERE t.is_done = 0 AND t.due_at IS NOT NULL AND t.due_at < NOW() AND e.is_template = 0 AND e.status NOT IN " . CLOSED_STATUS_SQL . " AND e.archived_at IS NULL AND $where
        ORDER BY t.due_at ASC LIMIT 300", $params);
}

/**
 * کپی رویداد یا ساخت قالب.
 * - as_template=1 : ذخیره رویداد به‌عنوان قالب (بدون تاریخ، بدون متصدی)
 * - از قالب یا رویداد دیگر : رویداد جدید با خدمات، قیمت‌ها و وظایف (و در صورت انتخاب، متصدی‌ها)
 */
function h_duplicate_event(array $in, array $user): array
{
    $srcId = in_id($in, 'event_id', 'رویداد مبدا');
    $src = event_access($user, $srcId, 'read');
    if ((int)$src['is_template'] !== 1) event_access($user, $srcId, 'tasks');
    $asTemplate = in_bool($in, 'as_template');
    $title = in_str($in, 'title', 255, true, 'عنوان');
    $start = $asTemplate ? null : in_datetime($in, 'start_date', 'تاریخ شروع');
    $end = $asTemplate ? null : in_datetime($in, 'end_date', 'تاریخ پایان');
    if ($start && $end && $end < $start) throw new ApiError('تاریخ پایان رویداد نمی‌تواند قبل از تاریخ شروع باشد.');
    $copyAssignees = !$asTemplate && in_bool($in, 'copy_assignees');
    $guests = $asTemplate ? (int)$src['guest_count'] : (in_int($in, 'guest_count', 0, 1000000, 'تعداد مهمانان') ?? (int)$src['guest_count']);
    $managerId = $user['role'] === 'manager' ? (int)$user['id'] : ($asTemplate ? null : ($src['manager_id'] !== null ? (int)$src['manager_id'] : null));
    // مدیر رویداد مبدا ممکن است دیگر مدیر پروژه نباشد
    if ($managerId !== null && $user['role'] !== 'manager' && !q_val("SELECT id FROM users WHERE id = ? AND role = 'manager'", [$managerId])) $managerId = null;
    $venueId = $asTemplate ? $src['venue_id'] : (array_key_exists('venue_id', $in) ? in_int($in, 'venue_id', 1, null, 'مکان') : $src['venue_id']);

    $pdo = db();
    $pdo->beginTransaction();
    q("INSERT INTO events (title, event_type, org_id, contact_name, contact_phone, venue_id, guest_count, start_date, end_date, status, discount, tax_percent, manager_id, is_template)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?)", [
        $title, $src['event_type'], $asTemplate ? null : $src['org_id'], $asTemplate ? null : $src['contact_name'], $asTemplate ? null : $src['contact_phone'], $venueId, $guests, $start, $end,
        $src['discount'], $src['tax_percent'], $managerId, $asTemplate ? 1 : 0,
    ]);
    $newId = (int)$pdo->lastInsertId();
    $qty = individual_qty($guests);
    $svcMap = [];
    foreach (q_all('SELECT * FROM event_services WHERE event_id = ? ORDER BY id', [$srcId]) as $sv) {
        $q = $sv['cost_type'] === 'individual' ? $qty : (int)$sv['qty'];
        $unit = $sv['unit_price'] !== null ? (float)$sv['unit_price'] : null;
        q('INSERT INTO event_services (event_id, service_name, frozen_price, cost_type, unit_price, qty, unit) VALUES (?, ?, ?, ?, ?, ?, ?)', [$newId, $sv['service_name'], line_total($unit, $q), $sv['cost_type'], $unit, $q, $sv['unit']]);
        $svcMap[(int)$sv['id']] = (int)$pdo->lastInsertId();
    }
    $map = [];
    $tasks = q_all('SELECT * FROM event_tasks WHERE event_id = ? ORDER BY id', [$srcId]);
    foreach ($tasks as $t) {
        $off = $t['due_offset_min'] !== null ? (int)$t['due_offset_min'] : null;
        q('INSERT INTO event_tasks (event_id, event_service_id, due_from_end, title, role_tag, timing_tag, assignee_id, due_offset_min, due_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
            $newId, $svcMap[(int)$t['event_service_id']] ?? null, $t['due_from_end'], $t['title'], $t['role_tag'], $t['timing_tag'], $copyAssignees ? $t['assignee_id'] : null, $off, due_from_offset($start, $off),
        ]);
        $map[(int)$t['id']] = (int)$pdo->lastInsertId();
    }
    foreach ($tasks as $t) {
        if ($t['depends_on_id'] && isset($map[(int)$t['depends_on_id']])) q('UPDATE event_tasks SET depends_on_id = ? WHERE id = ?', [$map[(int)$t['depends_on_id']], $map[(int)$t['id']]]);
    }
    q('INSERT INTO event_program (event_id, offset_min, duration_min, title, place, note, owner_id, client_visible) SELECT ?, offset_min, duration_min, title, place, note, ' . ($copyAssignees ? 'owner_id' : 'NULL') . ', client_visible FROM event_program WHERE event_id = ? ORDER BY id', [$newId, $srcId]);
    q('INSERT INTO event_equipment (event_id, name, qty, note) SELECT ?, name, qty, note FROM event_equipment WHERE event_id = ? ORDER BY id', [$newId, $srcId]);
    // طول رویداد جدید ممکن است با مبدا فرق کند؛ موعدهای وابسته به پایان با آن هماهنگ می‌شوند
    recompute_due_dates($newId, $src['start_date'], $src['end_date']);
    log_action($newId, $asTemplate ? "قالب از روی رویداد «{$src['title']}» ساخته شد." : "پرونده از روی «{$src['title']}» کپی شد.");
    if (!$asTemplate) notify_new_manager($managerId, $newId, $title);
    $pdo->commit();
    if ($copyAssignees) {
        $byUser = [];
        foreach ($tasks as $t) if ($t['assignee_id']) $byUser[(int)$t['assignee_id']][] = $t['title'];
        foreach ($byUser as $uid => $titles) notify_assignment($uid, $newId, $titles);
    }
    return ['success' => true, 'id' => $newId];
}

function h_delete_template(array $in, array $user): array
{
    $id = in_id($in, 'event_id', 'قالب');
    $ev = q_one('SELECT * FROM events WHERE id = ? AND is_template = 1', [$id]);
    if (!$ev) throw new ApiError('قالب یافت نشد.', 404);
    if (!$user['is_admin'] && (int)$ev['manager_id'] !== (int)$user['id']) throw new ApiError('فقط سازنده قالب یا مدیر کل می‌تواند آن را حذف کند.', 403);
    delete_event_cascade($id);
    return ['success' => true];
}

/** حذف کامل رویداد با همه داده‌های وابسته (وظایف، پرداخت‌ها، مهمانان، پیوست‌ها و ...) */
function delete_event_cascade(int $id): void
{
    $files = q_all('SELECT stored_name FROM attachments WHERE event_id = ?', [$id]);
    $delegIds = array_map('intval', array_column(q_all('SELECT id FROM delegations WHERE event_id = ?', [$id]), 'id'));
    $rated = q_all('SELECT DISTINCT target_type, target_id FROM ratings WHERE event_id = ?', [$id]);
    $pdo = db();
    $pdo->beginTransaction();
    try {
        foreach (['event_services', 'event_tasks', 'event_logs', 'delegations', 'payments', 'event_staff_fees', 'ratings', 'attachments', 'notes', 'guests', 'event_program', 'event_equipment', 'event_members', 'event_expenses', 'payment_plan', 'portal_messages'] as $t) {
            q("DELETE FROM `$t` WHERE event_id = ?", [$id]);
        }
        q("DELETE FROM notifications WHERE type <> 'delegation' AND ref_id = ?", [$id]);
        if ($delegIds) {
            q("DELETE FROM notifications WHERE type = 'delegation' AND ref_id IN (" . implode(',', $delegIds) . ')');
        }
        q('DELETE FROM events WHERE id = ?', [$id]);
        // امتیازهای این رویداد پاک شد؛ میانگین مکان و همکاران هم باید از نو حساب شود
        foreach (['venue', 'staff'] as $type) refresh_ratings($type, array_column(array_filter($rated, fn($r) => $r['target_type'] === $type), 'target_id'));
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        throw $e;
    }
    // فایل‌ها پس از ثبت قطعی حذف می‌شوند
    foreach ($files as $f) @unlink(storage_dir('files') . '/' . basename($f['stored_name']));
}

/** حذف رویداد (فقط مدیر کل) — عنوان رویداد باید برای تایید عیناً وارد شود */
function h_delete_event(array $in, array $user): array
{
    $id = in_id($in, 'event_id', 'رویداد');
    $ev = q_one('SELECT id, title FROM events WHERE id = ? AND is_template = 0', [$id]);
    if (!$ev) throw new ApiError('رویداد یافت نشد.', 404);
    $typed = trim((string)($in['confirm_title'] ?? ''));
    if ($typed !== trim((string)$ev['title'])) throw new ApiError('عنوان واردشده با عنوان رویداد یکسان نیست؛ رویداد حذف نشد.');
    delete_event_cascade($id);
    error_log("event #{$id} «{$ev['title']}» deleted by {$user['username']}");
    return ['success' => true];
}

/**
 * بایگانی یک یا چند رویداد (event_ids) یا همه رویدادهای پایان‌یافته و لغوشده در دسترس (all_completed=1).
 * رویداد بایگانی‌شده از داشبورد اصلی، داشبورد همکاران و هشدارهای عقب‌افتادگی حذف می‌شود
 * ولی در تقویم و گزارش‌ها باقی می‌ماند.
 */
function h_archive_events(array $in, array $user): array
{
    if (!empty($in['all_completed'])) {
        [$where, $params] = event_scope_sql($user);
        $ids = array_map('intval', array_column(q_all('SELECT e.id FROM events e WHERE e.is_template = 0 AND e.archived_at IS NULL AND e.status IN ' . CLOSED_STATUS_SQL . " AND $where", $params), 'id'));
    } else {
        $ids = array_values(array_unique(array_filter(array_map('intval', (array)($in['event_ids'] ?? [])))));
        if (!$ids) throw new ApiError('رویدادی انتخاب نشده است.');
        if (count($ids) > 500) throw new ApiError('تعداد رویدادها بیش از حد است.');
    }
    // ابتدا دسترسی به همه بررسی می‌شود تا بایگانی نیمه‌کاره انجام نشود
    $evs = array_map(fn($id) => event_access($user, $id, 'tasks'), $ids);
    $n = 0;
    foreach ($evs as $ev) {
        $id = (int)$ev['id'];
        if (!empty($ev['is_template']) || !empty($ev['archived_at'])) continue;
        q('UPDATE events SET archived_at = NOW(), archived_by = ? WHERE id = ? AND archived_at IS NULL', [$user['full_name'], $id]);
        log_action($id, "رویداد توسط {$user['full_name']} بایگانی شد.");
        $n++;
    }
    return ['success' => true, 'count' => $n];
}

function h_unarchive_event(array $in, array $user): array
{
    $id = in_id($in, 'event_id', 'رویداد');
    event_access($user, $id, 'tasks');
    q('UPDATE events SET archived_at = NULL, archived_by = NULL WHERE id = ?', [$id]);
    log_action($id, "رویداد توسط {$user['full_name']} از بایگانی خارج شد.");
    return ['success' => true];
}

function h_archive_count(array $in, array $user): array
{
    [$where, $params] = event_scope_sql($user);
    return [
        'archived' => (int)q_val("SELECT COUNT(*) FROM events e WHERE e.is_template = 0 AND e.archived_at IS NOT NULL AND $where", $params),
        'completed_active' => (int)q_val('SELECT COUNT(*) FROM events e WHERE e.is_template = 0 AND e.archived_at IS NULL AND e.status IN ' . CLOSED_STATUS_SQL . " AND $where", $params),
    ];
}

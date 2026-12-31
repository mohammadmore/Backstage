<?php
declare(strict_types=1);

if (!defined('EVENT_APP')) { http_response_code(403); exit; }

// ===============================================================
// لیست مهمانان و پذیرش با QR
// مدیریت لیست: مدیر / مدیر پروژه رویداد
// پذیرش (چک‌این): همان‌ها + همکارانی که در رویداد وظیفه دارند
// ===============================================================
$ROUTES += [
    'get_guests'     => ['h_get_guests', 'user', 'GET'],
    'save_guest'     => ['h_save_guest', 'planner', 'POST'],
    'delete_guest'   => ['h_delete_guest', 'planner', 'POST'],
    'import_guests'  => ['h_import_guests', 'planner', 'POST'],
    'guest_checkin'  => ['h_guest_checkin', 'user', 'POST'],
    'send_invites'   => ['h_send_invites', 'planner', 'POST'],
    'invite_view'    => ['h_invite_view', 'public', 'GET'],
    'invite_rsvp'    => ['h_invite_rsvp', 'public', 'POST'],
    'invite_survey'  => ['h_invite_survey', 'public', 'POST'],
];

/** دسترسی به مهمانان: manage=true برای ویرایش لیست */
function guest_event_access(array $user, int $eventId, bool $manage, bool $readOnly = false): array
{
    $ev = q_one('SELECT * FROM events WHERE id = ?', [$eventId]);
    if (!$ev) throw new ApiError('رویداد یافت نشد.', 404);
    if (can_event($user, $ev, 'tasks')) return $ev;
    // حسابدار فهرست را فقط می‌بیند (تعداد مهمانان در فاکتور اثر دارد)؛ پذیرش و ویرایش ندارد
    if ($readOnly && can_event($user, $ev, 'finance')) return $ev;
    if (!$manage && is_event_member((int)$user['id'], $eventId)) return $ev;
    throw new ApiError('شما به مهمانان این رویداد دسترسی ندارید.', 403);
}

function h_get_guests(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    $ev = guest_event_access($user, $eventId, false, true);
    $canManage = can_event($user, $ev, 'tasks');
    $canCheckin = $canManage || is_event_member((int)$user['id'], $eventId);
    // همکاران پذیرش تلفن مهمانان را نمی‌بینند
    $cols = 'id, full_name, organization, category, checked_in_at, checked_in_by' . ($canCheckin ? ', qr_token' : '') . ($canManage ? ', phone, rsvp_note, invited_at, survey_score, survey_comment, survey_sent_at' : '') . ', rsvp';
    return [
        'event' => ['id' => $eventId, 'title' => $ev['title'], 'start_date' => $ev['start_date']],
        'can_manage' => $canManage,
        'can_checkin' => $canCheckin,
        'guests' => q_all("SELECT $cols FROM guests WHERE event_id = ? ORDER BY full_name", [$eventId]),
        'categories' => GUEST_CATEGORIES,
        'sms_ready' => $canManage && sms_provider() !== 'none',
    ];
}

/** ارقام همیشه انگلیسی و موبایل به یک شکل ذخیره می‌شود تا یک شماره دو مهمان جدا نشود */
function guest_phone(string $raw): string
{
    return normalize_mobile($raw) ?? mb_substr(trim(preg_replace('/\s+/u', ' ', to_en_digits($raw))), 0, 20);
}

/** کلید تشخیص مهمان تکراری: نام (با یکسان‌سازی ی/ک، نیم‌فاصله و ارقام) + شماره */
function guest_key(string $name, ?string $phone): string
{
    $name = preg_replace('/\s+/u', ' ', strtr(to_en_digits(mb_strtolower($name)), ['ي' => 'ی', 'ك' => 'ک', "\u{200c}" => ' ']));
    return trim($name) . '|' . (normalize_mobile($phone) ?? preg_replace('/\D+/', '', to_en_digits((string)$phone)));
}

const GUEST_IMPORT_MAX = 5000; // در هر درخواست؛ فایل بزرگ‌تر را مرورگر چند تکه می‌فرستد

function guest_fields(array $in): array
{
    $cat = in_str($in, 'category', 30);
    return [
        in_str($in, 'full_name', 150, true, 'نام مهمان'),
        guest_phone(in_str($in, 'phone', 30, false, 'تلفن')),
        in_str($in, 'organization', 150, false, 'سازمان'),
        in_array($cat, GUEST_CATEGORIES, true) ? $cat : 'عادی',
    ];
}

function h_save_guest(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    guest_event_access($user, $eventId, true);
    $id = in_int($in, 'id', 1, null, 'مهمان');
    [$name, $phone, $org, $cat] = guest_fields($in);
    if ($id) {
        if (!q_val('SELECT id FROM guests WHERE id = ? AND event_id = ?', [$id, $eventId])) throw new ApiError('مهمان یافت نشد.', 404);
        q('UPDATE guests SET full_name = ?, phone = ?, organization = ?, category = ? WHERE id = ?', [$name, $phone, $org, $cat, $id]);
    } else {
        q('INSERT INTO guests (event_id, full_name, phone, organization, category, qr_token) VALUES (?, ?, ?, ?, ?, ?)', [$eventId, $name, $phone, $org, $cat, bin2hex(random_bytes(12))]);
        $id = (int)db()->lastInsertId();
    }
    return ['success' => true, 'id' => $id];
}

function h_delete_guest(array $in, array $user): array
{
    $g = q_one('SELECT * FROM guests WHERE id = ?', [in_id($in, 'id', 'مهمان')]);
    if (!$g) throw new ApiError('مهمان یافت نشد.', 404);
    guest_event_access($user, (int)$g['event_id'], true);
    q('DELETE FROM guests WHERE id = ?', [$g['id']]);
    return ['success' => true];
}

/** ورود گروهی (ردیف‌ها از فایل CSV/اکسل در مرورگر خوانده می‌شوند) */
function h_import_guests(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    guest_event_access($user, $eventId, true);
    $rows = is_array($in['rows'] ?? null) ? array_values($in['rows']) : [];
    if (count($rows) > GUEST_IMPORT_MAX) throw new ApiError('در هر نوبت حداکثر ' . GUEST_IMPORT_MAX . ' ردیف پذیرفته می‌شود. هیچ ردیفی وارد نشد.');
    $offset = in_int($in, 'offset', 0, 10000000, 'شماره ردیف') ?? 0; // برای شماره درست ردیف در پیام خطای تکه‌های بعدی
    $existing = array_flip(array_map(fn($r) => guest_key($r['full_name'], $r['phone']), q_all('SELECT full_name, phone FROM guests WHERE event_id = ?', [$eventId])));
    $added = 0; $skipped = 0; $errors = [];
    $ins = db()->prepare('INSERT INTO guests (event_id, full_name, phone, organization, category, qr_token) VALUES (?, ?, ?, ?, ?, ?)');
    db()->beginTransaction();
    foreach ($rows as $i => $r) {
        if (!is_array($r)) { $skipped++; continue; }
        try { [$name, $phone, $org, $cat] = guest_fields($r); }
        catch (ApiError $e) { if (count($errors) < 10) $errors[] = 'ردیف ' . ($offset + $i + 1) . ': ' . $e->getMessage(); $skipped++; continue; }
        $key = guest_key($name, $phone);
        if (isset($existing[$key])) { $skipped++; continue; }
        $ins->execute([$eventId, $name, $phone, $org, $cat, bin2hex(random_bytes(12))]);
        $existing[$key] = true; $added++;
    }
    db()->commit();
    if ($added) log_action($eventId, "{$added} مهمان از فایل وارد شد.");
    return ['success' => true, 'added' => $added, 'skipped' => $skipped, 'errors' => $errors];
}

/** پذیرش با کد QR یا شناسه مهمان؛ undo=true برای لغو پذیرش */
function h_guest_checkin(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    guest_event_access($user, $eventId, false);
    $raw = trim((string)($in['token'] ?? ''));
    if (str_starts_with($raw, 'EVG:')) $raw = substr($raw, 4);
    if ($raw !== '') {
        $g = preg_match('/^[a-f0-9]{24}$/', $raw) ? q_one('SELECT * FROM guests WHERE qr_token = ?', [$raw]) : null;
        if (!$g) throw new ApiError('کد QR معتبر نیست.', 404);
        if ((int)$g['event_id'] !== $eventId) throw new ApiError('این کارت ورود مربوط به رویداد دیگری است.');
    } else {
        $g = q_one('SELECT * FROM guests WHERE id = ? AND event_id = ?', [in_id($in, 'guest_id', 'مهمان'), $eventId]);
        if (!$g) throw new ApiError('مهمان یافت نشد.', 404);
    }
    if (in_bool($in, 'undo')) {
        q('UPDATE guests SET checked_in_at = NULL, checked_in_by = NULL WHERE id = ?', [$g['id']]);
        return ['success' => true, 'guest' => ['id' => (int)$g['id'], 'full_name' => $g['full_name'], 'category' => $g['category']], 'status' => 'undone'];
    }
    // شرط «هنوز پذیرش نشده» داخل خود UPDATE است؛ پس اگر دو ورودی هم‌زمان یک کارت را بخوانند فقط یکی پذیرش می‌کند
    // پذیرشی که بدون اینترنت انجام شده با زمان واقعی خودش ثبت می‌شود
    $ago = in_int($in, 'ago_sec', 0, 172800, 'زمان پذیرش') ?? 0;
    $ok = q('UPDATE guests SET checked_in_at = (NOW() - INTERVAL ? SECOND), checked_in_by = ? WHERE id = ? AND checked_in_at IS NULL', [$ago, $user['full_name'], $g['id']])->rowCount() === 1;
    $g = q_one('SELECT * FROM guests WHERE id = ?', [$g['id']]) ?? $g;
    return [
        'success' => true,
        'status' => $ok ? 'ok' : 'already',
        'guest' => ['id' => (int)$g['id'], 'full_name' => $g['full_name'], 'category' => $g['category'], 'organization' => $g['organization'], 'checked_in_at' => $g['checked_in_at'], 'checked_in_by' => $g['checked_in_by']],
    ];
}

// ---------- دعوت دیجیتال، اعلام حضور و نظرسنجی ----------
/**
 * پیامک دعوت یا نظرسنجی. فقط به کسانی که هنوز نگرفته‌اند، مگر مهمان مشخص انتخاب شده باشد.
 * kind: invite | survey
 */
function h_send_invites(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    $ev = guest_event_access($user, $eventId, true);
    $survey = ($in['kind'] ?? '') === 'survey';
    if (sms_provider() === 'none') throw new ApiError('سرویس پیامک در تنظیمات غیرفعال است. می‌توانید لینک هر مهمان را کپی کنید.');
    if ($ev['status'] === 'cancelled') throw new ApiError('این رویداد لغو شده است.');
    if ($survey && !($ev['start_date'] && strtotime($ev['start_date']) < time())) throw new ApiError('نظرسنجی پس از شروع رویداد فرستاده می‌شود.');
    $one = in_int($in, 'guest_id', 1, null, 'مهمان');
    $col = $survey ? 'survey_sent_at' : 'invited_at';
    $rows = $one ? q_all('SELECT * FROM guests WHERE event_id = ? AND id = ?', [$eventId, $one])
        : q_all("SELECT * FROM guests WHERE event_id = ? AND $col IS NULL" . ($survey ? ' AND checked_in_at IS NOT NULL AND survey_at IS NULL' : " AND (rsvp IS NULL OR rsvp <> 'no')") . ' ORDER BY id LIMIT 2000', [$eventId]);
    remember_site_url();
    $venue = $ev['venue_id'] ? (string)q_val('SELECT name FROM venues WHERE id = ?', [$ev['venue_id']]) : '';
    $sent = 0; $noPhone = 0;
    foreach ($rows as $g) {
        $link = site_url() . '#/invite/' . $g['qr_token'];
        $msg = $survey
            ? "{$g['full_name']} عزیز، از حضور شما در «{$ev['title']}» سپاسگزاریم. نظر شما در یک دقیقه:\n{$link}"
            : "{$g['full_name']} عزیز، به «{$ev['title']}» دعوت شده‌اید." . ($ev['start_date'] ? "\nزمان: " . jalali_datetime($ev['start_date']) : '') . ($venue !== '' ? "\nمکان: {$venue}" : '') . "\nکارت ورود و اعلام حضور:\n{$link}";
        if (!sms_queue($g['phone'], $msg)) { $noPhone++; continue; }
        q("UPDATE guests SET $col = NOW() WHERE id = ?", [$g['id']]);
        $sent++;
    }
    if ($sent) log_action($eventId, ($survey ? 'نظرسنجی' : 'دعوت‌نامه') . " برای {$sent} مهمان در صف پیامک قرار گرفت.");
    return ['success' => true, 'sent' => $sent, 'no_phone' => $noPhone];
}

/** مهمان و رویداد از روی لینک دعوت؛ تلاش‌های نامعتبر مثل پورتال محدود می‌شوند */
function invite_or_fail($token): array
{
    $token = is_string($token) ? $token : '';
    $ip = client_ip();
    if ((int)q_val("SELECT COUNT(*) FROM login_attempts WHERE ip = ? AND username = '#portal' AND created_at > (NOW() - INTERVAL 15 MINUTE)", [$ip]) >= 20) throw new ApiError('تعداد درخواست‌های نامعتبر زیاد است. کمی بعد دوباره تلاش کنید.', 429);
    $g = preg_match('/^[a-f0-9]{24}$/', $token) ? q_one('SELECT g.*, e.title AS event_title, e.status AS event_status, e.start_date, e.end_date, v.name AS venue_name, v.address AS venue_address, v.gps_link AS venue_gps
        FROM guests g JOIN events e ON e.id = g.event_id LEFT JOIN venues v ON v.id = e.venue_id WHERE g.qr_token = ?', [$token]) : null;
    if (!$g) {
        q("INSERT INTO login_attempts (ip, username) VALUES (?, '#portal')", [$ip]);
        throw new ApiError('این دعوت‌نامه معتبر نیست یا حذف شده است.', 404);
    }
    $w = event_window($g['start_date'], $g['end_date']);
    $g['started'] = $w !== null && time() >= $w[0];
    $g['over'] = $g['event_status'] === 'completed' || ($w !== null && time() > $w[1]);
    return $g;
}

function h_invite_view(array $in): array
{
    $g = invite_or_fail($in['token'] ?? '');
    return [
        'guest' => ['full_name' => $g['full_name'], 'category' => $g['category'], 'organization' => $g['organization'], 'rsvp' => $g['rsvp'], 'rsvp_note' => $g['rsvp_note'], 'checked_in' => $g['checked_in_at'] !== null, 'survey_score' => $g['survey_score'], 'survey_comment' => $g['survey_comment']],
        'event' => ['title' => $g['event_title'], 'start_date' => $g['start_date'], 'end_date' => $g['end_date'], 'cancelled' => $g['event_status'] === 'cancelled', 'started' => $g['started'], 'over' => $g['over'], 'venue_name' => $g['venue_name'], 'venue_address' => $g['venue_address'], 'venue_gps' => $g['venue_gps']],
    ];
}

function h_invite_rsvp(array $in): array
{
    $g = invite_or_fail($in['token'] ?? '');
    $a = $in['answer'] ?? '';
    if (!in_array($a, ['yes', 'no'], true)) throw new ApiError('پاسخ نامعتبر است.');
    if ($g['event_status'] === 'cancelled') throw new ApiError('این رویداد لغو شده است.', 409);
    if ($g['over'] || $g['checked_in_at'] !== null) throw new ApiError('زمان اعلام حضور گذشته است.', 409);
    q('UPDATE guests SET rsvp = ?, rsvp_note = ?, rsvp_at = NOW() WHERE id = ?', [$a, in_str($in, 'note', 255, false, 'توضیح') ?: null, $g['id']]);
    return ['success' => true];
}

function h_invite_survey(array $in): array
{
    $g = invite_or_fail($in['token'] ?? '');
    if (!$g['started'] || $g['event_status'] === 'cancelled') throw new ApiError('نظرسنجی پس از برگزاری رویداد باز می‌شود.', 409);
    $score = in_int($in, 'score', 1, 5, 'امتیاز') ?? throw new ApiError('امتیاز را انتخاب کنید.');
    q('UPDATE guests SET survey_score = ?, survey_comment = ?, survey_at = NOW() WHERE id = ?', [$score, in_str($in, 'comment', 1000, false, 'نظر') ?: null, $g['id']]);
    return ['success' => true];
}

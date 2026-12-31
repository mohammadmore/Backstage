<?php
declare(strict_types=1);

if (!defined('EVENT_APP')) { http_response_code(403); exit; }

// ===============================================================
// تنظیمات مدیر: پیامک، ورود دومرحله‌ای، پشتیبان‌گیری
// ===============================================================
$ROUTES += [
    'get_settings'        => ['h_get_settings', 'admin', 'GET'],
    'save_settings'       => ['h_save_settings', 'admin', 'POST'],
    'sms_test'            => ['h_sms_test', 'admin', 'POST'],
    'sms_log'             => ['h_sms_log', 'admin', 'GET'],
    'twofa_setup_begin'   => ['h_twofa_setup_begin', 'user', 'POST'],
    'twofa_setup_confirm' => ['h_twofa_setup_confirm', 'user', 'POST'],
    'twofa_disable'       => ['h_twofa_disable', 'user', 'POST'],
    'twofa_reset_user'    => ['h_twofa_reset_user', 'admin', 'POST'],
    'backup_list'         => ['h_backup_list', 'admin', 'GET'],
    'backup_create'       => ['h_backup_create', 'admin', 'POST'],
    'backup_download'     => ['h_backup_download', 'admin', 'GET'],
    'backup_restore'      => ['h_backup_restore', 'admin', 'POST'],
    'backup_delete'       => ['h_backup_delete', 'admin', 'POST'],
    'get_branding'        => ['h_get_branding', 'public', 'GET'],
    'manifest'            => ['h_manifest', 'public', 'GET'],
];

const DEFAULT_SYSTEM_NAME = 'ای‌ونت مستر';

/** نام و لوگوی سیستم و استودیو (عمومی: صفحه ورود و پورتال کارفرما هم لازم دارند) */
function branding(): array
{
    $name = trim((string)get_setting('system_name', ''));
    return [
        'system_name' => $name !== '' ? $name : DEFAULT_SYSTEM_NAME,
        'system_logo' => (string)get_setting('system_logo', ''),
        'studio_name' => (string)get_setting('company_name', ''),
        'studio_logo' => (string)get_setting('studio_logo', ''),
    ];
}

function h_get_branding(): array
{
    return branding();
}

/** مانیفست PWA پویا: نام و آیکون برنامه نصب‌شده از تنظیمات */
function h_manifest(): array
{
    $b = branding();
    $icons = [
        ['src' => 'icons/icon-192.png', 'sizes' => '192x192', 'type' => 'image/png'],
        ['src' => 'icons/icon-512.png', 'sizes' => '512x512', 'type' => 'image/png'],
        ['src' => 'icons/maskable-512.png', 'sizes' => '512x512', 'type' => 'image/png', 'purpose' => 'maskable'],
    ];
    if (is_own_upload($b['system_logo'])) {
        $info = @getimagesize(dirname(__DIR__, 2) . '/' . $b['system_logo']);
        $sz = $info ? $info[0] . 'x' . $info[1] : 'any';
        array_unshift($icons, ['src' => $b['system_logo'], 'sizes' => $sz, 'type' => $info['mime'] ?? 'image/png', 'purpose' => 'any']);
    }
    header('Content-Type: application/manifest+json; charset=utf-8');
    header('Cache-Control: no-cache');
    echo json_encode([
        'name' => $b['system_name'],
        'short_name' => mb_substr($b['system_name'], 0, 20),
        'description' => 'مدیریت رویداد، وظایف، مالی و پذیرش مهمانان',
        'lang' => 'fa', 'dir' => 'rtl',
        'start_url' => './', 'scope' => './',
        'display' => 'standalone', 'orientation' => 'portrait',
        'background_color' => '#f3e8ff', 'theme_color' => '#8b5cf6',
        'icons' => $icons,
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    return ['__raw' => true];
}

const SETTING_KEYS = [
    'twofa_mode' => ['off', 'optional', 'required_office'],
    'sms_provider' => ['none', 'kavenegar', 'log'],
    'sms_sender' => 'str', 'sms_signature' => 'str', 'sms_api_key' => 'secret',
    'sms_on_assign' => 'bool', 'sms_on_issue' => 'bool', 'sms_on_delegation' => 'bool', 'sms_on_reminder' => 'bool', 'sms_on_portal' => 'bool',
    'sms_on_unlock' => 'bool', 'sms_on_change' => 'bool', 'sms_on_overdue' => 'bool', 'sms_on_client' => 'bool',
    'studio_phone' => 'str', 'pay_card' => 'str', 'pay_iban' => 'str', 'pay_owner' => 'str', 'portal_manager' => 'bool', 'team_phones' => 'bool',
    'reminder_hour' => 'hour',
    'backup_auto' => 'bool', 'backup_files' => 'bool', 'backup_keep' => 'int',
    'archive_after_days' => 'days',
    'company_name' => 'str',
    'system_name' => 'str', 'system_logo' => 'image', 'studio_logo' => 'image',
];

/** فرمان کامل Cron برای همین هاست، با همان نسخه PHP سایت */
function cron_command(): string
{
    $v = PHP_MAJOR_VERSION . PHP_MINOR_VERSION;
    $php = 'php';
    // cPanel و CloudLinux؛ اگر open_basedir اجازه بررسی ندهد همان php می‌ماند
    foreach (["/opt/cpanel/ea-php$v/root/usr/bin/php", "/opt/alt/php$v/usr/bin/php", '/usr/local/bin/php'] as $p) if (@is_file($p)) { $php = $p; break; }
    return $php . ' ' . escapeshellarg(dirname(__DIR__, 2) . '/cron.php') . ' >/dev/null 2>&1';
}

function h_get_settings(): array
{
    $out = [];
    foreach (SETTING_KEYS as $k => $type) {
        $v = get_setting($k, null);
        if ($type === 'secret') { $out[$k . '_set'] = (string)$v !== ''; $out[$k] = (string)$v !== '' ? '••••' . substr((string)$v, -4) : ''; continue; }
        $out[$k] = $v;
    }
    $out['twofa_mode'] = twofa_mode();
    $out['sms_provider'] = sms_provider();
    $out['reminder_hour'] = $out['reminder_hour'] ?? '18';
    $out['backup_files'] = $out['backup_files'] ?? '1';
    $out['backup_dir'] = backup_dir();
    $out['backup_keep'] = $out['backup_keep'] ?? '7';
    $out['archive_after_days'] = $out['archive_after_days'] ?? '0';
    $out['team_phones'] = $out['team_phones'] ?? '1';
    $out['sms_events'] = SMS_EVENTS;
    remember_site_url();
    $out['cron_last_run'] = get_setting('cron_last_run', null);
    $out['cron_command'] = cron_command();
    $out['curl'] = function_exists('curl_init');
    $out['office_without_2fa'] = q_all("SELECT id, full_name, role FROM users WHERE role IN ('" . implode("','", OFFICE_ROLES) . "') AND is_shadow = 0 AND totp_enabled = 0");
    return $out;
}

function h_save_settings(array $in, array $user): array
{
    foreach (SETTING_KEYS as $k => $type) {
        if (!array_key_exists($k, $in)) continue;
        $v = $in[$k];
        if (is_array($type)) { if (!in_array($v, $type, true)) throw new ApiError("مقدار «$k» نامعتبر است."); }
        elseif ($type === 'bool') $v = in_bool($in, $k) ? '1' : '0';
        elseif ($type === 'int') $v = (string)max(1, min(90, (int)to_en_digits((string)$v)));
        elseif ($type === 'days') $v = (string)max(0, min(365, (int)to_en_digits((string)$v)));
        elseif ($type === 'hour') $v = (string)max(0, min(23, (int)to_en_digits((string)$v)));
        elseif ($type === 'image') {
            // لوگو: data URL جدید ذخیره می‌شود، رشته خالی حذف، همان مسیر قبلی بدون تغییر
            $old = (string)get_setting($k, '');
            [$v, $del] = process_image($v, $k, $old, true);
            set_setting($k, (string)$v);
            if ($del && $del !== $v) delete_upload($del);
            continue;
        }
        elseif ($type === 'secret') { $v = trim((string)$v); if ($v === '' || str_starts_with($v, '••••')) continue; if (mb_strlen($v) > 200) throw new ApiError('کلید API بیش از حد طولانی است.'); }
        elseif ($k === 'studio_phone') $v = in_phone($in, $k, 'تلفن مجموعه');
        elseif ($k === 'pay_iban') $v = in_iban($in, $k, 'شماره شبا');
        else $v = in_str($in, $k, 100);
        // مدیری که خودش ۲FA ندارد نمی‌تواند آن را برای همه اجباری کند (قفل شدن حساب)
        if ($k === 'twofa_mode' && $v === 'required_office' && !$user['totp_enabled']) throw new ApiError('ابتدا ورود دومرحله‌ای را برای حساب خودتان فعال کنید، سپس آن را برای همه اجباری کنید.');
        set_setting($k, (string)$v);
    }
    return ['success' => true];
}

function h_sms_test(array $in): array
{
    $phone = normalize_mobile((string)($in['phone'] ?? ''));
    if (!$phone) throw new ApiError('شماره موبایل معتبر نیست (مثال: ۰۹۱۲۱۲۳۴۵۶۷).');
    if (sms_provider() === 'none') throw new ApiError('ابتدا سرویس پیامک را انتخاب و ذخیره کنید.');
    [$ok, $err] = sms_send_now($phone, 'پیامک آزمایشی سامانه ' . branding()['system_name']);
    q('INSERT INTO sms_queue (phone, message, status, error, attempts, sent_at) VALUES (?, ?, ?, ?, 1, ?)', [$phone, 'پیامک آزمایشی', $ok ? 'sent' : 'failed', $err, $ok ? date('Y-m-d H:i:s') : null]);
    if (!$ok) throw new ApiError('ارسال ناموفق: ' . $err);
    return ['success' => true, 'mode' => sms_provider()];
}

function h_sms_log(): array
{
    return q_all('SELECT id, phone, message, status, error, attempts, created_at, sent_at FROM sms_queue ORDER BY id DESC LIMIT 100');
}

// ---------- ورود دومرحله‌ای ----------
function h_twofa_setup_begin(array $in, array $user): array
{
    if (twofa_mode() === 'off') throw new ApiError('ورود دومرحله‌ای توسط مدیر سیستم غیرفعال است.');
    // جایگزین کردن گوشی قبلی به رمز نیاز دارد؛ وگرنه کسی که پشت سیستم باز نشسته می‌توانست گوشی خودش را وصل کند
    if ($user['totp_enabled']) confirm_password($user, $in);
    $secret = totp_new_secret();
    $_SESSION['totp_pending'] = $secret;
    $_SESSION['totp_replace'] = (bool)$user['totp_enabled'];
    return ['secret' => $secret, 'uri' => totp_uri($secret, $user['username'])];
}

function h_twofa_setup_confirm(array $in, array $user): array
{
    $secret = $_SESSION['totp_pending'] ?? null;
    if (!$secret || ($user['totp_enabled'] && empty($_SESSION['totp_replace']))) throw new ApiError('ابتدا مرحله فعال‌سازی را شروع کنید.');
    $step = totp_verify($secret, (string)($in['code'] ?? ''));
    if ($step === null) throw new ApiError('کد واردشده صحیح نیست. ساعت گوشی را بررسی کنید و کد جدید را وارد کنید.');
    $codes = totp_backup_codes();
    q('UPDATE users SET totp_secret = ?, totp_enabled = 1, totp_last_step = ?, totp_backup = ?, session_version = session_version + 1 WHERE id = ?',
        [$secret, $step, jenc(array_map(fn($c) => password_hash($c, PASSWORD_DEFAULT), $codes)), $user['id']]);
    unset($_SESSION['totp_pending'], $_SESSION['totp_replace']);
    // نشست فعلی معتبر می‌ماند، سایر نشست‌ها بسته می‌شوند
    $_SESSION['sv'] = (int)q_val('SELECT session_version FROM users WHERE id = ?', [$user['id']]);
    forget_current_user();
    return ['success' => true, 'backup_codes' => $codes, 'user' => current_user()];
}

function h_twofa_disable(array $in, array $user): array
{
    if (twofa_required_for($user['role'])) throw new ApiError('ورود دومرحله‌ای برای نقش شما الزامی است و قابل غیرفعال‌سازی نیست.');
    confirm_password($user, $in);
    q('UPDATE users SET totp_enabled = 0, totp_secret = NULL, totp_backup = NULL, totp_last_step = NULL WHERE id = ?', [$user['id']]);
    forget_current_user();
    return ['success' => true, 'user' => current_user()];
}

/** مدیر کل: بازنشانی ۲FA همکاری که گوشی‌اش را گم کرده */
function h_twofa_reset_user(array $in, array $user): array
{
    $id = in_id($in, 'user_id', 'کاربر');
    if ($id === (int)$user['id']) throw new ApiError('برای حساب خودتان از بخش «امنیت حساب» استفاده کنید.');
    $u = q_one('SELECT id, full_name FROM users WHERE id = ? AND ' . editable_role_sql($user), [$id]);
    if (!$u) throw new ApiError('کاربر یافت نشد.', 404);
    q('UPDATE users SET totp_enabled = 0, totp_secret = NULL, totp_backup = NULL, totp_last_step = NULL, session_version = session_version + 1 WHERE id = ?', [$id]);
    return ['success' => true];
}

// ---------- پشتیبان‌گیری ----------
function backup_dir(): string { return storage_dir('backups'); }

/** فقط جداول خود برنامه بازیابی می‌شوند؛ دیتابیس ممکن است با برنامه دیگری مشترک باشد */
const BACKUP_TABLES = ['schema_meta', 'users', 'organizations', 'venues', 'categories', 'services', 'event_logs', 'events', 'event_services', 'event_tasks',
    'delegations', 'notifications', 'settings', 'payments', 'event_staff_fees', 'ratings', 'attachments', 'notes', 'guests', 'sms_queue', 'reminders_sent',
    'event_program', 'event_equipment', 'event_members', 'staff_busy', 'event_expenses', 'payment_plan', 'portal_messages', 'push_subscriptions'];
const BACKUP_SQL_END = 'SET FOREIGN_KEY_CHECKS=1;';

/** پوشه‌های فایل: نام داخل پشتیبان => [مسیر واقعی، الگوی نام مجاز] */
function backup_file_dirs(): array
{
    return [
        'files' => [storage_dir('files'), '/^[a-f0-9]{32}\.[a-z0-9]{1,5}$/'],
        'uploads' => [uploads_dir(), '/^[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp|gif)$/'],
    ];
}

/** تابع نوشتن که دیسک پر را خطا می‌کند (نه یک فایل ناقص بی‌صدا) */
function backup_writer($fh, bool $gz): Closure
{
    return function (string $s) use ($fh, $gz): void {
        if ($s !== '' && ($gz ? gzwrite($fh, $s) : fwrite($fh, $s)) !== strlen($s)) throw new ApiError('نوشتن فایل پشتیبان ناموفق بود. فضای خالی هاست را بررسی کنید.', 500);
    };
}

/** خروجی کامل SQL دیتابیس (ساختار + داده) */
function backup_write_sql(Closure $w): void
{
    $pdo = db();
    $pdo->exec('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    $pdo->exec('START TRANSACTION WITH CONSISTENT SNAPSHOT'); // همه جداول از یک لحظه
    try {
        $w("-- EventMaster backup " . date('c') . "\nSET NAMES utf8mb4;\nSET time_zone = '" . db_time_offset() . "';\nSET FOREIGN_KEY_CHECKS=0;\n\n");
        foreach ($pdo->query('SHOW TABLES')->fetchAll(PDO::FETCH_COLUMN) as $table) {
            if ($table === 'login_attempts' || preg_match('/^_(new|old)_/', $table)) continue;
            $create = $pdo->query("SHOW CREATE TABLE `$table`")->fetch(PDO::FETCH_NUM)[1];
            $w("DROP TABLE IF EXISTS `$table`;\n$create;\n");
            $st = $pdo->query("SELECT * FROM `$table`", PDO::FETCH_NUM);
            $batch = []; $size = 0;
            $flush = function () use (&$batch, &$size, $w, $table) {
                if ($batch) $w("INSERT INTO `$table` VALUES\n" . implode(",\n", $batch) . ";\n");
                $batch = []; $size = 0;
            };
            while ($row = $st->fetch()) {
                $line = '(' . implode(',', array_map(fn($v) => $v === null ? 'NULL' : $pdo->quote((string)$v), $row)) . ')';
                $batch[] = $line; $size += strlen($line);
                if (count($batch) >= 200 || $size > 500000) $flush();
            }
            $flush();
            $w("\n");
        }
        $w(BACKUP_SQL_END . "\n");
    } finally {
        $pdo->exec('COMMIT');
    }
}

function tar_header(string $name, int $size, int $mtime): string
{
    $h = str_pad($name, 100, "\0") . "0000600\0" . "0000000\0" . "0000000\0" . sprintf('%011o', $size) . "\0" . sprintf('%011o', $mtime) . "\0" . '        ' . '0' . str_repeat("\0", 100) . "ustar\0" . '00';
    $h = str_pad($h, 512, "\0");
    return substr_replace($h, sprintf('%06o', array_sum(unpack('C*', $h))) . "\0 ", 148, 8);
}

function tar_add(Closure $w, string $name, string $path): void
{
    $in = @fopen($path, 'rb');
    if (!$in) throw new ApiError("خواندن فایل «{$name}» برای پشتیبان ممکن نشد.", 500);
    try {
        $size = (int)fstat($in)['size'];
        $w(tar_header($name, $size, (int)filemtime($path)));
        for ($left = $size; $left > 0; $left -= strlen($buf)) {
            $buf = fread($in, min(262144, $left));
            if ($buf === false || $buf === '') throw new ApiError("خواندن فایل «{$name}» برای پشتیبان ناقص ماند.", 500);
            $w($buf);
        }
        $w(str_repeat("\0", (512 - $size % 512) % 512));
    } finally { fclose($in); }
}

/**
 * ساخت نسخه پشتیبان: یک فایل tar.gz شامل database.sql، پیوست‌ها (files/) و تصاویر (uploads/).
 * تا وقتی کامل نشده با نام موقت نوشته می‌شود؛ پس فایل ناقص هرگز در فهرست نمی‌آید.
 */
function backup_make(?string $protect = null): string
{
    @set_time_limit(900);
    $gz = function_exists('gzopen');
    $dir = backup_dir();
    foreach (glob($dir . '/tmp-*') ?: [] as $f) if (filemtime($f) < time() - 7200) @unlink($f); // باقی‌مانده اجرای قطع‌شده
    $id = bin2hex(random_bytes(3));
    $sqlTmp = "$dir/tmp-$id.sql";
    $outTmp = "$dir/tmp-$id.tar";
    $name = 'event-backup-' . date('Ymd-His') . "-$id.tar" . ($gz ? '.gz' : '');
    try {
        $fh = @fopen($sqlTmp, 'wb');
        if (!$fh) throw new ApiError('پوشه پشتیبان قابل نوشتن نیست.', 500);
        backup_write_sql(backup_writer($fh, false));
        if (!fclose($fh)) throw new ApiError('نوشتن فایل پشتیبان ناموفق بود. فضای خالی هاست را بررسی کنید.', 500);

        $fh = $gz ? gzopen($outTmp, 'wb6') : fopen($outTmp, 'wb');
        if (!$fh) throw new ApiError('پوشه پشتیبان قابل نوشتن نیست.', 500);
        $w = backup_writer($fh, $gz);
        tar_add($w, 'database.sql', $sqlTmp);
        if (get_setting('backup_files', '1') === '1') {
            foreach (backup_file_dirs() as $prefix => [$path, $re]) {
                foreach (@scandir($path) ?: [] as $f) {
                    // فایلی که همین حالا حذف شده باشد نباید کل پشتیبان را خراب کند
                    if (preg_match($re, $f) && is_file("$path/$f") && strlen("$prefix/$f") < 100) tar_add($w, "$prefix/$f", "$path/$f");
                }
            }
        }
        $w(str_repeat("\0", 1024));
        if (!($gz ? gzclose($fh) : fclose($fh)) || !rename($outTmp, "$dir/$name")) throw new ApiError('نوشتن فایل پشتیبان ناموفق بود. فضای خالی هاست را بررسی کنید.', 500);
    } finally {
        @unlink($sqlTmp);
        if (is_file($outTmp)) @unlink($outTmp);
    }
    // حذف نسخه‌های قدیمی
    $keep = max(1, (int)get_setting('backup_keep', '7'));
    foreach (array_slice(backup_files(), $keep) as $old) if (basename($old) !== $protect) @unlink($old);
    return $name;
}

/** فایل‌های پشتیبان از جدید به قدیم */
function backup_files(): array
{
    $files = array_values(array_filter(glob(backup_dir() . '/event-backup-*') ?: [], fn($f) => (bool)preg_match(BACKUP_NAME_RE, basename($f))));
    rsort($files);
    return $files;
}

const BACKUP_NAME_RE = '/^event-backup-[\w-]+\.(sql|tar)(\.gz)?$/';

/**
 * باز کردن پشتیبان در یک پوشه موقت: database.sql و فایل‌ها. فقط نام‌های شناخته‌شده استخراج می‌شوند.
 * هر دو قالب پشتیبانی می‌شود: tar (جدید) و sql (نسخه‌های قبلی برنامه)
 */
function backup_unpack(string $path, string $tmp): void
{
    $bad = fn() => new ApiError('فایل پشتیبان ناقص یا خراب است. هیچ تغییری انجام نشد.', 422);
    if (str_ends_with($path, '.gz') && !function_exists('gzopen')) throw new ApiError('افزونه zlib روی این هاست فعال نیست و فایل فشرده باز نمی‌شود.', 500);
    $in = function_exists('gzopen') ? gzopen($path, 'rb') : fopen($path, 'rb'); // gzopen فایل غیرفشرده را هم می‌خواند
    if (!$in) throw $bad();
    $read = function (int $n) use ($in): string {
        $s = '';
        while (strlen($s) < $n) {
            $b = @fread($in, min(262144, $n - strlen($s)));
            if ($b === false || $b === '') break;
            $s .= $b;
        }
        return $s;
    };
    $copy = function (string $to, ?int $size) use ($read, $bad): void {
        $out = @fopen($to, 'wb');
        if (!$out) throw new ApiError('پوشه موقت بازیابی قابل نوشتن نیست.', 500);
        for ($left = $size; $left === null || $left > 0;) {
            $b = $read($left === null ? 262144 : min(262144, $left));
            if ($b === '') { if ($left === null) break; throw $bad(); }
            if (fwrite($out, $b) !== strlen($b)) throw new ApiError('فضای خالی هاست برای بازیابی کافی نیست. هیچ تغییری انجام نشد.', 500);
            if ($left !== null) $left -= strlen($b);
        }
        fclose($out);
    };
    if (preg_match('/\.sql(\.gz)?$/', $path)) { $copy("$tmp/database.sql", null); fclose($in); return; }
    $dirs = backup_file_dirs();
    $complete = false;
    while (true) {
        $h = $read(512);
        if (strlen($h) !== 512) break;
        if (trim($h, "\0") === '') { $complete = true; break; }
        if (substr($h, 257, 5) !== 'ustar' || !preg_match('/^[0-7]+$/', trim(substr($h, 148, 8), " \0"))) throw $bad();
        $sum = octdec(trim(substr($h, 148, 8), " \0"));
        if ($sum !== array_sum(unpack('C*', substr_replace($h, '        ', 148, 8)))) throw $bad();
        $name = rtrim(substr($h, 0, 100), "\0");
        $size = (int)octdec(trim(substr($h, 124, 12), " \0"));
        [$dir, $file] = array_pad(explode('/', $name, 2), 2, '');
        if ($name === 'database.sql') $copy("$tmp/database.sql", $size);
        elseif (isset($dirs[$dir]) && preg_match($dirs[$dir][1], $file)) { @mkdir("$tmp/$dir", 0700); $copy("$tmp/$dir/$file", $size); }
        else throw $bad();
        $read((512 - $size % 512) % 512);
    }
    fclose($in);
    if (!$complete || !is_file("$tmp/database.sql")) throw $bad();
}

/** دستورهای SQL پشتیبان: هر دستور با «;» در آخر خط تمام می‌شود (خط جدید داخل داده‌ها به \n تبدیل شده است) */
function backup_statements(string $file): Generator
{
    $fh = fopen($file, 'rb');
    $buf = '';
    try {
        while (($line = fgets($fh)) !== false) {
            if ($buf === '' && (trim($line) === '' || str_starts_with($line, '--'))) continue;
            $buf .= $line;
            if (str_ends_with(rtrim($line, "\r\n"), ';')) { yield rtrim(rtrim($buf), ';'); $buf = ''; }
        }
    } finally { fclose($fh); }
    if ($buf !== '') throw new ApiError('فایل پشتیبان ناقص است. هیچ تغییری انجام نشد.', 422);
}

/**
 * داده‌ها ابتدا در جدول‌های موقت (_new_) بار می‌شوند و فقط اگر همه چیز سالم بود، با یک RENAME اتمی جای جدول‌های فعلی می‌نشینند.
 * پس فایل خراب یا قطع شدن کار، سیستم در حال کار را دست‌نخورده می‌گذارد.
 */
function backup_load_sql(string $file): void
{
    $pdo = db();
    $size = filesize($file);
    $fh = fopen($file, 'rb');
    $first = (string)fgets($fh);
    fseek($fh, max(0, $size - 200));
    $tail = rtrim((string)stream_get_contents($fh));
    fclose($fh);
    if (!str_starts_with($first, '-- EventMaster backup') || !str_ends_with($tail, BACKUP_SQL_END)) throw new ApiError('این فایل پشتیبان کامل نیست یا متعلق به این برنامه نیست. هیچ تغییری انجام نشد.', 422);

    $drop = function (string $p) use ($pdo) { foreach (BACKUP_TABLES as $t) $pdo->exec("DROP TABLE IF EXISTS `$p$t`"); };
    if ((int)q_val("SELECT GET_LOCK('event_master_migrate', 30)") !== 1) throw new ApiError('سیستم در حال به‌روزرسانی است. چند لحظه دیگر تلاش کنید.', 503);
    try {
        $drop('_new_'); $drop('_old_');
        $tables = [];
        foreach (backup_statements($file) as $sql) {
            if (preg_match('/^SET (NAMES|FOREIGN_KEY_CHECKS)\b/', $sql)) continue;
            if (preg_match("/^SET time_zone = '[+-]\d\d:\d\d'$/", $sql)) { $pdo->exec($sql); continue; } // ستون‌های timestamp با ساعت همان پشتیبان خوانده شوند
            if (!preg_match('/^(DROP TABLE IF EXISTS|CREATE TABLE|INSERT INTO) `([A-Za-z0-9_]+)`/', $sql, $m)) throw new ApiError('محتوای فایل پشتیبان شناخته‌شده نیست. هیچ تغییری انجام نشد.', 422);
            if ($m[1] === 'DROP TABLE IF EXISTS' || !in_array($m[2], BACKUP_TABLES, true)) continue;
            if ($m[1] === 'CREATE TABLE') $tables[] = $m[2];
            $pdo->exec("$m[1] `_new_$m[2]`" . substr($sql, strlen($m[0])));
        }
        foreach (['schema_meta', 'users', 'events', 'settings'] as $t) if (!in_array($t, $tables, true)) throw new ApiError("جدول «{$t}» در فایل پشتیبان نیست. هیچ تغییری انجام نشد.", 422);
        if ((int)q_val("SELECT v FROM `_new_schema_meta` WHERE k = 'version'") > SCHEMA_VERSION) throw new ApiError('این پشتیبان با نسخه جدیدتری از برنامه ساخته شده است. ابتدا برنامه را به‌روزرسانی کنید.', 409);
        if (!q_val("SELECT id FROM `_new_users` WHERE is_shadow = 0 AND role IN ('" . implode("','", ADMIN_ROLES) . "') LIMIT 1")) throw new ApiError('در این پشتیبان هیچ مدیر سیستمی نیست و پس از بازیابی کسی نمی‌تواند وارد شود. هیچ تغییری انجام نشد.', 422);

        // نشست‌های باز به شناسه کاربر وابسته‌اند و ممکن است در داده بازیابی‌شده کس دیگری باشد؛ همه باید دوباره وارد شوند
        $pdo->exec('UPDATE `_new_users` SET session_version = GREATEST(session_version + 1, UNIX_TIMESTAMP())');
        // پیامک‌هایی که آن زمان در صف بودند دوباره فرستاده نشوند؛ مسیر پوشه داده‌ها هم مال همین هاست بماند
        if (in_array('sms_queue', $tables, true)) $pdo->exec("UPDATE `_new_sms_queue` SET status = 'failed', error = 'با بازیابی پشتیبان از صف خارج شد' WHERE status IN ('pending', 'sending')");
        $pdo->exec("DELETE FROM `_new_settings` WHERE k = 'storage_base'");
        $pdo->exec("INSERT INTO `_new_settings` (k, v) SELECT k, v FROM settings WHERE k = 'storage_base'");
        if (in_array('reminders_sent', $tables, true)) $pdo->exec('INSERT IGNORE INTO `_new_reminders_sent` (kind, ref) SELECT kind, ref FROM reminders_sent');

        $have = $pdo->query('SHOW TABLES')->fetchAll(PDO::FETCH_COLUMN);
        $swap = [];
        foreach ($tables as $t) {
            if (in_array($t, $have, true)) $swap[] = "`$t` TO `_old_$t`";
            $swap[] = "`_new_$t` TO `$t`";
        }
        $pdo->exec('RENAME TABLE ' . implode(', ', $swap));
        $drop('_old_');
    } finally {
        try { $drop('_new_'); $pdo->exec("SET time_zone = '" . db_time_offset() . "'"); } catch (Throwable $e) { error_log('[restore] cleanup: ' . $e->getMessage()); }
        q("SELECT RELEASE_LOCK('event_master_migrate')");
    }
}

function remove_tree(string $dir): void
{
    foreach (array_diff(@scandir($dir) ?: [], ['.', '..']) as $f) is_dir("$dir/$f") ? remove_tree("$dir/$f") : @unlink("$dir/$f");
    @rmdir($dir);
}

/** بازیابی از یکی از نسخه‌های فهرست؛ پیش از آن از وضعیت فعلی پشتیبان گرفته می‌شود تا قابل برگشت باشد */
function h_backup_restore(array $in, array $user): array
{
    $path = backup_path_or_fail($in['name'] ?? '');
    confirm_password($user, $in);
    @set_time_limit(900);
    ignore_user_abort(true); // بستن صفحه وسط کار، بازیابی را نیمه‌کاره نگذارد
    session_write_close();
    if ((int)q_val("SELECT GET_LOCK('event_master_restore', 0)") !== 1) throw new ApiError('یک بازیابی دیگر در حال انجام است.', 409);
    $tmp = backup_dir() . '/restore-' . bin2hex(random_bytes(4));
    try {
        if (!@mkdir($tmp, 0700)) throw new ApiError('پوشه موقت بازیابی ساخته نشد.', 500);
        backup_unpack($path, $tmp);
        $safety = backup_make(basename($path));
        // نام فایل‌ها تصادفی و یکتاست؛ فقط فایل‌های گم‌شده برگردانده می‌شوند و چیزی رونویسی یا حذف نمی‌شود
        $files = 0;
        foreach (backup_file_dirs() as $prefix => [$dir, $re]) {
            foreach (@scandir("$tmp/$prefix") ?: [] as $f) {
                if (!preg_match($re, $f) || is_file("$dir/$f")) continue;
                if (!@copy("$tmp/$prefix/$f", "$dir/$f")) throw new ApiError('برگرداندن فایل‌ها ناموفق بود. اطلاعات سیستم تغییری نکرد.', 500);
                @chmod("$dir/$f", $prefix === 'uploads' ? 0644 : 0600);
                $files++;
            }
        }
        backup_load_sql("$tmp/database.sql");
        notify(0, "اطلاعات سیستم توسط «{$user['full_name']}» از نسخه پشتیبان «" . basename($path) . '» بازیابی شد. وضعیت پیش از بازیابی در «' . $safety . '» نگه داشته شده است.', 'info', null);
    } finally {
        remove_tree($tmp);
        q("SELECT RELEASE_LOCK('event_master_restore')");
    }
    return ['success' => true, 'safety' => $safety, 'files' => $files];
}

function h_backup_list(): array
{
    return array_map(fn($f) => ['name' => basename($f), 'size' => filesize($f), 'created_at' => date('Y-m-d H:i:s', filemtime($f)), 'has_files' => (bool)preg_match('/\.tar(\.gz)?$/', $f)], backup_files());
}

function h_backup_create(): array
{
    $name = backup_make();
    return ['success' => true, 'name' => $name];
}

function backup_path_or_fail($name): string
{
    $name = basename((string)$name);
    if (!preg_match(BACKUP_NAME_RE, $name)) throw new ApiError('نام فایل نامعتبر است.');
    $path = backup_dir() . '/' . $name;
    if (!is_file($path)) throw new ApiError('فایل پشتیبان یافت نشد.', 404);
    return $path;
}

function h_backup_download(array $in): array
{
    $path = backup_path_or_fail($in['name'] ?? '');
    header_remove('Content-Type');
    header('Content-Type: application/octet-stream');
    header('Content-Length: ' . filesize($path));
    header('Content-Disposition: attachment; filename="' . basename($path) . '"');
    readfile($path);
    return ['__raw' => true];
}

function h_backup_delete(array $in): array
{
    @unlink(backup_path_or_fail($in['name'] ?? ''));
    return ['success' => true];
}

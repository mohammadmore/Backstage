<?php
declare(strict_types=1);

if (!defined('EVENT_APP')) { http_response_code(403); exit; }

const ADMIN_ROLES = ['superadmin', 'admin'];
// نقش‌های قابل تعریف از پنل: کارمند، مدیر پروژه (فقط رویدادهای خودش)، حسابدار (فقط بخش مالی)
const USER_ROLES = ['staff' => 'کارمند', 'manager' => 'مدیر پروژه', 'accountant' => 'حسابدار'];
const OFFICE_ROLES = ['superadmin', 'admin', 'manager', 'accountant'];
// نقش‌هایی که می‌توانند متصدی وظیفه شوند
const ASSIGNABLE_ROLES = ['staff', 'manager'];
// موعد پیش‌فرض هر فاز نسبت به شروع رویداد (دقیقه)
const TIMING_DEFAULT_OFFSET = [
    'پیش‌تولید' => -3 * 1440,
    'روز قبل از رویداد' => -1 * 1440,
    'روز رویداد' => 0,
    'پایان رویداد' => null,   // پایان رویداد
    'پس‌تولید' => 'end+3d',   // سه روز پس از پایان
];
const GUEST_CATEGORIES = ['عادی', 'VIP', 'سخنران', 'رسانه', 'میهمان ویژه', 'عوامل'];
const PAYMENT_METHODS = ['نقدی', 'کارت به کارت', 'واریز بانکی', 'چک', 'بیعانه', 'سایر'];
const TIMINGS = ['پیش‌تولید', 'روز قبل از رویداد', 'روز رویداد', 'پایان رویداد', 'پس‌تولید'];
// واحد شمارش سرویس. «مهمان» یعنی تعداد خودکار از تعداد مهمانان رویداد گرفته می‌شود؛ «پروژه» یعنی یک عدد ثابت
const GUEST_UNIT = 'مهمان';
const FIXED_UNIT = 'پروژه';
const SERVICE_UNITS = [FIXED_UNIT, 'عدد', 'نفر', 'روز', 'ساعت', 'شب', 'دستگاه', 'مترمربع'];
// برچسب‌هایی که پرسشنامه رویداد جدید بر اساس آن‌ها سرویس را پنهان یا پیشنهاد می‌کند (کلید => عنوان)
const SERVICE_TAGS = ['intl' => 'مهمان خارجی', 'travel' => 'مهمان شهر دیگر', 'outdoor' => 'فضای باز', 'stream' => 'پخش زنده', 'food' => 'ناهار و شام'];
const MASTER_TABLES = ['staff' => 'users', 'category' => 'categories', 'org' => 'organizations', 'venue' => 'venues', 'service' => 'services'];
const EVENT_STATUSES = [
    'draft' => 'پیش‌نویس',
    'confirmed' => 'قطعی',
    'in_progress' => 'در حال اجرا',
    'completed' => 'پایان‌یافته',
    'cancelled' => 'لغوشده',
];
// رویدادهایی که دیگر کاری روی آن‌ها جاری نیست (بدون یادآوری، تداخل و هشدار عقب‌افتادگی)
const CLOSED_STATUS_SQL = "('completed', 'cancelled')";
// فقط این وضعیت‌ها درآمد و طلب واقعی‌اند؛ پیش‌نویس و لغوشده جدا گزارش می‌شوند
const COMMITTED_STATUSES = ['confirmed', 'in_progress', 'completed'];

/** خطای قابل نمایش به کاربر */
class ApiError extends RuntimeException
{
    public int $status;
    public function __construct(string $message, int $status = 400)
    {
        parent::__construct($message);
        $this->status = $status;
    }
}

// ---------------------------------------------------------------
// تنظیمات و اتصال دیتابیس
// ---------------------------------------------------------------
/** @param array|null $set تنظیمات موقت هنگام نصب، پیش از ساخته شدن config.php */
function app_config(?array $set = null): array
{
    static $cfg = null;
    if ($cfg === null) {
        $file = __DIR__ . '/config.php';
        if (!$set && !is_file($file)) {
            throw new ApiError('فایل تنظیمات (inc/config.php) یافت نشد. فایل config.sample.php را کپی و تکمیل کنید.', 500);
        }
        $loaded = $set ?? require $file;
        if (!is_array($loaded) || empty($loaded['db'])) {
            throw new ApiError('فایل تنظیمات نامعتبر است.', 500);
        }
        $cfg = $loaded + [
            'timezone' => 'Asia/Tehran',
            'max_login_attempts' => 10,
            'max_upload_bytes' => 3 * 1024 * 1024,
            'session_lifetime' => 12 * 3600,
            'force_https' => true,
            'storage_dir' => '',
            'setup_key' => '',
        ];
    }
    return $cfg;
}

/** اختلاف ساعت منطقه زمانی برنامه با UTC، مثل +03:30 */
function db_time_offset(): string
{
    return (new DateTime('now', new DateTimeZone((string)app_config()['timezone'])))->format('P');
}

function db(): PDO
{
    static $pdo = null;
    if ($pdo === null) {
        $c = app_config()['db'];
        try {
            $pdo = new PDO(
                "mysql:host={$c['host']};dbname={$c['name']};charset=utf8mb4",
                $c['user'],
                $c['pass'],
                [
                    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                    PDO::ATTR_EMULATE_PREPARES => false,
                    PDO::ATTR_STRINGIFY_FETCHES => false,
                ]
            );
        } catch (PDOException $e) {
            error_log('DB connection failed: ' . $e->getMessage());
            throw new ApiError('اتصال به دیتابیس برقرار نشد.', 500);
        }
        // ساعت دیتابیس با ساعت برنامه یکی می‌شود؛ وگرنه NOW() روی هاستی با ساعت دیگر چند ساعت خطا دارد
        try { $pdo->exec("SET time_zone = '" . db_time_offset() . "'"); }
        catch (Throwable $e) { error_log('DB time zone not set: ' . $e->getMessage()); }
    }
    return $pdo;
}

function q(string $sql, array $params = []): PDOStatement
{
    $inTx = db()->inTransaction();
    for ($try = 1; ; $try++) {
        try {
            $st = db()->prepare($sql);
            $st->execute($params);
            return $st;
        } catch (PDOException $e) {
            // قفل متقابل (deadlock): دیتابیس همین دستور را کامل برگردانده و تکرارش بی‌خطر است.
            // داخل تراکنش کل کار برگشت خورده، پس تکرار یک دستور درست نیست.
            if ((int)($e->errorInfo[1] ?? 0) !== 1213 || $try >= 5 || $inTx) throw $e;
            usleep(random_int(5000, 40000) * $try);
        }
    }
}

function q_one(string $sql, array $params = []): ?array
{
    $row = q($sql, $params)->fetch();
    return $row === false ? null : $row;
}

function q_all(string $sql, array $params = []): array
{
    return q($sql, $params)->fetchAll();
}

function q_val(string $sql, array $params = [])
{
    $v = q($sql, $params)->fetchColumn();
    return $v === false ? null : $v;
}

// ---------------------------------------------------------------
// خروجی JSON
// ---------------------------------------------------------------
function json_out($data, int $status = 200): void
{
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
}

// ---------------------------------------------------------------
// نشست و احراز هویت
// ---------------------------------------------------------------
function is_https(): bool
{
    return (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https')
        || ((int)($_SERVER['SERVER_PORT'] ?? 0) === 443);
}

/**
 * پوشه ذخیره نشست‌ها و لاگ‌ها، بیرون از وب‌روت.
 * ترتیب: مقدار storage_dir در config.php ← پوشه‌ای کنار public_html ← (در صورت عدم امکان) inc/
 * پوشه inc با .htaccess محافظت می‌شود، ولی روی سرورهایی که .htaccess را نمی‌خوانند (مثل Nginx)
 * فقط نگهداری بیرون از وب‌روت امن است.
 */
function storage_dir(string $sub): string
{
    static $cache = [];
    if (isset($cache[$sub])) return $cache[$sub];
    $bases = [];
    $cfg = app_config();
    if (!empty($cfg['storage_dir'])) $bases[] = rtrim((string)$cfg['storage_dir'], '/\\');
    // توجه: realpath('') مسیر جاری را برمی‌گرداند؛ در خط فرمان DOCUMENT_ROOT خالی است
    $dr = PHP_SAPI === 'cli' ? '' : (string)($_SERVER['DOCUMENT_ROOT'] ?? '');
    $docroot = $dr !== '' ? @realpath($dr) : false;
    if ($docroot && dirname($docroot) !== $docroot) {
        $bases[] = dirname($docroot) . '/event-master-data-' . substr(md5(dirname(__DIR__)), 0, 8);
    } elseif (PHP_SAPI === 'cli') {
        // cron از خط فرمان: همان مسیری که وب‌سایت انتخاب کرده است
        try { $saved = (string)(q_val("SELECT v FROM settings WHERE k = 'storage_base'") ?? ''); } catch (Throwable $e) { $saved = ''; }
        if ($saved !== '') $bases[] = $saved;
    }
    foreach ($bases as $base) {
        $dir = $base . '/' . $sub;
        if ($docroot && strpos((string)@realpath($base) ?: $base, $docroot . DIRECTORY_SEPARATOR) === 0) continue; // داخل وب‌روت نباشد
        if (!@is_dir($dir)) @mkdir($dir, 0700, true);
        if (@is_dir($dir) && @is_writable($dir)) {
            if (PHP_SAPI !== 'cli' && empty($cache['__saved'])) {
                $cache['__saved'] = true;
                try { q("INSERT INTO settings (k, v) VALUES ('storage_base', ?) ON DUPLICATE KEY UPDATE v = VALUES(v)", [$base]); } catch (Throwable $e) { /* پیش از مهاجرت */ }
            }
            return $cache[$sub] = $dir;
        }
    }
    $dir = __DIR__ . '/' . $sub;
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    if (empty($cache['__warned'])) {
        $cache['__warned'] = true;
        error_log('[security] storage outside web root is not writable; falling back to inc/. Set storage_dir in inc/config.php.');
    }
    return $cache[$sub] = $dir;
}

/** هدایت لاگ خطاهای PHP به پوشه امن */
function configure_error_log(): void
{
    $dir = storage_dir('logs');
    if (is_dir($dir) && is_writable($dir)) ini_set('error_log', $dir . '/php-error.log');
}

function start_session(): void
{
    $lifetime = (int)app_config()['session_lifetime'];
    $dir = storage_dir('sessions');
    if (is_dir($dir) && is_writable($dir)) {
        session_save_path($dir);
        ini_set('session.gc_probability', '1');
        ini_set('session.gc_divisor', '100');
    }
    ini_set('session.gc_maxlifetime', (string)$lifetime);
    ini_set('session.use_strict_mode', '1');
    ini_set('session.use_only_cookies', '1');
    $path = rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'] ?? '/')), '/') . '/';
    session_name('EVMSESSID');
    session_set_cookie_params([
        'lifetime' => 0,
        'path' => $path,
        'secure' => is_https(),
        'httponly' => true,
        'samesite' => 'Strict',
    ]);
    session_start();

    // انقضای نشست در صورت عدم فعالیت
    $now = time();
    if (isset($_SESSION['last_seen']) && $now - (int)$_SESSION['last_seen'] > $lifetime) {
        $_SESSION = [];
        session_regenerate_id(true);
    }
    $_SESSION['last_seen'] = $now;
}

function is_admin_role(?string $role): bool
{
    return in_array($role, ADMIN_ROLES, true);
}

/** کاربر جاری (از دیتابیس خوانده می‌شود تا تغییر نقش/حذف کاربر بلافاصله اعمال شود) */
function current_user(): ?array
{
    static $cached = false;
    if (!empty($GLOBALS['__reset_current_user'])) { $cached = false; $GLOBALS['__reset_current_user'] = false; }
    if ($cached !== false) return $cached;
    $cached = null;
    $uid = (int)($_SESSION['uid'] ?? 0);
    if ($uid > 0) {
        $u = q_one('SELECT id, username, full_name, role, avatar, can_delegate, theme_pref, is_shadow, must_change_password, session_version, totp_enabled FROM users WHERE id = ?', [$uid]);
        // تغییر رمز (توسط خود کاربر یا مدیر) همه نشست‌های قبلی را باطل می‌کند
        if ($u && (int)$u['is_shadow'] === 0 && (int)($_SESSION['sv'] ?? -1) === (int)$u['session_version']) {
            $cached = public_user($u);
        } else {
            unset($_SESSION['uid'], $_SESSION['sv']);
        }
    }
    return $cached;
}

function forget_current_user(): void
{
    // بعد از تغییر وضعیت کاربر در همین درخواست، نسخه کش‌شده دوباره خوانده شود
    $GLOBALS['__reset_current_user'] = true;
}

function public_user(array $u): array
{
    $role = (string)$u['role'];
    return [
        'id' => (int)$u['id'],
        'username' => $u['username'],
        'full_name' => $u['full_name'],
        'role' => $role,
        'avatar' => $u['avatar'],
        'can_delegate' => (int)$u['can_delegate'],
        'theme_pref' => $u['theme_pref'] === 'dark' ? 'dark' : 'light',
        'is_admin' => is_admin_role($role),
        'is_office' => in_array($role, OFFICE_ROLES, true),
        'perms' => role_perms($role),
        'must_change_password' => (int)($u['must_change_password'] ?? 0) === 1,
        'totp_enabled' => (int)($u['totp_enabled'] ?? 0) === 1,
        'must_setup_2fa' => twofa_required_for($role) && (int)($u['totp_enabled'] ?? 0) !== 1,
        'twofa_mode' => twofa_mode(),
    ];
}

/** مجوزهای کلی هر نقش (محدودیت سطح رویداد جداگانه در event_access بررسی می‌شود) */
function role_perms(string $role): array
{
    $admin = is_admin_role($role);
    $mgr = $role === 'manager';
    $acc = $role === 'accountant';
    return [
        'master' => $admin,                     // ویرایش اطلاعات پایه
        'settings' => $admin,                   // تنظیمات، پشتیبان‌گیری، پیامک
        'events' => $admin || $mgr || $acc,     // دیدن رویدادها
        'all_events' => $admin || $acc,         // همه رویدادها (مدیر پروژه فقط رویدادهای خودش)
        'create_event' => $admin || $mgr,
        'tasks' => $admin || $mgr,              // مدیریت وظایف، تیم، مهمانان، پیوست‌ها
        'finance' => $admin || $mgr || $acc,    // فاکتور، پرداخت‌ها، هزینه نیروها
        'reports' => $admin || $mgr || $acc,
        'payouts' => $admin || $acc,
    ];
}

function is_office_role(?string $role): bool
{
    return in_array($role, OFFICE_ROLES, true);
}

// ---------------------------------------------------------------
// تنظیمات قابل ویرایش از پنل مدیر (جدول settings)
// ---------------------------------------------------------------
function get_setting(string $key, $default = null)
{
    static $cache = null;
    if ($cache === null) {
        $cache = [];
        try { foreach (q_all('SELECT k, v FROM settings') as $r) $cache[$r['k']] = $r['v']; } catch (Throwable $e) { /* پیش از مهاجرت */ }
    }
    if (func_num_args() === 3) { $cache = null; return null; } // پاک کردن کش
    return array_key_exists($key, $cache) ? $cache[$key] : $default;
}

function set_setting(string $key, ?string $value): void
{
    q('INSERT INTO settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [$key, (string)$value]);
    get_setting($key, null, true);
}

/** حالت ورود دومرحله‌ای: off | optional | required_office */
function twofa_mode(): string
{
    $m = (string)get_setting('twofa_mode', 'off');
    return in_array($m, ['off', 'optional', 'required_office'], true) ? $m : 'off';
}

function twofa_required_for(string $role): bool
{
    return twofa_mode() === 'required_office' && is_office_role($role);
}

// سقف کد اشتباه ورود دومرحله‌ای برای هر حساب در ۱۵ دقیقه
const TWOFA_MAX_TRIES = 5;
// سقف کلی تلاش ناموفق از یک IP، چند برابر سقف هر نام کاربری است (همه کاربران یک دفتر معمولاً یک IP دارند)
const LOGIN_IP_FACTOR = 5;

/** تعداد تلاش‌های ناموفق ۱۵ دقیقه اخیر برای یک کلید (IP یا شناسه حساب) */
function recent_attempts(string $key, string $where = '1=1', array $params = []): int
{
    return (int)q_val("SELECT COUNT(*) FROM login_attempts WHERE ip = ? AND created_at > (NOW() - INTERVAL 15 MINUTE) AND $where", [$key, ...$params]);
}

/** تایید دوباره رمز پیش از کارهای حساس (کسی که پشت سیستم بازِ کاربر نشسته نتواند انجامشان دهد) */
function confirm_password(array $user, array $in, string $field = 'password'): void
{
    $key = 'pw:' . (int)$user['id'];
    if (recent_attempts($key) >= (int)app_config()['max_login_attempts']) throw new ApiError('تعداد رمزهای اشتباه زیاد است. ۱۵ دقیقه دیگر دوباره تلاش کنید.', 429);
    $given = is_string($in[$field] ?? null) ? $in[$field] : '';
    if ($given === '' || !password_verify($given, (string)q_val('SELECT password FROM users WHERE id = ?', [$user['id']]))) {
        if ($given !== '') q('INSERT INTO login_attempts (ip, username) VALUES (?, ?)', [$key, mb_substr((string)$user['username'], 0, 50)]);
        throw new ApiError($given === '' ? 'رمز عبور فعلی خود را وارد کنید.' : 'رمز عبور اشتباه است.', 403);
    }
    q('DELETE FROM login_attempts WHERE ip = ?', [$key]);
}

// ---------------------------------------------------------------
// سیاست رمز عبور
// ---------------------------------------------------------------
const MIN_PASSWORD_LENGTH = 8;
const COMMON_PASSWORDS = [
    '123456', '1234567', '12345678', '123456789', '1234567890', '0987654321', '987654321', '654321', '123123', '123321',
    '111111', '1111111', '11111111', '000000', '00000000', '112233', '121212', '666666', '888888', '147258369', '123654789',
    'password', 'password1', 'passw0rd', 'qwerty', 'qwerty123', 'qwertyuiop', 'asdfgh', 'asdfghjkl', 'zxcvbnm', '1q2w3e4r',
    '1q2w3e4r5t', '1234qwer', 'qwer1234', 'abc123', 'abcd1234', 'admin', 'admin123', 'admin1234', 'administrator', 'iloveyou',
    'welcome', 'letmein', 'event', 'event123', 'eventmaster', 'iran1234', 'tehran', 'test1234', 'changeme',
];

/** null یعنی رمز قابل قبول است؛ در غیر این صورت دلیل رد */
function password_problem(string $pw, string $username = ''): ?string
{
    if (mb_strlen($pw) < MIN_PASSWORD_LENGTH) return 'رمز عبور باید حداقل ' . strtr((string)MIN_PASSWORD_LENGTH, ['0'=>'۰','1'=>'۱','2'=>'۲','3'=>'۳','4'=>'۴','5'=>'۵','6'=>'۶','7'=>'۷','8'=>'۸','9'=>'۹']) . ' کاراکتر باشد.';
    if (strlen($pw) > 72) return 'رمز عبور بیش از حد طولانی است.';
    $low = mb_strtolower(to_en_digits($pw));
    if (in_array($low, COMMON_PASSWORDS, true)) return 'این رمز عبور بسیار رایج و قابل حدس است.';
    if ($username !== '' && mb_strpos($low, mb_strtolower($username)) !== false) return 'رمز عبور نباید شامل نام کاربری باشد.';
    if (preg_match('/^(.)\1+$/u', $low)) return 'رمز عبور نباید از یک کاراکتر تکراری تشکیل شده باشد.';
    if (preg_match('/^\d+$/', $low) && (strpos('01234567890', $low) !== false || strpos('09876543210', $low) !== false)) return 'رمز عبور نباید یک دنباله عددی ساده باشد.';
    return null;
}

function require_user(): array
{
    $u = current_user();
    if (!$u) throw new ApiError('نشست شما منقضی شده است. لطفاً دوباره وارد شوید.', 401);
    return $u;
}

function require_admin(): array
{
    $u = require_user();
    if (!$u['is_admin']) throw new ApiError('شما به این بخش دسترسی ندارید.', 403);
    return $u;
}

function is_local_request(): bool
{
    $host = strtolower(preg_replace('/:\d+$/', '', (string)($_SERVER['HTTP_HOST'] ?? '')));
    return in_array($host, ['localhost', '127.0.0.1', '[::1]'], true);
}

/** مقدار تنظیمات PHP مثل «8M» به بایت؛ ۰ یعنی بدون محدودیت */
function ini_bytes(string $key): int
{
    $v = trim((string)ini_get($key));
    $n = (int)$v;
    return match (strtolower(substr($v, -1))) { 'g' => $n << 30, 'm' => $n << 20, 'k' => $n << 10, default => $n };
}

/** بیشترین حجم پیوستی که واقعاً به برنامه می‌رسد: کمترینِ تنظیم برنامه و محدودیت‌های هاست */
function max_attachment_bytes(): int
{
    $caps = [(int)(app_config()['max_attachment_bytes'] ?? 10 * 1024 * 1024), ini_bytes('upload_max_filesize')];
    $post = ini_bytes('post_max_size');
    if ($post > 0) $caps[] = max(1, $post - 8192); // فیلدهای همراه فایل هم جا می‌گیرند
    return min(array_filter($caps, fn($c) => $c > 0) ?: [10 * 1024 * 1024]);
}

function mb_label(int $bytes): string
{
    return rtrim(rtrim(number_format($bytes / 1048576, 1, '.', ''), '0'), '.') . ' مگابایت';
}

/** نشانی عمومی برنامه با / پایانی؛ cron نشانی را از آخرین باری که کاربر دفتری سایت را باز کرده می‌داند */
function site_url(): string
{
    if (PHP_SAPI === 'cli') return (string)get_setting('site_url', '');
    $host = (string)($_SERVER['HTTP_HOST'] ?? '');
    if (!preg_match('/^[a-z0-9.-]+(:\d{1,5})?$/i', $host)) return (string)get_setting('site_url', '');
    return (is_https() ? 'https' : 'http') . '://' . $host . rtrim(str_replace('\\', '/', dirname((string)($_SERVER['SCRIPT_NAME'] ?? '/'))), '/') . '/';
}

/** فقط در درخواست کاربر دفتری صدا زده می‌شود؛ هدر Host درخواست‌های عمومی قابل اعتماد نیست */
function remember_site_url(): void
{
    $u = site_url();
    if ($u !== '' && $u !== get_setting('site_url', '')) set_setting('site_url', $u);
}

function client_ip(): string
{
    return substr((string)($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0'), 0, 45);
}

// ---------------------------------------------------------------
// اعتبارسنجی ورودی
// ---------------------------------------------------------------
function to_en_digits(string $s): string
{
    return strtr($s, [
        '۰' => '0', '۱' => '1', '۲' => '2', '۳' => '3', '۴' => '4', '۵' => '5', '۶' => '6', '۷' => '7', '۸' => '8', '۹' => '9',
        '٠' => '0', '١' => '1', '٢' => '2', '٣' => '3', '٤' => '4', '٥' => '5', '٦' => '6', '٧' => '7', '٨' => '8', '٩' => '9',
        '٫' => '.', '٬' => '', ',' => '', '،' => '',
    ]);
}

function in_str(array $in, string $key, int $max = 255, bool $required = false, string $label = ''): string
{
    $v = $in[$key] ?? '';
    if (is_int($v) || is_float($v)) $v = (string)$v;
    if (!is_string($v)) $v = '';
    $v = trim($v);
    if ($required && $v === '') throw new ApiError(($label ?: $key) . ' الزامی است.');
    if (mb_strlen($v) > $max) throw new ApiError(($label ?: $key) . " نباید بیشتر از $max کاراکتر باشد.");
    return $v;
}

/** عدد صحیح؛ مقدار خالی => null */
function in_int(array $in, string $key, ?int $min = null, ?int $max = null, string $label = ''): ?int
{
    $v = $in[$key] ?? null;
    if ($v === null || $v === '' || $v === false) return null;
    if (is_string($v)) $v = trim(to_en_digits($v));
    if (is_bool($v) || !is_numeric($v) || (float)$v != (int)$v) throw new ApiError(($label ?: $key) . ' باید یک عدد صحیح باشد.');
    $v = (int)$v;
    if ($min !== null && $v < $min) throw new ApiError(($label ?: $key) . " نباید کمتر از $min باشد.");
    if ($max !== null && $v > $max) throw new ApiError(($label ?: $key) . " نباید بیشتر از $max باشد.");
    return $v;
}

// سقف مبلغ در ستون‌های decimal(15,2)
const MAX_MONEY = 9999999999999;

/** تلفن یا موبایل؛ موبایل ایران به شکل 09xxxxxxxxx ذخیره می‌شود. شماره خارجی باید با + یا 00 شروع شود */
function in_phone(array $in, string $key, string $label, bool $mobile = false): string
{
    $raw = in_str($in, $key, 30, false, $label);
    if ($raw === '') return '';
    if ($m = normalize_mobile($raw)) return $m;
    $v = preg_replace('/[\s().-]+/u', '', to_en_digits($raw));
    if (preg_match('/^(?:\+|00)(?!98)\d{8,15}$/', $v)) return $v;
    if (!$mobile && preg_match('/^(?:\+98|0098)?\d{4,11}$/', $v)) return $v;
    throw new ApiError($label . ' معتبر نیست' . ($mobile ? ' (مثال: ۰۹۱۲۱۲۳۴۵۶۷).' : ' (مثال: ۰۲۱۸۸۷۷۶۶۵۵).'));
}

/** شماره شبا با کنترل رقم‌های کنترلی (mod 97)؛ خروجی: IR و ۲۴ رقم */
function in_iban(array $in, string $key, string $label): string
{
    $v = strtoupper(preg_replace('/[\s-]+/u', '', to_en_digits(in_str($in, $key, 50, false, $label))));
    if ($v === '') return '';
    if (preg_match('/^\d{24}$/', $v)) $v = 'IR' . $v;
    if (!preg_match('/^IR\d{24}$/', $v)) throw new ApiError($label . ' باید IR و ۲۴ رقم باشد.');
    $rem = 0;
    foreach (str_split(substr($v, 4) . '1827' . substr($v, 2, 2)) as $d) $rem = ($rem * 10 + (int)$d) % 97; // I=18, R=27
    if ($rem !== 1) throw new ApiError($label . ' درست نیست. رقم‌ها را دوباره بررسی کنید.');
    return $v;
}

/** اگر مقدار فیلد همان مقدار ذخیره‌شده قبلی باشد، بدون بررسی دوباره برگردانده می‌شود */
function in_unless_same(array $in, string $key, ?array $existing, callable $parse): string
{
    $old = (string)($existing[$key] ?? '');
    return $old !== '' && trim((string)(is_scalar($in[$key] ?? null) ? $in[$key] : '')) === trim($old) ? $old : $parse();
}

/** عدد اعشاری (مبلغ)؛ مقدار خالی => null */
function in_money(array $in, string $key, string $label = ''): ?float
{
    $v = $in[$key] ?? null;
    if ($v === null || $v === '' || $v === false) return null;
    if (is_string($v)) $v = trim(to_en_digits($v));
    if (is_bool($v) || !is_numeric($v)) throw new ApiError(($label ?: $key) . ' باید یک عدد معتبر باشد.');
    $v = round((float)$v, 2);
    if ($v < 0) throw new ApiError(($label ?: $key) . ' نمی‌تواند منفی باشد.');
    if ($v > MAX_MONEY) throw new ApiError(($label ?: $key) . ' بیش از حد بزرگ است.');
    return $v;
}

function in_bool(array $in, string $key): bool
{
    $v = $in[$key] ?? false;
    if (is_string($v)) return in_array(strtolower(trim($v)), ['1', 'true', 'yes', 'on'], true);
    return (bool)$v;
}

function in_id(array $in, string $key, string $label = 'شناسه'): int
{
    $v = in_int($in, $key, 1, null, $label);
    if ($v === null) throw new ApiError("$label نامعتبر است.");
    return $v;
}

/** تاریخ/ساعت ورودی => 'Y-m-d H:i:s' یا null */
function in_datetime(array $in, string $key, string $label): ?string
{
    $v = $in[$key] ?? null;
    if ($v === null || $v === '') return null;
    if (!is_string($v)) throw new ApiError("$label نامعتبر است.");
    $v = trim(to_en_digits($v));
    foreach (['Y-m-d\TH:i', 'Y-m-d\TH:i:s', 'Y-m-d H:i', 'Y-m-d H:i:s'] as $fmt) {
        $d = DateTime::createFromFormat('!' . $fmt, $v);
        if ($d && $d->format($fmt) === $v) return $d->format('Y-m-d H:i:s');
    }
    throw new ApiError("$label نامعتبر است.");
}

function in_str_list(array $in, string $key, int $maxItems = 100, int $maxLen = 100): array
{
    $v = $in[$key] ?? [];
    if (!is_array($v)) return [];
    $out = [];
    foreach ($v as $item) {
        if (!is_string($item) && !is_int($item)) continue;
        $item = trim((string)$item);
        if ($item === '' || mb_strlen($item) > $maxLen) continue;
        if (!in_array($item, $out, true)) $out[] = $item;
        if (count($out) >= $maxItems) break;
    }
    return $out;
}

function json_list(?string $json): array
{
    if (!$json) return [];
    $v = json_decode($json, true);
    return is_array($v) ? $v : [];
}

function jenc($v): string
{
    return json_encode($v, JSON_UNESCAPED_UNICODE);
}

// ---------------------------------------------------------------
// آپلود عکس
// ---------------------------------------------------------------
function uploads_dir(): string
{
    return dirname(__DIR__) . '/uploads';
}

function is_own_upload(?string $path): bool
{
    return is_string($path) && preg_match('#^uploads/[A-Za-z0-9_.-]+\.(jpe?g|png|gif|webp)$#', $path) === 1;
}

function delete_upload(?string $path): void
{
    if (is_own_upload($path)) {
        $file = dirname(__DIR__) . '/' . $path;
        if (is_file($file)) @unlink($file);
    }
}

/**
 * پردازش مقدار تصویر ارسالی از فرانت.
 * - رشته data:image/... => اعتبارسنجی، بازسازی با GD و ذخیره
 * - همان مسیر قبلی => بدون تغییر
 * - رشته خالی => حذف تصویر
 * - هر مقدار دیگر => نادیده گرفته می‌شود (تصویر قبلی حفظ می‌شود)
 * خروجی: [مسیر جدید, مسیر فایلی که پس از ذخیره موفق باید حذف شود]
 */
function process_image($value, string $prefix, ?string $old, bool $logo = false): array
{
    $old = $old ?: '';
    if (!is_string($value)) return [$old, null];
    if ($value === '') return ['', $old !== '' ? $old : null];
    if ($value === $old) return [$old, null];
    if (!preg_match('#^data:image/[a-z0-9.+-]+;base64,#i', $value)) return [$old, null];

    $raw = base64_decode(substr($value, strpos($value, ',') + 1), true);
    if ($raw === false || $raw === '') throw new ApiError('فایل تصویر نامعتبر است.');
    if (strlen($raw) > (int)app_config()['max_upload_bytes']) throw new ApiError('حجم تصویر بیش از حد مجاز است.');
    $info = @getimagesizefromstring($raw);
    $allowed = [IMAGETYPE_JPEG => 'jpg', IMAGETYPE_PNG => 'png', IMAGETYPE_GIF => 'gif', IMAGETYPE_WEBP => 'webp'];
    if (!$info || !isset($allowed[$info[2]])) throw new ApiError('فقط تصاویر JPG، PNG، GIF یا WEBP مجاز هستند.');
    if ($info[0] > 6000 || $info[1] > 6000) throw new ApiError('ابعاد تصویر بیش از حد بزرگ است.');

    $dir = uploads_dir();
    if (!is_dir($dir) && !@mkdir($dir, 0755, true)) throw new ApiError('پوشه آپلود قابل ایجاد نیست.', 500);
    $name = $prefix . '_' . time() . '_' . bin2hex(random_bytes(6));

    if (function_exists('imagecreatefromstring') && function_exists('imagejpeg')) {
        // بازسازی تصویر: هرگونه محتوای مخفی داخل فایل حذف می‌شود
        $img = @imagecreatefromstring($raw);
        if (!$img) throw new ApiError('فایل تصویر قابل پردازش نیست.');
        $w = imagesx($img); $h = imagesy($img);
        if ($logo && function_exists('imagepng')) {
            // لوگو: شفافیت حفظ و حداکثر ۵۱۲ پیکسل
            $scale = min(1, 512 / max($w, $h));
            $nw = max(1, (int)round($w * $scale)); $nh = max(1, (int)round($h * $scale));
            $canvas = imagecreatetruecolor($nw, $nh);
            imagealphablending($canvas, false);
            imagesavealpha($canvas, true);
            imagefill($canvas, 0, 0, imagecolorallocatealpha($canvas, 0, 0, 0, 127));
            imagecopyresampled($canvas, $img, 0, 0, 0, 0, $nw, $nh, $w, $h);
            $rel = "uploads/$name.png";
            $ok = imagepng($canvas, dirname(__DIR__) . '/' . $rel, 6);
            imagedestroy($img); imagedestroy($canvas);
            if (!$ok) throw new ApiError('ذخیره تصویر با خطا مواجه شد.', 500);
            return [$rel, $old !== '' ? $old : null];
        }
        $canvas = imagecreatetruecolor($w, $h);
        imagefill($canvas, 0, 0, imagecolorallocate($canvas, 255, 255, 255));
        imagecopy($canvas, $img, 0, 0, 0, 0, $w, $h);
        $rel = "uploads/$name.jpg";
        $ok = imagejpeg($canvas, dirname(__DIR__) . '/' . $rel, 85);
        imagedestroy($img); imagedestroy($canvas);
        if (!$ok) throw new ApiError('ذخیره تصویر با خطا مواجه شد.', 500);
    } else {
        $rel = "uploads/$name." . $allowed[$info[2]];
        if (file_put_contents(dirname(__DIR__) . '/' . $rel, $raw) === false) throw new ApiError('ذخیره تصویر با خطا مواجه شد.', 500);
    }
    return [$rel, $old !== '' ? $old : null];
}

// ---------------------------------------------------------------
// لاگ و اعلان
// ---------------------------------------------------------------
function log_action(int $eventId, string $text): void
{
    $u = current_user();
    q('INSERT INTO event_logs (event_id, user_name, action) VALUES (?, ?, ?)', [$eventId, $u['full_name'] ?? 'سیستم', $text]);
}

/** $userId = 0 یعنی صندوق مشترک مدیران */
function notify(int $userId, string $msg, string $type = 'info', ?int $refId = null): void
{
    q('INSERT INTO notifications (user_id, message, type, ref_id) VALUES (?, ?, ?, ?)', [$userId, $msg, $type, $refId]);
    $GLOBALS['__push_pending'][] = [$userId, $msg, $type, $refId]; // پس از پاسخ به گوشی هم فرستاده می‌شود
}

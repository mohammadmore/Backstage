<?php
declare(strict_types=1);

define('EVENT_APP', true);

ini_set('display_errors', '0');
ini_set('log_errors', '1');
error_reporting(E_ALL);

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');
header('Referrer-Policy: same-origin');

require __DIR__ . '/bootstrap.php';
require __DIR__ . '/migrations.php';
require __DIR__ . '/access.php';
require __DIR__ . '/sms.php';
require __DIR__ . '/push.php';
require __DIR__ . '/totp.php';
require __DIR__ . '/install.php';

// ---------------------------------------------------------------
// جدول مسیرها: action => [تابع, سطح دسترسی, متد]
// سطح دسترسی: public | user | office (مدیر/مدیر پروژه/حسابدار) | planner (مدیر/مدیر پروژه) | admin
// دسترسی سطح رویداد داخل هر تابع با event_access بررسی می‌شود.
// ---------------------------------------------------------------
$ROUTES = [
    'login'               => ['h_login', 'public', 'POST'],
    'logout'              => ['h_logout', 'public', 'POST'],
    'me'                  => ['h_me', 'public', 'GET'],
    'update_theme'        => ['h_update_theme', 'user', 'POST'],
    'change_password'     => ['h_change_password', 'user', 'POST'],

    'get_master_data'     => ['h_get_master_data', 'office', 'GET'],
    'get_colleagues'      => ['h_get_colleagues', 'user', 'GET'],
    'add_master_item'     => ['h_add_master_item', 'admin', 'POST'],
    'edit_master_item'    => ['h_edit_master_item', 'admin', 'POST'],
    'delete_master_item'  => ['h_delete_master_item', 'admin', 'POST'],
    'update_sort'         => ['h_update_sort', 'admin', 'POST'],
    'set_order'           => ['h_set_order', 'admin', 'POST'],

    'create_event'        => ['h_create_event', 'planner', 'POST'],
    'update_event_details'=> ['h_update_event_details', 'planner', 'POST'],
    'get_events'          => ['h_get_events', 'office', 'GET'],
    'get_event_detail'    => ['h_get_event_detail', 'office', 'GET'],
    'update_event_status' => ['h_update_event_status', 'planner', 'POST'],

    'get_my_tasks'        => ['h_get_my_tasks', 'user', 'GET'],
    'update_task'         => ['h_update_task', 'user', 'POST'],
    'assign_role'         => ['h_assign_role', 'planner', 'POST'],
    'quick_replace'       => ['h_quick_replace', 'planner', 'POST'],
    'add_quick_task'      => ['h_add_quick_task', 'planner', 'POST'],
    'update_task_info'    => ['h_update_task_info', 'planner', 'POST'],
    'delete_task'         => ['h_delete_task', 'planner', 'POST'],
    'delete_finance_item' => ['h_delete_finance_item', 'office', 'POST'],

    'update_finance_item' => ['h_update_finance_item', 'office', 'POST'],
    'update_finance_totals'=> ['h_update_finance_totals', 'office', 'POST'],
    'add_event_service'   => ['h_add_event_service', 'office', 'POST'],
    'add_adhoc_service'   => ['h_add_adhoc_service', 'office', 'POST'],

    'request_delegation'  => ['h_request_delegation', 'user', 'POST'],
    'resolve_delegation'  => ['h_resolve_delegation', 'planner', 'POST'],
    'get_notifications'   => ['h_get_notifications', 'user', 'GET'],
    'mark_notif_read'     => ['h_mark_notif_read', 'user', 'POST'],
    'mark_all_notifs_read'=> ['h_mark_all_notifs_read', 'user', 'POST'],
    'login_2fa'           => ['h_login_2fa', 'public', 'POST'],
    'setup_admin'         => ['h_setup_admin', 'public', 'POST'],
];
// ماژول‌های قابلیت‌ها (هر فایل مسیرهای خود را به $ROUTES اضافه می‌کند)
foreach (glob(__DIR__ . '/modules/*.php') as $__m) require $__m;
unset($__m);

$pendingDeletes = [];

try {
    if (!is_file(config_path())) {
        date_default_timezone_set('Asia/Tehran');
        json_out(install_handle((string)($_GET['action'] ?? '')));
        return;
    }
    date_default_timezone_set((string)app_config()['timezone']);
    configure_error_log();
    if (is_https()) header('Strict-Transport-Security: max-age=15552000');
    $action = (string)($_GET['action'] ?? '');
    if (!isset($ROUTES[$action])) throw new ApiError('وب‌سرویس نامعتبر', 404);
    [$handler, $access, $method] = $ROUTES[$action];

    $reqMethod = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if ($reqMethod !== $method) throw new ApiError('متد درخواست نامعتبر است.', 405);
    // محافظت در برابر CSRF: درخواست‌های POST باید هدر اختصاصی برنامه را داشته باشند
    // (فرم‌ها و سایت‌های دیگر بدون مجوز CORS قادر به ارسال این هدر نیستند)
    if ($reqMethod === 'POST' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'EventMaster') {
        throw new ApiError('درخواست نامعتبر است.', 403);
    }

    // بدنه بزرگ‌تر از حد PHP بی‌صدا دور ریخته می‌شود؛ بدون این بررسی خطای بی‌ربطی مثل «رویداد نامعتبر» دیده می‌شد
    $postMax = ini_bytes('post_max_size');
    if ($reqMethod === 'POST' && $postMax > 0 && (int)($_SERVER['CONTENT_LENGTH'] ?? 0) > $postMax) {
        throw new ApiError('حجم فایل یا اطلاعات ارسالی بیشتر از حد مجاز سرور (' . mb_label($postMax) . ') است.', 413);
    }

    run_migrations();
    start_session();

    $input = [];
    if ($reqMethod === 'POST' && stripos((string)($_SERVER['CONTENT_TYPE'] ?? ''), 'multipart/form-data') === 0) {
        $input = $_POST; // آپلود فایل
    } elseif ($reqMethod === 'POST') {
        $raw = file_get_contents('php://input');
        $decoded = $raw !== '' ? json_decode((string)$raw, true) : [];
        if (!is_array($decoded)) throw new ApiError('داده ارسالی نامعتبر است.');
        $input = $decoded;
    } else {
        $input = $_GET;
    }

    // ارسال رمز عبور فقط روی HTTPS (در صورت فعال بودن force_https در تنظیمات)
    if (in_array($action, ['login', 'login_2fa', 'setup_admin', 'change_password'], true) && !is_https() && !empty(app_config()['force_https']) && !is_local_request()) {
        throw new ApiError('برای امنیت رمز عبور، سایت را با https:// باز کنید.', 403);
    }

    $user = null;
    if ($access !== 'public') {
        $user = require_user();
        $okAccess = match ($access) {
            'user' => true,
            'office' => $user['perms']['events'],
            'planner' => $user['perms']['tasks'],
            'admin' => $user['is_admin'],
            default => false,
        };
        if (!$okAccess) throw new ApiError('شما به این بخش دسترسی ندارید.', 403);
    }
    // کاربری که رمزش ضعیف است تا تغییر رمز، فقط به همین چند عملیات دسترسی دارد
    if ($user && $user['must_change_password'] && !in_array($action, ['change_password', 'logout', 'me'], true)) {
        throw new ApiError('ابتدا باید رمز عبور خود را تغییر دهید.', 403);
    }
    // ورود دومرحله‌ای الزامی ولی هنوز فعال نشده
    if ($user && !$user['must_change_password'] && $user['must_setup_2fa'] && !in_array($action, ['twofa_setup_begin', 'twofa_setup_confirm', 'logout', 'me', 'change_password'], true)) {
        throw new ApiError('ابتدا باید ورود دومرحله‌ای را برای حساب خود فعال کنید.', 403);
    }
    // نوشتن نشست تمام شد؛ قفل فایل نشست آزاد می‌شود تا درخواست‌های موازی معطل نمانند
    if (!in_array($action, ['login', 'login_2fa', 'setup_admin', 'logout', 'change_password', 'twofa_setup_begin', 'twofa_setup_confirm'], true)) session_write_close();

    $result = $handler($input, $user);
    if (!is_array($result) || empty($result['__raw'])) json_out($result ?? ['success' => true]);

    foreach ($pendingDeletes as $p) delete_upload($p);

    // پیامک‌های صف‌شده و اعلان گوشی پس از پاسخ به کاربر فرستاده می‌شوند (کاربر منتظر نمی‌ماند)
    if (!empty($GLOBALS['__sms_pending']) || push_has_work()) {
        if (function_exists('fastcgi_finish_request')) fastcgi_finish_request();
        elseif (function_exists('litespeed_finish_request')) litespeed_finish_request();
        try { push_flush(); } catch (Throwable $e) { error_log('[push] ' . $e->getMessage()); }
        try { if (!empty($GLOBALS['__sms_pending'])) sms_process_queue(10); } catch (Throwable $e) { error_log('[sms] ' . $e->getMessage()); }
    }
} catch (ApiError $e) {
    if (db_in_tx()) db()->rollBack();
    json_out(['error' => $e->getMessage()], $e->status);
} catch (Throwable $e) {
    if (db_in_tx()) db()->rollBack();
    error_log('[' . ($action ?? '') . '] ' . get_class($e) . ': ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
    json_out(['error' => 'خطای داخلی سرور. لطفاً دوباره تلاش کنید.'], 500);
}

function db_in_tx(): bool
{
    try { return db()->inTransaction(); } catch (Throwable $e) { return false; }
}

/** فایل‌های قدیمی فقط پس از موفقیت کامل درخواست حذف می‌شوند */
function delete_after_success(?string $path): void
{
    global $pendingDeletes;
    if ($path) $pendingDeletes[] = $path;
}

// ===============================================================
// احراز هویت
// ===============================================================
function h_login(array $in): array
{
    $username = in_str($in, 'username', 50);
    $password = is_string($in['password'] ?? null) ? $in['password'] : '';
    $ip = client_ip();
    $max = (int)app_config()['max_login_attempts'];

    q('DELETE FROM login_attempts WHERE created_at < (NOW() - INTERVAL 1 DAY)');
    // سقف اصلی برای هر نام کاربری از هر IP است تا اشتباه یک نفر، بقیه کاربران همان شبکه را قفل نکند؛
    // سقف کلی IP فقط جلوی امتحان کردن پشت‌سرهم نام‌های کاربری مختلف را می‌گیرد (تلاش‌های پورتال و راه‌اندازی جدا شمرده می‌شوند)
    if (recent_attempts($ip, 'username = ?', [$username]) >= $max) throw new ApiError('تعداد تلاش‌های ناموفق برای این نام کاربری زیاد است. ۱۵ دقیقه دیگر دوباره تلاش کنید.', 429);
    if (recent_attempts($ip, "username NOT IN ('#portal', '#setup')") >= $max * LOGIN_IP_FACTOR) throw new ApiError('تعداد تلاش‌های ناموفق از این شبکه زیاد است. ۱۵ دقیقه دیگر دوباره تلاش کنید.', 429);

    $found = null;
    if ($username !== '' && $password !== '') {
        $cands = q_all('SELECT * FROM users WHERE username = ? AND is_shadow = 0', [$username]);
        foreach ($cands as $c) {
            $hash = (string)$c['password'];
            $isHash = password_get_info($hash)['algo'] !== null;
            $ok = $isHash ? password_verify($password, $hash) : hash_equals($hash, $password);
            if ($ok) {
                if (!$isHash || password_needs_rehash($hash, PASSWORD_DEFAULT)) {
                    q('UPDATE users SET password = ? WHERE id = ?', [password_hash($password, PASSWORD_DEFAULT), $c['id']]);
                }
                $found = $c;
                break;
            }
        }
    }
    if (!$found) {
        q('INSERT INTO login_attempts (ip, username) VALUES (?, ?)', [$ip, mb_substr($username, 0, 50)]);
        throw new ApiError('نام کاربری یا رمز عبور اشتباه است.', 401);
    }
    q('DELETE FROM login_attempts WHERE ip = ? AND username = ?', [$ip, $username]);
    // رمزهای ضعیف قدیمی (مثل 123456 پیش‌فرض نسخه قبل) => اجبار به تغییر رمز
    if (password_problem($password, (string)$found['username']) !== null && (int)$found['must_change_password'] !== 1) {
        q('UPDATE users SET must_change_password = 1 WHERE id = ?', [$found['id']]);
        $found['must_change_password'] = 1;
    }
    session_regenerate_id(true);
    // ورود دومرحله‌ای: تا تایید کد، نشست کامل ساخته نمی‌شود
    if (twofa_mode() !== 'off' && (int)($found['totp_enabled'] ?? 0) === 1) {
        unset($_SESSION['uid'], $_SESSION['sv']);
        $_SESSION['pending_2fa'] = ['uid' => (int)$found['id'], 'sv' => (int)$found['session_version'], 'at' => time()];
        return ['success' => true, 'twofa_required' => true];
    }
    $_SESSION['uid'] = (int)$found['id'];
    $_SESSION['sv'] = (int)$found['session_version'];
    $_SESSION['last_seen'] = time();
    return ['success' => true, 'user' => public_user($found)];
}

/**
 * مرحله دوم ورود: کد ۶ رقمی برنامه احراز هویت یا یکی از کدهای پشتیبان.
 * سقف تلاش برای هر حساب است، نه هر نشست یا IP؛ پس با ورود دوباره یا تعویض IP صفر نمی‌شود.
 * پاسخ‌ها: 401 = کد اشتباه (همین مرحله)، 410 و 429 = برگشت به مرحله نام کاربری و رمز
 */
function h_login_2fa(array $in): array
{
    $p = $_SESSION['pending_2fa'] ?? null;
    if (!$p || time() - (int)$p['at'] > 300) { unset($_SESSION['pending_2fa']); throw new ApiError('زمان ورود به پایان رسید. دوباره نام کاربری و رمز را وارد کنید.', 410); }
    $u = q_one('SELECT * FROM users WHERE id = ?', [(int)$p['uid']]);
    if (!$u || (int)$u['totp_enabled'] !== 1) { unset($_SESSION['pending_2fa']); throw new ApiError('حساب کاربری نامعتبر است. دوباره وارد شوید.', 410); }
    // تلاش پیش از بررسی کد ثبت می‌شود تا درخواست‌های هم‌زمان هم شمرده شوند
    $key = '2fa:' . (int)$u['id'];
    q('INSERT INTO login_attempts (ip, username) VALUES (?, ?)', [$key, mb_substr((string)$u['username'], 0, 50)]);
    $attemptId = (int)db()->lastInsertId();
    if (recent_attempts($key) > TWOFA_MAX_TRIES) {
        q('DELETE FROM login_attempts WHERE id = ?', [$attemptId]);
        unset($_SESSION['pending_2fa']);
        throw new ApiError('تعداد کدهای اشتباه برای این حساب زیاد است. ۱۵ دقیقه دیگر دوباره تلاش کنید.', 429);
    }
    $code = preg_replace('/[\s-]+/u', '', to_en_digits((string)($in['code'] ?? '')));
    $ok = false;
    if (preg_match('/^\d{6}$/', $code)) {
        $step = totp_verify((string)$u['totp_secret'], $code, $u['totp_last_step'] !== null ? (int)$u['totp_last_step'] : null);
        if ($step !== null) { q('UPDATE users SET totp_last_step = ? WHERE id = ?', [$step, $u['id']]); $ok = true; }
    } elseif ($code !== '') {
        $codes = json_list($u['totp_backup']);
        foreach ($codes as $i => $h) {
            if (password_verify(strtolower($code), (string)$h)) { unset($codes[$i]); q('UPDATE users SET totp_backup = ? WHERE id = ?', [jenc(array_values($codes)), $u['id']]); $ok = true; break; }
        }
    }
    if (!$ok) throw new ApiError('کد واردشده صحیح نیست.', 401);
    q('DELETE FROM login_attempts WHERE ip = ?', [$key]);
    unset($_SESSION['pending_2fa']);
    session_regenerate_id(true);
    $_SESSION['uid'] = (int)$u['id'];
    $_SESSION['sv'] = (int)$u['session_version'];
    $_SESSION['last_seen'] = time();
    return ['success' => true, 'user' => public_user($u)];
}

function h_logout(): array
{
    $_SESSION = [];
    if (ini_get('session.use_cookies')) {
        $p = session_get_cookie_params();
        setcookie(session_name(), '', ['expires' => time() - 42000, 'path' => $p['path'], 'secure' => $p['secure'], 'httponly' => true, 'samesite' => 'Strict']);
    }
    session_destroy();
    return ['success' => true];
}

function h_me(): array
{
    $u = current_user();
    return $u ? ['user' => $u] : ['user' => null, 'needs_setup' => !has_admin()];
}

function has_admin(): bool
{
    return (bool)q_val("SELECT id FROM users WHERE is_shadow = 0 AND role IN ('" . implode("','", ADMIN_ROLES) . "') LIMIT 1");
}

/**
 * نصب تازه: ساخت اولین مدیر سیستم.
 * فقط وقتی هیچ مدیری نیست و فقط با کلیدی که صاحب هاست در inc/config.php نوشته است
 * (تا کسی که زودتر آدرس سایت را پیدا کند نتواند خودش را مدیر کند).
 */
function h_setup_admin(array $in): array
{
    if (has_admin()) throw new ApiError('مدیر سیستم قبلاً ساخته شده است. صفحه را دوباره باز کنید و وارد شوید.', 409);
    $key = trim((string)app_config()['setup_key']);
    if (mb_strlen($key) < 12) throw new ApiError('ابتدا در فایل inc/config.php مقدار setup_key را با یک عبارت حداقل ۱۲ کاراکتری پر کنید.', 403);
    $ip = client_ip();
    if (recent_attempts($ip, "username = '#setup'") >= (int)app_config()['max_login_attempts']) {
        throw new ApiError('تعداد تلاش‌های ناموفق زیاد است. ۱۵ دقیقه دیگر دوباره تلاش کنید.', 429);
    }
    if (!hash_equals($key, in_str($in, 'setup_key', 255))) {
        q("INSERT INTO login_attempts (ip, username) VALUES (?, '#setup')", [$ip]);
        throw new ApiError('کلید راه‌اندازی با مقدار setup_key در inc/config.php یکی نیست.', 403);
    }
    $id = create_first_admin(...admin_fields($in));
    q('DELETE FROM login_attempts WHERE ip = ?', [$ip]);
    return ['success' => true, 'user' => login_as($id)];
}

/** مشخصات اولین مدیر: [نام, نام کاربری, رمز] */
function admin_fields(array $in): array
{
    $fullName = in_str($in, 'full_name', 100, true, 'نام و نام خانوادگی');
    $username = in_str($in, 'username', 50, true, 'نام کاربری');
    if (preg_match('/\s/u', $username)) throw new ApiError('نام کاربری نباید فاصله داشته باشد.');
    $password = is_string($in['password'] ?? null) ? $in['password'] : '';
    if ($problem = password_problem($password, $username)) throw new ApiError($problem);
    return [$fullName, $username, $password];
}

function create_first_admin(string $fullName, string $username, string $password): int
{
    if ((int)q_val("SELECT GET_LOCK('event_master_setup', 10)") !== 1) throw new ApiError('چند لحظه دیگر دوباره تلاش کنید.', 503);
    try {
        if (has_admin()) throw new ApiError('مدیر سیستم قبلاً ساخته شده است. صفحه را دوباره باز کنید و وارد شوید.', 409);
        if (q_val('SELECT id FROM users WHERE username = ?', [$username])) throw new ApiError('این نام کاربری قبلاً استفاده شده است.');
        q("INSERT INTO users (username, password, full_name, role, is_shadow, rating_score, rating_count) VALUES (?, ?, ?, 'superadmin', 0, 0, 0)", [$username, password_hash($password, PASSWORD_DEFAULT), $fullName]);
        return (int)db()->lastInsertId();
    } finally {
        q("SELECT RELEASE_LOCK('event_master_setup')");
    }
}

function login_as(int $id): array
{
    $u = q_one('SELECT * FROM users WHERE id = ?', [$id]);
    session_regenerate_id(true);
    $_SESSION['uid'] = $id;
    $_SESSION['sv'] = (int)$u['session_version'];
    $_SESSION['last_seen'] = time();
    return public_user($u);
}

function h_update_theme(array $in, array $user): array
{
    $theme = ($in['theme'] ?? '') === 'dark' ? 'dark' : 'light';
    q('UPDATE users SET theme_pref = ? WHERE id = ?', [$theme, $user['id']]);
    return ['success' => true];
}

/** تغییر رمز توسط خود کاربر: سایر نشست‌های باز او باطل می‌شوند، نشست فعلی حفظ می‌شود */
function h_change_password(array $in, array $user): array
{
    $current = is_string($in['current_password'] ?? null) ? $in['current_password'] : '';
    $new = is_string($in['new_password'] ?? null) ? $in['new_password'] : '';
    $row = q_one('SELECT password FROM users WHERE id = ?', [$user['id']]);
    $hash = (string)($row['password'] ?? '');
    $isHash = password_get_info($hash)['algo'] !== null;
    if ($current === '' || !($isHash ? password_verify($current, $hash) : hash_equals($hash, $current))) {
        throw new ApiError('رمز عبور فعلی اشتباه است.');
    }
    if ($problem = password_problem($new, $user['username'])) throw new ApiError($problem);
    if (hash_equals($current, $new)) throw new ApiError('رمز جدید باید با رمز فعلی متفاوت باشد.');
    q('UPDATE users SET password = ?, must_change_password = 0, session_version = session_version + 1 WHERE id = ?', [password_hash($new, PASSWORD_DEFAULT), $user['id']]);
    session_regenerate_id(true);
    $_SESSION['sv'] = (int)q_val('SELECT session_version FROM users WHERE id = ?', [$user['id']]);
    forget_current_user();
    return ['success' => true, 'user' => current_user()];
}

// ===============================================================
// اطلاعات پایه
// ===============================================================
function staff_role_sql(): string
{
    return "role NOT IN ('" . implode("','", ADMIN_ROLES) . "')";
}

/**
 * ساخت و ویرایش «مدیر کل» با مدیر اصلی (superadmin) است؛ اگر مدیر اصلی وجود نداشته باشد، هر مدیر کل.
 * حساب مدیر اصلی از این بخش ویرایش نمی‌شود.
 */
function can_manage_admins(array $user): bool
{
    return $user['role'] === 'superadmin' || ($user['role'] === 'admin' && !q_val("SELECT id FROM users WHERE role = 'superadmin' AND is_shadow = 0 LIMIT 1"));
}

/** نقش‌هایی که این مدیر اجازه ویرایش و حذفشان را دارد */
function editable_role_sql(array $user): string
{
    return can_manage_admins($user) ? "role <> 'superadmin'" : staff_role_sql();
}

function h_get_master_data(array $in, array $user): array
{
    // اطلاعات حساس (شبا، تلفن دوم) فقط برای مدیر کل و حسابدار
    $sensitive = $user['is_admin'] || $user['role'] === 'accountant';
    $staffCols = 'id, username, full_name, role, is_shadow, phone, skills, sort_order, avatar, can_delegate, default_fee, rating_score, rating_count, totp_enabled' . ($sensitive ? ', phone2, iban' : '');
    return [
        'categories' => q_all('SELECT * FROM categories ORDER BY sort_order ASC, id ASC'),
        'services' => q_all('SELECT * FROM services ORDER BY sort_order ASC, id ASC'),
        'staff' => q_all("SELECT $staffCols FROM users WHERE " . staff_role_sql() . ' ORDER BY sort_order ASC, id ASC'),
        'organizations' => q_all('SELECT * FROM organizations ORDER BY sort_order ASC, id ASC'),
        'venues' => q_all('SELECT * FROM venues ORDER BY sort_order ASC, id ASC'),
        'admins' => can_manage_admins($user) ? q_all("SELECT $staffCols FROM users WHERE role = 'admin' ORDER BY id") : null,
        'managers' => q_all("SELECT id, full_name FROM users WHERE role = 'manager' AND is_shadow = 0 ORDER BY full_name"),
    ];
}

/** لیست حداقلی همکاران برای فرم واگذاری (بدون تلفن و شبا) */
function h_get_colleagues(array $in, array $user): array
{
    if (!$user['is_admin'] && (int)$user['can_delegate'] !== 1) throw new ApiError('شما مجوز واگذاری وظیفه ندارید.', 403);
    return q_all('SELECT id, full_name, avatar, is_shadow FROM users WHERE ' . assignable_sql() . ' AND id <> ? ORDER BY sort_order ASC, id ASC', [$user['id']]);
}

function master_type(array $in): string
{
    $type = (string)($in['type'] ?? '');
    if (!isset(MASTER_TABLES[$type])) throw new ApiError('نوع داده نامعتبر');
    return $type;
}

function next_sort(string $table): int
{
    return (int)(q_val("SELECT MAX(sort_order) FROM `$table`") ?? 0) + 1;
}

function h_add_master_item(array $in): array
{
    return save_master_item(master_type($in), $in, null);
}

function h_edit_master_item(array $in): array
{
    return save_master_item(master_type($in), $in, in_id($in, 'id'));
}

function save_master_item(string $type, array $in, ?int $id): array
{
    $table = MASTER_TABLES[$type];
    $existing = null;
    $me = current_user();
    if ($id !== null) {
        $existing = q_one("SELECT * FROM `$table` WHERE id = ?" . ($type === 'staff' ? ' AND ' . editable_role_sql($me) : ''), [$id]);
        if (!$existing) throw new ApiError('آیتم مورد نظر یافت نشد.', 404);
    }

    if ($type === 'category') {
        $name = in_str($in, 'name', 100, true, 'نام دسته‌بندی');
        if ($id) q('UPDATE categories SET name = ? WHERE id = ?', [$name, $id]);
        else { q('INSERT INTO categories (name, sort_order) VALUES (?, ?)', [$name, next_sort($table)]); $id = (int)db()->lastInsertId(); }
    }

    elseif ($type === 'staff') {
        $fullName = in_str($in, 'full_name', 100, true, 'نام و نام خانوادگی');
        $isShadow = in_bool($in, 'is_shadow');
        $username = in_str($in, 'username', 50, false, 'نام کاربری');
        $password = is_string($in['password'] ?? null) ? $in['password'] : '';
        if ($username === '' && $existing) $username = (string)$existing['username'];
        if ($username === '') {
            if (!$isShadow) throw new ApiError('کاربران فعال به نام کاربری نیاز دارند.');
            $username = 'shadow_' . bin2hex(random_bytes(4));
        }
        if (preg_match('/\s/u', $username)) throw new ApiError('نام کاربری نباید فاصله داشته باشد.');
        if ((int)q_val('SELECT COUNT(*) FROM users WHERE username = ? AND id <> ?', [$username, $id ?? 0]) > 0) {
            throw new ApiError('این نام کاربری قبلاً استفاده شده است.');
        }
        $hash = null;
        if ($password !== '') {
            if ($problem = password_problem($password, $username)) throw new ApiError($problem);
            $hash = password_hash($password, PASSWORD_DEFAULT);
        } elseif (!$existing) {
            if (!$isShadow) throw new ApiError('برای کاربر فعال، رمز عبور الزامی است.');
            $hash = password_hash(bin2hex(random_bytes(16)), PASSWORD_DEFAULT);
        } elseif ((int)$existing['is_shadow'] === 1 && !$isShadow) {
            throw new ApiError('برای فعال کردن کاربر خاموش، یک رمز عبور تعیین کنید.');
        }
        [$avatar, $oldFile] = process_image($in['avatar'] ?? ($existing['avatar'] ?? ''), 'avatar', $existing['avatar'] ?? null);
        $fields = [
            'username' => $username,
            'full_name' => $fullName,
            'avatar' => $avatar,
            'is_shadow' => $isShadow ? 1 : 0,
            // مقدار قدیمی که تغییری نکرده، جلوی ذخیره بقیه فرم را نمی‌گیرد
            'phone' => in_unless_same($in, 'phone', $existing, fn() => in_phone($in, 'phone', 'شماره موبایل', true)),
            'phone2' => in_unless_same($in, 'phone2', $existing, fn() => in_phone($in, 'phone2', 'شماره تماس ۲')),
            'iban' => in_unless_same($in, 'iban', $existing, fn() => in_iban($in, 'iban', 'شماره شبا')),
            'skills' => jenc(in_str_list($in, 'skills')),
            'can_delegate' => in_bool($in, 'can_delegate') ? 1 : 0,
            'default_fee' => in_money($in, 'default_fee', 'دستمزد پیش‌فرض'),
        ];
        $role = (string)($in['role'] ?? ($existing['role'] ?? 'staff'));
        if ($role === 'admin') {
            if (!can_manage_admins($me)) throw new ApiError('فقط مدیر اصلی سیستم می‌تواند مدیر کل بسازد.', 403);
        } elseif (!isset(USER_ROLES[$role])) $role = 'staff';
        if ($role !== 'staff' && $isShadow) throw new ApiError('مدیر کل، مدیر پروژه و حسابدار باید کاربر فعال (با نام کاربری) باشند.');
        if ($id === (int)$me['id'] && $role !== $me['role']) throw new ApiError('نقش حساب خودتان را نمی‌توانید عوض کنید.');
        $fields['role'] = $role;
        $roleChanged = $existing && $existing['role'] !== $role;
        if ($hash !== null) {
            $fields['password'] = $hash;
            // رمزی که مدیر تعیین می‌کند موقت است: کاربر در اولین ورود باید آن را عوض کند
            if (!$isShadow && $password !== '') $fields['must_change_password'] = 1;
        }
        if ($id) {
            $set = implode(', ', array_map(fn($k) => "`$k` = ?", array_keys($fields)));
            // تغییر رمز یا خاموش کردن کاربر => نشست‌های باز او باطل می‌شوند
            if ($hash !== null || $isShadow || $roleChanged) $set .= ', session_version = session_version + 1';
            q("UPDATE users SET $set WHERE id = ?", [...array_values($fields), $id]);
        } else {
            $fields += ['sort_order' => next_sort($table), 'rating_score' => 0, 'rating_count' => 0]; // بدون رأی، بدون امتیاز
            $cols = implode(', ', array_map(fn($k) => "`$k`", array_keys($fields)));
            q("INSERT INTO users ($cols) VALUES (" . implode(', ', array_fill(0, count($fields), '?')) . ')', array_values($fields));
            $id = (int)db()->lastInsertId();
        }
        delete_after_success($oldFile);
    }

    elseif ($type === 'org') {
        $name = in_str($in, 'name', 100, true, 'نام سازمان');
        $contacts = [];
        foreach ((is_array($in['contacts'] ?? null) ? $in['contacts'] : []) as $c) {
            if (!is_array($c)) continue;
            $cn = in_str($c, 'name', 100);
            if ($cn === '') continue;
            $contacts[] = ['name' => $cn, 'phone' => in_str($c, 'phone', 30)];
        }
        [$logo, $oldFile] = process_image($in['logo'] ?? ($existing['logo'] ?? ''), 'logo', $existing['logo'] ?? null);
        $vals = [$name, $logo, in_str($in, 'national_id', 50, false, 'شناسه ملی'), jenc($contacts)];
        if ($id) q('UPDATE organizations SET name = ?, logo = ?, national_id = ?, contacts = ? WHERE id = ?', [...$vals, $id]);
        else { q('INSERT INTO organizations (name, logo, national_id, contacts, sort_order) VALUES (?, ?, ?, ?, ?)', [...$vals, next_sort($table)]); $id = (int)db()->lastInsertId(); }
        delete_after_success($oldFile);
    }

    elseif ($type === 'venue') {
        $gps = in_str($in, 'gps_link', 1000, false, 'لینک لوکیشن');
        if ($gps !== '') {
            if (!preg_match('#^[a-z][a-z0-9+.-]*://#i', $gps)) $gps = 'https://' . $gps;
            if (!preg_match('#^https?://#i', $gps) || !filter_var($gps, FILTER_VALIDATE_URL)) throw new ApiError('لینک لوکیشن نامعتبر است.');
        }
        $vals = [
            in_str($in, 'name', 100, true, 'نام مکان'),
            in_str($in, 'venue_type', 50),
            in_int($in, 'capacity', 0, 1000000, 'ظرفیت') ?? 0,
            $gps,
            in_str($in, 'address', 2000, false, 'آدرس'),
            jenc(in_str_list($in, 'facilities')),
        ];
        if ($id) q('UPDATE venues SET name = ?, venue_type = ?, capacity = ?, gps_link = ?, address = ?, facilities = ? WHERE id = ?', [...$vals, $id]);
        else { q('INSERT INTO venues (name, venue_type, capacity, gps_link, address, facilities, sort_order, rating_score, rating_count) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0)', [...$vals, next_sort($table)]); $id = (int)db()->lastInsertId(); }
    }

    elseif ($type === 'service') {
        $name = in_str($in, 'name', 100, true, 'نام سرویس');
        $catId = in_int($in, 'category_id', 1, null, 'دسته‌بندی');
        if ($catId !== null && !q_val('SELECT id FROM categories WHERE id = ?', [$catId])) throw new ApiError('دسته‌بندی انتخاب‌شده وجود ندارد.');
        $costType = ($in['cost_type'] ?? '') === 'individual' ? 'individual' : 'cumulative';
        $packages = sanitize_packages($in['packages'] ?? []);
        $unit = $costType === 'individual' ? GUEST_UNIT : (string)($in['unit'] ?? FIXED_UNIT);
        if ($costType !== 'individual' && !in_array($unit, SERVICE_UNITS, true)) throw new ApiError('واحد سرویس معتبر نیست.');
        $tags = array_values(array_intersect(array_keys(SERVICE_TAGS), in_str_list($in, 'tags')));
        $vals = [$name, $catId, $costType, jenc($packages), $unit, jenc($tags), in_str($in, 'description', 500, false, 'شرح سرویس'), in_bool($in, 'is_default') ? 1 : 0];
        if ($id) q('UPDATE services SET name = ?, category_id = ?, cost_type = ?, packages = ?, unit = ?, tags = ?, description = ?, is_default = ? WHERE id = ?', [...$vals, $id]);
        else { q('INSERT INTO services (name, category_id, cost_type, packages, unit, tags, description, is_default, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [...$vals, next_sort($table)]); $id = (int)db()->lastInsertId(); }
    }

    return ['success' => true, 'id' => $id];
}

/** پاکسازی ساختار پکیج‌ها: {name, price, tasks:[{title, role, timing, dep}]} */
function sanitize_packages($raw, bool $strict = true): array
{
    if (!is_array($raw)) return [];
    $out = [];
    foreach ($raw as $p) {
        // در حالت غیرسخت‌گیرانه اندیس‌ها حفظ می‌شوند تا با اندیس انتخاب‌شده در فرانت یکی باشند
        if (!is_array($p)) { if (!$strict) $out[] = ['name' => 'بدون نام', 'price' => null, 'desc' => '', 'tasks' => []]; continue; }
        $pname = in_str($p, 'name', 150, $strict, 'نام پکیج');
        if ($pname === '') $pname = 'بدون نام';
        try { $price = in_money($p, 'price', 'قیمت پکیج'); } catch (ApiError $e) { if ($strict) throw $e; $price = null; }
        $tasks = [];
        $titles = [];
        foreach ((is_array($p['tasks'] ?? null) ? $p['tasks'] : []) as $t) {
            if (!is_array($t)) continue;
            $title = in_str($t, 'title', 255, false, 'عنوان تسک');
            if ($title === '') continue;
            $role = in_str($t, 'role', 200, false, 'نقش');
            $dep = in_str($t, 'dep', 255);
            if (strpos($role, '|dep:') !== false) { // فرمت قدیمی
                [$role, $legacyDep] = array_pad(explode('|dep:', $role, 2), 2, '');
                if ($dep === '') $dep = trim($legacyDep);
            }
            $role = mb_substr(trim($role), 0, 100) ?: 'عمومی';
            if ($strict && in_array($title, $titles, true)) throw new ApiError("عنوان تسک «{$title}» در پکیج «{$pname}» تکراری است.");
            // پیش‌نیاز باید یکی از تسک‌های قبلی همین پکیج باشد
            if ($dep !== '' && !in_array($dep, $titles, true)) $dep = '';
            $timing = (string)($t['timing'] ?? '');
            // موعد اختیاری: دقیقه نسبت به شروع رویداد (منفی = قبل از شروع)
            $due = (isset($t['due']) && $t['due'] !== '' && $t['due'] !== null && is_numeric(to_en_digits((string)$t['due']))) ? max(-525600, min(525600, (int)to_en_digits((string)$t['due']))) : null;
            $tasks[] = ['title' => $title, 'role' => $role, 'timing' => in_array($timing, TIMINGS, true) ? $timing : TIMINGS[0], 'dep' => $dep, 'due' => $due, 'from_end' => $due !== null && in_bool($t, 'from_end')];
            $titles[] = $title;
        }
        $out[] = ['name' => $pname, 'price' => $price, 'desc' => mb_substr(in_str($p, 'desc', 1000), 0, 300), 'tasks' => $tasks];
    }
    return $out;
}

function h_delete_master_item(array $in): array
{
    $type = master_type($in);
    $id = in_id($in, 'id');
    $pdo = db();
    $pdo->beginTransaction();

    if ($type === 'category') {
        q('UPDATE services SET category_id = NULL WHERE category_id = ?', [$id]);
        q('DELETE FROM categories WHERE id = ?', [$id]);
    } elseif ($type === 'service') {
        // اقلام فاکتور رویدادها کپی مستقل دارند؛ حذف سرویس روی آن‌ها اثری ندارد
        q('DELETE FROM services WHERE id = ?', [$id]);
    } elseif ($type === 'venue') {
        $n = (int)q_val('SELECT COUNT(*) FROM events WHERE venue_id = ?', [$id]);
        if ($n > 0) throw new ApiError("این مکان در {$n} رویداد استفاده شده و قابل حذف نیست.");
        q('DELETE FROM venues WHERE id = ?', [$id]);
    } elseif ($type === 'org') {
        $n = (int)q_val('SELECT COUNT(*) FROM events WHERE org_id = ?', [$id]);
        if ($n > 0) throw new ApiError("این سازمان در {$n} رویداد ثبت شده و قابل حذف نیست.");
        $logo = q_val('SELECT logo FROM organizations WHERE id = ?', [$id]);
        q('DELETE FROM organizations WHERE id = ?', [$id]);
        delete_after_success($logo);
    } elseif ($type === 'staff') {
        $me = current_user();
        if ($id === (int)$me['id']) throw new ApiError('حساب خودتان را نمی‌توانید حذف کنید.');
        delete_user($id, editable_role_sql($me));
    }

    $pdo->commit();
    return ['success' => true];
}

/** حذف کاربر (داخل تراکنش فراخواننده)؛ $roleSql تعیین می‌کند کدام نقش‌ها قابل حذف‌اند */
function delete_user(int $id, string $roleSql): void
{
    $u = q_one("SELECT id, avatar FROM users WHERE id = ? AND $roleSql", [$id]);
    if (!$u) throw new ApiError('کاربر یافت نشد.', 404);
    $open = (int)q_val('SELECT COUNT(*) FROM event_tasks t JOIN events e ON e.id = t.event_id WHERE t.assignee_id = ? AND e.status NOT IN ' . CLOSED_STATUS_SQL, [$id]);
    if ($open > 0) throw new ApiError("این همکار متصدی {$open} وظیفه در رویدادهای جاری است. ابتدا وظایف را به فرد دیگری منتقل کنید (یا کاربر را خاموش کنید).");
    $due = q_one('SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS total FROM event_staff_fees WHERE user_id = ? AND amount > 0 AND paid_at IS NULL', [$id]);
    if ((int)$due['n'] > 0) throw new ApiError("این همکار در {$due['n']} رویداد دستمزد تسویه‌نشده دارد (جمع " . number_format((float)$due['total']) . ' تومان). ابتدا آن را تسویه یا حذف کنید (یا کاربر را خاموش کنید).');
    // دستمزدهای تسویه‌شده در هزینه رویداد می‌مانند؛ نام همکار کنارشان نگه داشته می‌شود
    q('UPDATE event_staff_fees SET staff_name = (SELECT full_name FROM users WHERE id = ?) WHERE user_id = ?', [$id, $id]);
    $dels = q_all("SELECT id FROM delegations WHERE status = 'pending' AND (from_user_id = ? OR to_user_id = ?)", [$id, $id]);
    foreach ($dels as $d) q("UPDATE notifications SET is_read = 1 WHERE type = 'delegation' AND ref_id = ?", [$d['id']]);
    q("UPDATE delegations SET status = 'cancelled' WHERE status = 'pending' AND (from_user_id = ? OR to_user_id = ?)", [$id, $id]);
    q('DELETE FROM notifications WHERE user_id = ?', [$id]);
    foreach (['staff_busy', 'push_subscriptions', 'event_members'] as $t) q("DELETE FROM `$t` WHERE user_id = ?", [$id]);
    q('UPDATE event_program SET owner_id = NULL WHERE owner_id = ?', [$id]);
    q('UPDATE events SET manager_id = NULL WHERE manager_id = ?', [$id]);
    q('DELETE FROM users WHERE id = ?', [$id]);
    delete_after_success($u['avatar']);
}

/** ترتیب کامل جدید (کشیدن و رها کردن): لیست شناسه‌ها باید دقیقاً همه آیتم‌های جدول باشد */
function h_set_order(array $in): array
{
    $type = master_type($in);
    $table = MASTER_TABLES[$type];
    $ids = is_array($in['ids'] ?? null) ? array_values(array_map('intval', $in['ids'])) : [];
    $where = $type === 'staff' ? ' WHERE ' . staff_role_sql() : '';
    $pdo = db();
    $pdo->beginTransaction();
    $current = array_map('intval', $pdo->query("SELECT id FROM `$table`$where FOR UPDATE")->fetchAll(PDO::FETCH_COLUMN));
    $a = $ids; $b = $current; sort($a); sort($b);
    if ($a !== $b) throw new ApiError('لیست تغییر کرده است. صفحه را بارگذاری مجدد کنید.', 409);
    $st = $pdo->prepare("UPDATE `$table` SET sort_order = ? WHERE id = ?");
    foreach ($ids as $i => $rid) $st->execute([$i + 1, $rid]);
    $pdo->commit();
    return ['success' => true];
}

function h_update_sort(array $in): array
{
    $type = master_type($in);
    $table = MASTER_TABLES[$type];
    $id = in_id($in, 'id');
    $dir = (string)($in['direction'] ?? '');
    if (!in_array($dir, ['top', 'up', 'down', 'bottom'], true)) throw new ApiError('جهت نامعتبر است.');

    $where = $type === 'staff' ? ' WHERE ' . staff_role_sql() : '';
    $pdo = db();
    $pdo->beginTransaction();
    $ids = array_map('intval', $pdo->query("SELECT id FROM `$table`$where ORDER BY sort_order ASC, id ASC FOR UPDATE")->fetchAll(PDO::FETCH_COLUMN));
    $pos = array_search($id, $ids, true);
    if ($pos === false) throw new ApiError('آیتم یافت نشد.', 404);
    array_splice($ids, $pos, 1);
    $newPos = ['top' => 0, 'bottom' => count($ids), 'up' => max(0, $pos - 1), 'down' => min(count($ids), $pos + 1)][$dir];
    array_splice($ids, $newPos, 0, [$id]);
    // بازشماره‌گذاری کامل (ترتیب‌های تکراری نسخه قبلی هم اصلاح می‌شوند)
    $st = $pdo->prepare("UPDATE `$table` SET sort_order = ? WHERE id = ?");
    foreach ($ids as $i => $rid) $st->execute([$i + 1, $rid]);
    $pdo->commit();
    return ['success' => true];
}

// ===============================================================
// رویدادها
// ===============================================================
function get_event_or_fail(int $eventId): array
{
    $ev = q_one('SELECT * FROM events WHERE id = ?', [$eventId]);
    if (!$ev) throw new ApiError('رویداد یافت نشد.', 404);
    return $ev;
}

function individual_qty(int $guests): int
{
    return $guests > 0 ? $guests : 1;
}

function line_total(?float $unit, int $qty): ?float
{
    if ($unit === null) return null;
    $total = round($unit * $qty, 2);
    if ($total > MAX_MONEY) throw new ApiError('حاصل‌ضرب فی و تعداد بیش از حد بزرگ است. تعداد یا فی را بررسی کنید.');
    return $total;
}

/** اعتبارسنجی مشترک فیلدهای مکان/تعداد/زمان */
function event_core_fields(array $in): array
{
    $venueId = in_int($in, 'venue_id', 1, null, 'مکان');
    if ($venueId !== null && !q_val('SELECT id FROM venues WHERE id = ?', [$venueId])) throw new ApiError('مکان انتخاب‌شده وجود ندارد.');
    $guests = in_int($in, 'guest_count', 0, 1000000, 'تعداد مهمانان') ?? 0;
    $start = in_datetime($in, 'start_date', 'تاریخ شروع');
    $end = in_datetime($in, 'end_date', 'تاریخ پایان');
    if ($start && $end && $end < $start) throw new ApiError('تاریخ پایان رویداد نمی‌تواند قبل از تاریخ شروع باشد.');
    return [$venueId, $guests, $start, $end];
}

/**
 * افزودن یک پکیج به رویداد: ردیف فاکتور + وظایف متصل به همان ردیف (داخل تراکنش فراخواننده)
 * @return array{0:string,1:int} شرح ردیف و تعداد وظایف
 */
function add_catalog_service(int $eventId, int $svcId, int $pkgIdx, int $qty, int $guests, ?string $start, ?string $end): array
{
    $svc = q_one('SELECT * FROM services WHERE id = ?', [$svcId]);
    if (!$svc) throw new ApiError('یکی از سرویس‌های انتخاب‌شده دیگر وجود ندارد. صفحه را بارگذاری مجدد کنید.');
    $pkgs = sanitize_packages(json_list($svc['packages']), false);
    if (!isset($pkgs[$pkgIdx])) throw new ApiError("پکیج انتخاب‌شده برای «{$svc['name']}» وجود ندارد. صفحه را بارگذاری مجدد کنید.");
    $pkg = $pkgs[$pkgIdx];
    $costType = $svc['cost_type'] === 'individual' ? 'individual' : 'cumulative';
    $unitName = $costType === 'individual' ? GUEST_UNIT : ($svc['unit'] ?: FIXED_UNIT);
    if ($costType === 'individual') $qty = individual_qty($guests);
    elseif ($unitName === FIXED_UNIT) $qty = 1;
    $name = mb_substr($svc['name'] . ' - ' . $pkg['name'], 0, 100);
    q('INSERT INTO event_services (event_id, service_name, frozen_price, cost_type, unit_price, qty, unit) VALUES (?, ?, ?, ?, ?, ?, ?)', [$eventId, $name, line_total($pkg['price'], $qty), $costType, $pkg['price'], $qty, $unitName]);
    $rowId = (int)db()->lastInsertId();

    $len = event_length_min($start, $end);
    $ins = db()->prepare('INSERT INTO event_tasks (event_id, event_service_id, title, role_tag, timing_tag, depends_on_id, due_offset_min, due_from_end, due_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    $idsByTitle = []; // پیش‌نیازها فقط داخل همین پکیج جستجو می‌شوند
    foreach ($pkg['tasks'] as $t) {
        $off = $t['due'] === null ? default_due_offset($t['timing'], $start, $end) : $t['due'] + ($t['from_end'] ? $len : 0);
        $ins->execute([$eventId, $rowId, $t['title'], $t['role'], $t['timing'], $idsByTitle[$t['dep']] ?? null, $off, $t['from_end'] ? 1 : 0, due_from_offset($start, $off)]);
        $idsByTitle[$t['title']] ??= (int)db()->lastInsertId();
    }
    return [$name, count($pkg['tasks'])];
}

/** افزودن سرویس با وظایفش به رویدادی که قبلاً ساخته شده */
function h_add_event_service(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    event_access($user, $eventId, 'finance');
    $ev = event_access($user, $eventId, 'tasks');
    $pdo = db();
    $pdo->beginTransaction();
    [$name, $n] = add_catalog_service($eventId, in_id($in, 'service_id', 'سرویس'), in_int($in, 'package_index', 0, null, 'پکیج') ?? 0, in_int($in, 'qty', 1, 1000000, 'تعداد') ?? 1, (int)$ev['guest_count'], $ev['start_date'], $ev['end_date']);
    log_action($eventId, "سرویس «{$name}» با {$n} وظیفه به رویداد اضافه شد.");
    $pdo->commit();
    return ['success' => true, 'tasks' => $n];
}

function h_create_event(array $in, array $user): array
{
    $title = in_str($in, 'title', 255, true, 'نام رویداد');
    $managerId = $user['role'] === 'manager' ? (int)$user['id'] : in_int($in, 'manager_id', 1, null, 'مدیر پروژه');
    if ($managerId !== null && !q_val("SELECT id FROM users WHERE id = ? AND role = 'manager'", [$managerId])) throw new ApiError('مدیر پروژه انتخاب‌شده معتبر نیست.');
    $orgId = in_int($in, 'org_id', 1, null, 'سازمان');
    if ($orgId !== null && !q_val('SELECT id FROM organizations WHERE id = ?', [$orgId])) throw new ApiError('سازمان انتخاب‌شده وجود ندارد.');
    [$venueId, $guests, $start, $end] = event_core_fields($in);

    $selected = is_array($in['selected_services'] ?? null) ? $in['selected_services'] : [];
    $pdo = db();
    $pdo->beginTransaction();
    q("INSERT INTO events (title, event_type, org_id, contact_name, venue_id, guest_count, start_date, end_date, status, manager_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?)", [
        $title, in_str($in, 'event_type', 100), $orgId, in_str($in, 'contact_name', 100), $venueId, $guests, $start, $end, $managerId,
    ]);
    $eventId = (int)$pdo->lastInsertId();
    log_action($eventId, 'پرونده رویداد ایجاد شد.');

    $seen = [];
    foreach ($selected as $sel) {
        if (!is_array($sel)) continue;
        $svcId = in_id($sel, 'service_id', 'سرویس');
        if (isset($seen[$svcId])) continue; // از هر سرویس فقط یک پکیج
        $seen[$svcId] = true;
        add_catalog_service($eventId, $svcId, in_int($sel, 'package_index', 0, null, 'پکیج') ?? 0, in_int($sel, 'qty', 1, 1000000, 'تعداد') ?? 1, $guests, $start, $end);
    }
    notify_new_manager($managerId, $eventId, $title);
    $pdo->commit();
    return ['success' => true, 'id' => $eventId];
}

function h_update_event_details(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    $ev = event_access($user, $eventId, 'tasks');
    [$venueId, $guests, $start, $end] = event_core_fields($in);
    $managerId = $ev['manager_id'] !== null ? (int)$ev['manager_id'] : null;
    if ($user['is_admin'] && array_key_exists('manager_id', $in)) {
        $managerId = in_int($in, 'manager_id', 1, null, 'مدیر پروژه');
        // فقط مدیر جدید بررسی می‌شود؛ مدیر قبلی ممکن است بعداً نقشش عوض شده باشد و نباید جلوی ذخیره را بگیرد
        if ($managerId !== null && $managerId !== (int)$ev['manager_id'] && !q_val("SELECT id FROM users WHERE id = ? AND role = 'manager'", [$managerId])) throw new ApiError('مدیر پروژه انتخاب‌شده معتبر نیست.');
    }
    $title = array_key_exists('title', $in) ? in_str($in, 'title', 255, true, 'عنوان رویداد') : $ev['title'];
    $orgId = $ev['org_id'] !== null ? (int)$ev['org_id'] : null;
    if (array_key_exists('org_id', $in)) {
        $orgId = in_int($in, 'org_id', 1, null, 'سازمان');
        if ($orgId !== null && !q_val('SELECT id FROM organizations WHERE id = ?', [$orgId])) throw new ApiError('سازمان انتخاب‌شده وجود ندارد.');
    }
    $contact = array_key_exists('contact_name', $in) ? in_str($in, 'contact_name', 100, false, 'نماینده کارفرما') : (string)$ev['contact_name'];
    $type = array_key_exists('event_type', $in) ? in_str($in, 'event_type', 100, false, 'نوع رویداد') : (string)$ev['event_type'];
    $pdo = db();
    $pdo->beginTransaction();
    q('UPDATE events SET title = ?, event_type = ?, org_id = ?, contact_name = ?, venue_id = ?, guest_count = ?, start_date = ?, end_date = ?, manager_id = ? WHERE id = ?', [$title, $type, $orgId, $contact, $venueId, $guests, $start, $end, $managerId, $eventId]);
    if ($ev['start_date'] !== $start || $ev['end_date'] !== $end) recompute_due_dates($eventId, $ev['start_date'], $ev['end_date']);
    if ((int)$ev['manager_id'] !== (int)$managerId) notify_new_manager($managerId, $eventId, $title);
    $oldTotal = event_finance($eventId, $ev)['total'];
    // ردیف‌های نفری فقط با تغییر تعداد مهمانان به‌روز می‌شوند و ردیفی که تعدادش دستی عوض شده دست نمی‌خورد
    $oldQty = individual_qty((int)$ev['guest_count']);
    $qty = individual_qty($guests);
    $kept = 0;
    if ($qty !== $oldQty) {
        $kept = (int)q_val("SELECT COUNT(*) FROM event_services WHERE event_id = ? AND cost_type = 'individual' AND qty NOT IN (?, ?)", [$eventId, $oldQty, $qty]);
        line_total((float)q_val("SELECT COALESCE(MAX(unit_price), 0) FROM event_services WHERE event_id = ? AND cost_type = 'individual' AND qty = ?", [$eventId, $oldQty]), $qty);
        q("UPDATE event_services SET qty = ?, frozen_price = CASE WHEN unit_price IS NULL THEN NULL ELSE unit_price * ? END WHERE event_id = ? AND cost_type = 'individual' AND qty = ?", [$qty, $qty, $eventId, $oldQty]);
    }

    $changes = [];
    if ((int)$ev['guest_count'] !== $guests) $changes[] = "تعداد مهمانان از {$ev['guest_count']} به {$guests}";
    if ((int)$ev['venue_id'] !== (int)$venueId) $changes[] = 'مکان برگزاری';
    if ($ev['start_date'] !== $start || $ev['end_date'] !== $end) $changes[] = 'زمان‌بندی';
    if ($ev['title'] !== $title) $changes[] = 'عنوان';
    if ((int)$ev['org_id'] !== (int)$orgId) $changes[] = 'مشتری / سازمان';
    if ((string)$ev['contact_name'] !== $contact) $changes[] = 'نماینده کارفرما';
    if ((string)$ev['event_type'] !== $type) $changes[] = 'نوع رویداد';
    if ((int)$ev['manager_id'] !== (int)$managerId) $changes[] = 'مدیر پروژه';
    $newTotal = event_finance($eventId, $ev)['total'];
    if (abs($newTotal - $oldTotal) >= 0.01) $changes[] = 'مبلغ نهایی فاکتور ' . money_change($oldTotal, $newTotal);
    // تیم و کارفرما باید از زمان یا مکان تازه خبردار شوند
    $moved = $ev['start_date'] !== $start || $ev['end_date'] !== $end;
    if (($moved || (int)$ev['venue_id'] !== (int)$venueId) && empty($ev['is_template']) && !in_array($ev['status'], ['cancelled', 'completed'], true)) {
        $news = [];
        if ($moved) $news[] = $start ? 'زمان تازه: ' . jalali_datetime($start) . ($end ? ' تا ' . (substr($end, 0, 10) === substr($start, 0, 10) ? to_fa_digits(substr($end, 11, 5)) : jalali_datetime($end)) : '') : 'زمان هنوز مشخص نیست';
        if ((int)$ev['venue_id'] !== (int)$venueId) $news[] = 'مکان تازه: ' . ($venueId ? (string)q_val('SELECT name FROM venues WHERE id = ?', [$venueId]) : 'هنوز مشخص نیست');
        $msg = "رویداد «{$title}» تغییر کرد. " . implode('، ', $news) . '.';
        notify_people(event_people($eventId), $msg, 'issue', $eventId, 'change');
        sms_to_client($ev, $msg);
    }
    log_action($eventId, $changes ? 'اطلاعات پایه رویداد ویرایش شد: ' . implode('، ', $changes) . '.' : 'اطلاعات پایه رویداد بدون تغییر ذخیره شد.');
    $pdo->commit();
    return ['success' => true, 'kept_rows' => $kept];
}

function h_get_events(array $in, array $user): array
{
    [$where, $params] = event_scope_sql($user);
    $tpl = !empty($in['templates']) ? 1 : 0;
    // قالب‌ها برای همه برنامه‌ریزان قابل استفاده‌اند
    if ($tpl) { $where = '1=1'; $params = []; }
    // پیش‌فرض: فقط رویدادهای فعال؛ archived=1 فقط بایگانی‌شده‌ها
    elseif (!empty($in['archived'])) $where .= ' AND e.archived_at IS NOT NULL';
    else $where .= ' AND e.archived_at IS NULL';
    $rows = q_all("SELECT e.*, o.name AS org_name, o.logo AS org_logo, v.name AS venue_name, m.full_name AS manager_name,
            (SELECT COUNT(*) FROM event_tasks t WHERE t.event_id = e.id) AS task_count,
            (SELECT COUNT(*) FROM event_tasks t WHERE t.event_id = e.id AND t.is_done = 1) AS done_count,
            (SELECT COUNT(*) FROM event_tasks t WHERE t.event_id = e.id AND t.is_done = 0 AND t.due_at IS NOT NULL AND t.due_at < NOW() AND e.status <> 'cancelled') AS overdue_count
        FROM events e LEFT JOIN organizations o ON e.org_id = o.id LEFT JOIN venues v ON e.venue_id = v.id LEFT JOIN users m ON m.id = e.manager_id
        WHERE e.is_template = ? AND $where ORDER BY " . (!empty($in['archived']) ? 'e.archived_at DESC, e.id DESC' : 'e.id DESC'), [$tpl, ...$params]);
    $fin = $user['perms']['finance'] ? events_finance($rows) : [];
    // ردیف‌های فاکتور فقط برای رویدادهای تاییدشده لازم است (مقایسه با نسخه تاییدشده)
    $svc = [];
    foreach (array_chunk(array_column(array_filter($rows, fn($r) => !empty($r['client_approved_at'])), 'id'), 1000) as $ids) {
        foreach (q_all('SELECT event_id, service_name, qty, unit_price, frozen_price FROM event_services WHERE event_id IN (' . implode(',', array_map('intval', $ids)) . ') ORDER BY id') as $s) $svc[(int)$s['event_id']][] = $s;
    }
    foreach ($rows as &$r) {
        $r['approval_outdated'] = approval_outdated((int)$r['id'], $r, $svc[(int)$r['id']] ?? []);
        unset($r['portal_token'], $r['client_approved_hash']);
        if ($user['perms']['finance']) $r['fin'] = $fin[(int)$r['id']];
    }
    unset($r);
    return $rows;
}

function h_get_event_detail(array $in, array $user): array
{
    $eventId = in_id($in, 'id', 'رویداد');
    event_access($user, $eventId, 'read');
    $event = q_one('SELECT e.*, o.name AS org_name, o.logo AS org_logo, v.name AS venue_name, v.address AS venue_address, v.gps_link AS venue_gps, m.full_name AS manager_name FROM events e LEFT JOIN organizations o ON e.org_id = o.id LEFT JOIN venues v ON e.venue_id = v.id LEFT JOIN users m ON m.id = e.manager_id WHERE e.id = ?', [$eventId]);
    $canTasks = can_event($user, $event, 'tasks');
    $canFin = can_event($user, $event, 'finance');
    if (!$canFin) unset($event['portal_token']); // همان دسترسی لازم برای ساخت و باطل کردن لینک
    $event['approval_outdated'] = approval_outdated($eventId, $event);
    unset($event['client_approved_hash']);
    $out = [
        'event' => $event,
        'access' => ['tasks' => $canTasks, 'finance' => $canFin, 'admin' => $user['is_admin']],
        'tasks' => q_all('SELECT t.*, IF(t.accept_by = t.assignee_id, t.accept_state, NULL) AS accept_state, u.avatar AS assignee_avatar, u.full_name AS assignee_name, p.title AS dep_title, p.is_done AS dep_done,
                (SELECT COUNT(*) FROM attachments a WHERE a.task_id = t.id) AS attach_count,
                (SELECT COUNT(*) FROM notes n WHERE n.task_id = t.id) AS note_count
            FROM event_tasks t LEFT JOIN users u ON t.assignee_id = u.id LEFT JOIN event_tasks p ON p.id = t.depends_on_id WHERE t.event_id = ? ORDER BY t.id ASC', [$eventId]),
        'services' => q_all('SELECT * FROM event_services WHERE event_id = ? ORDER BY id ASC', [$eventId]),
        'logs' => q_all('SELECT * FROM event_logs WHERE event_id = ? ORDER BY id DESC', [$eventId]),
        'delegations' => q_all("SELECT d.*, uf.full_name AS from_name, ut.full_name AS to_name, t.title AS task_title FROM delegations d JOIN users uf ON d.from_user_id = uf.id JOIN users ut ON d.to_user_id = ut.id JOIN event_tasks t ON d.task_id = t.id WHERE d.event_id = ? AND d.status = 'pending' ORDER BY d.id ASC", [$eventId]),
        'payments' => q_all('SELECT * FROM payments WHERE event_id = ? ORDER BY paid_at ASC, id ASC', [$eventId]),
        'fees' => $canFin ? q_all('SELECT f.*, ' . FEE_NAME_SQL . ' AS full_name, u.id IS NULL AS staff_deleted' . ($user['perms']['payouts'] ? ', u.iban' : '') . ' FROM event_staff_fees f LEFT JOIN users u ON u.id = f.user_id WHERE f.event_id = ? ORDER BY full_name', [$eventId]) : [],
        'ratings' => q_all('SELECT * FROM ratings WHERE event_id = ?', [$eventId]),
        'conflicts' => event_conflicts($eventId),
        'fin' => event_finance($eventId, $event),
        'guest_stats' => q_one('SELECT COUNT(*) AS total, SUM(checked_in_at IS NOT NULL) AS checked_in FROM guests WHERE event_id = ?', [$eventId]),
        'program' => program_rows([$event])[$eventId] ?? [],
        'equipment' => q_all('SELECT * FROM event_equipment WHERE event_id = ? ORDER BY id', [$eventId]),
        'members' => member_rows($event),
        'expenses' => $canFin ? q_all('SELECT * FROM event_expenses WHERE event_id = ? ORDER BY id', [$eventId]) : [],
        'unread_messages' => (int)q_val('SELECT COUNT(*) FROM portal_messages WHERE event_id = ? AND from_client = 1 AND seen_at IS NULL', [$eventId]),
    ];
    $out['plan'] = $canFin ? plan_rows($eventId, (float)$out['fin']['paid']) : [];
    return $out;
}

function h_update_event_status(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    $ev = event_access($user, $eventId, 'tasks');
    $status = (string)($in['status'] ?? '');
    if (!isset(EVENT_STATUSES[$status])) throw new ApiError('وضعیت نامعتبر است.');
    if ($ev['status'] === $status) return ['success' => true];
    $pdo = db();
    $pdo->beginTransaction();
    q('UPDATE events SET status = ? WHERE id = ?', [$status, $eventId]);
    // با لغو رویداد، کارهایش از داشبورد همکاران برداشته می‌شود؛ پس متصدی‌ها باید خبردار شوند
    if ($status === 'cancelled' || $ev['status'] === 'cancelled') {
        $msg = $status === 'cancelled' ? "رویداد «{$ev['title']}» لغو شد و کارهای آن دیگر لازم نیست." : "رویداد «{$ev['title']}» دوباره فعال شد و کارهای آن در داشبورد شماست.";
        notify_people(event_people($eventId), $msg, $status === 'cancelled' ? 'error' : 'info', $eventId, 'change');
    }
    log_action($eventId, 'وضعیت رویداد از «' . (EVENT_STATUSES[$ev['status']] ?? $ev['status']) . '» به «' . EVENT_STATUSES[$status] . '» تغییر یافت.');
    $pdo->commit();
    return ['success' => true];
}

// ===============================================================
// وظایف
// ===============================================================
/** وظایف کاربر جاری (فقط وظایف خودش؛ وضعیت پیش‌نیاز از سمت سرور محاسبه می‌شود) */
function h_get_my_tasks(array $in, array $user): array
{
    $me = (int)$user['id'];
    $tasks = q_all('SELECT t.id, t.event_id, t.title, t.role_tag, t.timing_tag, t.is_done, t.has_issue, t.issue_note, t.depends_on_id, t.due_at, IF(t.accept_by = t.assignee_id, t.accept_state, NULL) AS accept_state, es.service_name, p.title AS dep_title, p.is_done AS dep_done,
            (SELECT COUNT(*) FROM attachments a WHERE a.task_id = t.id) AS attach_count, (SELECT COUNT(*) FROM notes n WHERE n.task_id = t.id) AS note_count,
            (SELECT COUNT(*) FROM delegations d WHERE d.task_id = t.id AND d.status = \'pending\') AS pending_delegation
        FROM event_tasks t
        JOIN events e ON e.id = t.event_id
        LEFT JOIN event_tasks p ON p.id = t.depends_on_id
        LEFT JOIN event_services es ON es.id = t.event_service_id
        WHERE t.assignee_id = ? AND e.is_template = 0 AND e.archived_at IS NULL AND e.status <> \'cancelled\'
        ORDER BY t.id ASC', [$me]);
    // کسی که وظیفه ندارد ولی مسئول بخشی از برنامه است یا ساعت حضور دارد هم رویداد را می‌بیند
    $events = q_all('SELECT e.id, e.title, e.start_date, e.end_date, e.status, v.name AS venue_name, v.address AS venue_address, v.gps_link AS venue_gps, o.logo AS org_logo, m.full_name AS manager_name, m.phone AS manager_phone, f.amount AS my_fee, f.paid_at AS my_fee_paid_at
        FROM events e LEFT JOIN venues v ON v.id = e.venue_id LEFT JOIN organizations o ON o.id = e.org_id LEFT JOIN users m ON m.id = e.manager_id
        LEFT JOIN event_staff_fees f ON f.event_id = e.id AND f.user_id = ? AND f.amount > 0
        WHERE e.is_template = 0 AND e.archived_at IS NULL AND e.status <> \'cancelled\' AND e.id IN (SELECT event_id FROM event_tasks WHERE assignee_id = ?
            UNION SELECT event_id FROM event_members WHERE user_id = ? UNION SELECT event_id FROM event_program WHERE owner_id = ?)
        ORDER BY e.id DESC', [$me, $me, $me, $me]);
    $groups = [];
    $extra = my_event_extras($events, $me);
    foreach ($events as $ev) {
        $id = (int)$ev['id'];
        $groups[$id] = ['event' => ['id' => $id] + $ev, 'tasks' => []] + $extra[$id];
    }
    foreach ($tasks as $t) if (isset($groups[(int)$t['event_id']])) $groups[(int)$t['event_id']]['tasks'][] = $t;
    return array_values($groups);
}

function task_with_event(int $taskId): array
{
    $t = q_one('SELECT t.*, p.is_done AS dep_done, p.title AS dep_title FROM event_tasks t LEFT JOIN event_tasks p ON p.id = t.depends_on_id WHERE t.id = ?', [$taskId]);
    if (!$t) throw new ApiError('وظیفه یافت نشد.', 404);
    return $t;
}

function staff_user_or_fail(int $id): array
{
    $u = q_one('SELECT id, full_name, is_shadow FROM users WHERE id = ? AND ' . assignable_sql(), [$id]);
    if (!$u) throw new ApiError('همکار انتخاب‌شده یافت نشد.');
    return $u;
}

function h_update_task(array $in, array $user): array
{
    $task = task_with_event(in_id($in, 'task_id', 'وظیفه'));
    $eventId = (int)$task['event_id'];
    $isOwner = (int)$task['assignee_id'] === $user['id'];
    $ev = q_one('SELECT * FROM events WHERE id = ?', [$eventId]);
    $canManage = $ev && can_event($user, $ev, 'tasks');
    if (!$canManage && !$isOwner) throw new ApiError('این وظیفه به شما تعلق ندارد.', 403);
    $title = $task['title'];

    if (array_key_exists('assignee_id', $in)) {
        if (!$canManage) throw new ApiError('فقط مدیر می‌تواند متصدی وظیفه را تغییر دهد.', 403);
        $aid = in_int($in, 'assignee_id', 1, null, 'متصدی');
        $name = $aid ? staff_user_or_fail($aid)['full_name'] : null;
        q('UPDATE event_tasks SET assignee_id = ? WHERE id = ?', [$aid, $task['id']]);
        log_action($eventId, $name ? "متصدی وظیفه «{$title}» به «{$name}» تغییر کرد." : "متصدی وظیفه «{$title}» حذف شد.");
        if ($aid && (int)$aid !== (int)$task['assignee_id']) notify_assignment((int)$aid, $eventId, [$title]);
    } elseif (array_key_exists('is_done', $in)) {
        $done = in_bool($in, 'is_done');
        if ($done && $task['depends_on_id'] && (int)$task['dep_done'] !== 1) {
            throw new ApiError("این تسک قفل است و باید منتظر انجام پیش‌نیاز آن («{$task['dep_title']}») باشید!");
        }
        // صف آفلاین گوشی ممکن است همان تیک را دوباره بفرستد؛ بدون تغییر، نه گزارشی ثبت می‌شود نه خبری می‌رود
        if (q('UPDATE event_tasks SET is_done = ? WHERE id = ? AND is_done <> ?', [$done ? 1 : 0, $task['id'], $done ? 1 : 0])->rowCount() === 0) return ['success' => true];
        log_action($eventId, $done ? "وظیفه «{$title}» انجام شد." : "وظیفه «{$title}» از حالت انجام‌شده خارج شد.");
        if ($done && empty($ev['is_template']) && $ev['status'] !== 'cancelled') notify_unlocked((int)$task['id'], $eventId, $title);
    } elseif (array_key_exists('has_issue', $in)) {
        $has = in_bool($in, 'has_issue');
        $note = $has ? in_str($in, 'issue_note', 1000, true, 'شرح مانع') : null;
        q('UPDATE event_tasks SET has_issue = ?, issue_note = ? WHERE id = ?', [$has ? 1 : 0, $note, $task['id']]);
        log_action($eventId, $has ? "برای وظیفه «{$title}» مانع اعلام شد: {$note}" : "مانع وظیفه «{$title}» برطرف شد.");
        if ($has) {
            notify_event_managers($eventId, "گزارش مانع در رویداد «{$ev['title']}» / وظیفه «{$title}» توسط {$user['full_name']}: {$note}", 'issue', $eventId, 'issue');
        }
    } else {
        throw new ApiError('تغییری ارسال نشده است.');
    }
    return ['success' => true];
}

function h_assign_role(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    event_access($user, $eventId, 'tasks');
    $role = in_str($in, 'role', 100, true, 'نقش');
    $aid = in_int($in, 'assignee_id', 1, null, 'متصدی');
    $name = $aid ? staff_user_or_fail($aid)['full_name'] : null;
    // کارهای انجام‌شده به نام همان کسی می‌مانند که انجامشان داده است
    $open = (int)q_val('SELECT COUNT(*) FROM event_tasks WHERE event_id = ? AND role_tag = ? AND is_done = 0', [$eventId, $role]);
    if (!$open) throw new ApiError("همه وظایف نقش «{$role}» انجام شده‌اند و متصدی آن‌ها عوض نمی‌شود.");
    $titles = $aid ? array_column(q_all('SELECT title FROM event_tasks WHERE event_id = ? AND role_tag = ? AND is_done = 0 AND (assignee_id IS NULL OR assignee_id <> ?)', [$eventId, $role, $aid]), 'title') : [];
    $n = q('UPDATE event_tasks SET assignee_id = ? WHERE event_id = ? AND role_tag = ? AND is_done = 0', [$aid, $eventId, $role])->rowCount();
    if ($aid) notify_assignment((int)$aid, $eventId, $titles);
    log_action($eventId, $name ? "وظایف انجام‌نشده نقش «{$role}» به «{$name}» محول شد ({$n} وظیفه)." : "متصدی وظایف انجام‌نشده نقش «{$role}» حذف شد.");
    return ['success' => true, 'moved' => $n];
}

function h_quick_replace(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    event_access($user, $eventId, 'tasks');
    $old = staff_user_or_fail(in_id($in, 'old_user_id', 'همکار غایب'));
    $new = staff_user_or_fail(in_id($in, 'new_user_id', 'همکار جایگزین'));
    if ((int)$old['id'] === (int)$new['id']) throw new ApiError('همکار غایب و جایگزین نمی‌توانند یکسان باشند.');
    // فقط وظایف انجام‌نشده منتقل می‌شوند تا سابقه انجام کارها حفظ شود
    $titles = array_column(q_all('SELECT title FROM event_tasks WHERE event_id = ? AND assignee_id = ? AND is_done = 0', [$eventId, $old['id']]), 'title');
    $n = q('UPDATE event_tasks SET assignee_id = ? WHERE event_id = ? AND assignee_id = ? AND is_done = 0', [$new['id'], $eventId, $old['id']])->rowCount();
    notify_assignment((int)$new['id'], $eventId, $titles);
    log_action($eventId, "جایگزینی سریع نیرو: {$n} وظیفه از «{$old['full_name']}» به «{$new['full_name']}» منتقل شد.");
    return ['success' => true, 'moved' => $n];
}

function h_add_quick_task(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    $ev = event_access($user, $eventId, 'tasks');
    $title = in_str($in, 'title', 255, true, 'عنوان وظیفه');
    $timing = (string)($in['timing'] ?? '');
    $timing = in_array($timing, TIMINGS, true) ? $timing : null;
    $due = in_datetime($in, 'due_at', 'موعد');
    $off = $due ? ($ev['start_date'] ? (int)round((strtotime($due) - strtotime($ev['start_date'])) / 60) : null) : ($timing ? default_due_offset($timing, $ev['start_date'], $ev['end_date']) : null);
    if (!$due) $due = due_from_offset($ev['start_date'], $off);
    q("INSERT INTO event_tasks (event_id, title, timing_tag, role_tag, due_at, due_offset_min) VALUES (?, ?, ?, 'بدون پکیج', ?, ?)", [$eventId, $title, $timing, $due, $off]);
    log_action($eventId, "وظیفه آزاد «{$title}» افزوده شد.");
    return ['success' => true];
}

/** ویرایش عنوان، نقش و فاز یک وظیفه */
function h_update_task_info(array $in, array $user): array
{
    $task = task_with_event(in_id($in, 'task_id', 'وظیفه'));
    $ev = event_access($user, (int)$task['event_id'], 'tasks');
    $title = in_str($in, 'title', 255, true, 'عنوان وظیفه');
    $role = in_str($in, 'role_tag', 100, false, 'نقش');
    $timing = (string)($in['timing_tag'] ?? '');
    $timing = in_array($timing, TIMINGS, true) ? $timing : null;
    // موعد: اگر ارسال شده باشد ذخیره می‌شود و نسبت به شروع رویداد هم ثبت می‌شود تا با جابجایی تاریخ رویداد جابجا شود
    $due = $task['due_at']; $off = $task['due_offset_min']; $fromEnd = (int)$task['due_from_end'];
    if (array_key_exists('due_at', $in) && in_datetime($in, 'due_at', 'موعد') !== $due) {
        $due = in_datetime($in, 'due_at', 'موعد');
        $fromEnd = 0;
        $off = ($due && $ev['start_date']) ? (int)round((strtotime($due) - strtotime($ev['start_date'])) / 60) : null;
    } elseif (!array_key_exists('due_at', $in) && !$fromEnd && $timing !== $task['timing_tag'] && $timing && $off !== null && $task['timing_tag'] && (int)$off === default_due_offset($task['timing_tag'], $ev['start_date'], $ev['end_date'])) {
        // بدون تعیین موعد (مثلاً در قالب‌ها) موعد پیش‌فرض همراه فاز عوض می‌شود
        $off = default_due_offset($timing, $ev['start_date'], $ev['end_date']);
        $due = due_from_offset($ev['start_date'], $off);
    }
    q('UPDATE event_tasks SET title = ?, role_tag = ?, timing_tag = ?, due_at = ?, due_offset_min = ?, due_from_end = ? WHERE id = ?', [$title, $role !== '' ? $role : null, $timing, $due, $off, $fromEnd, $task['id']]);
    $changes = [];
    if ($task['title'] !== $title) $changes[] = "عنوان به «{$title}»";
    if ((string)$task['role_tag'] !== $role) $changes[] = 'نقش';
    if ((string)$task['timing_tag'] !== (string)$timing) $changes[] = 'فاز';
    if ((string)$task['due_at'] !== (string)$due) $changes[] = 'موعد';
    if ($changes) log_action((int)$task['event_id'], "وظیفه «{$task['title']}» ویرایش شد: " . implode('، ', $changes) . '.');
    return ['success' => true];
}

/** حذف وظیفه: وظایف وابسته آزاد و درخواست‌های واگذاری آن لغو می‌شوند */
/** حذف یک وظیفه و آزاد کردن وابستگی‌هایش (داخل تراکنش فراخواننده) */
function delete_task_row(int $taskId): void
{
    q('UPDATE event_tasks SET depends_on_id = NULL WHERE depends_on_id = ?', [$taskId]);
    foreach (q_all("SELECT id FROM delegations WHERE task_id = ? AND status = 'pending'", [$taskId]) as $d) {
        q("UPDATE notifications SET is_read = 1 WHERE type = 'delegation' AND ref_id = ?", [$d['id']]);
    }
    q("UPDATE delegations SET status = 'cancelled' WHERE task_id = ? AND status = 'pending'", [$taskId]);
    q('DELETE FROM event_tasks WHERE id = ?', [$taskId]);
}

function h_delete_task(array $in, array $user): array
{
    $task = task_with_event(in_id($in, 'task_id', 'وظیفه'));
    event_access($user, (int)$task['event_id'], 'tasks');
    $pdo = db();
    $pdo->beginTransaction();
    if ((int)$task['is_done'] !== 1) notify_unlocked((int)$task['id'], (int)$task['event_id'], $task['title'] . ' (حذف‌شده)');
    delete_task_row((int)$task['id']);
    log_action((int)$task['event_id'], "وظیفه «{$task['title']}» حذف شد.");
    $pdo->commit();
    return ['success' => true];
}

// ===============================================================
// مالی
// ===============================================================
/** «از ۱٬۰۰۰ به ۲٬۰۰۰ تومان» برای گزارش تغییرات؛ null یعنی بدون قیمت */
function money_change(?float $old, ?float $new): string
{
    $f = fn(?float $v) => $v === null ? 'بدون قیمت' : number_format($v);
    return 'از ' . $f($old) . ' به ' . $f($new) . ' تومان';
}

function h_update_finance_item(array $in, array $user): array
{
    $row = q_one('SELECT * FROM event_services WHERE id = ?', [in_id($in, 'service_id', 'ردیف فاکتور')]);
    if (!$row) throw new ApiError('ردیف فاکتور یافت نشد.', 404);
    event_access($user, (int)$row['event_id'], 'finance');
    $qty = in_int($in, 'qty', 0, 1000000, 'تعداد') ?? 0;
    $unit = in_money($in, 'unit_price', 'فی');
    $name = array_key_exists('service_name', $in) ? in_str($in, 'service_name', 100, true, 'شرح خدمات') : $row['service_name'];
    $total = line_total($unit, $qty);
    q('UPDATE event_services SET service_name = ?, qty = ?, unit_price = ?, frozen_price = ? WHERE id = ?', [$name, $qty, $unit, $total, $row['id']]);
    $num = fn($v) => $v === null ? null : (float)$v;
    $same = fn($a, $b) => ($a === null) === ($b === null) && abs((float)$a - (float)$b) < 0.01;
    $changes = [];
    if ($name !== $row['service_name']) $changes[] = "شرح جدید «{$name}»";
    if ($qty !== (int)$row['qty']) $changes[] = "تعداد از {$row['qty']} به {$qty}";
    if (!$same($num($row['unit_price']), $unit)) $changes[] = 'فی ' . money_change($num($row['unit_price']), $unit);
    if (!$same($num($row['frozen_price']), $total)) $changes[] = 'مبلغ کل ' . money_change($num($row['frozen_price']), $total);
    if ($changes) log_action((int)$row['event_id'], "ردیف فاکتور «{$row['service_name']}» ویرایش شد: " . implode('، ', $changes) . '.');
    return ['success' => true];
}

function h_delete_finance_item(array $in, array $user): array
{
    $row = q_one('SELECT * FROM event_services WHERE id = ?', [in_id($in, 'service_id', 'ردیف فاکتور')]);
    if (!$row) throw new ApiError('ردیف فاکتور یافت نشد.', 404);
    event_access($user, (int)$row['event_id'], 'finance');
    $withTasks = in_bool($in, 'delete_tasks');
    if ($withTasks) event_access($user, (int)$row['event_id'], 'tasks');
    $pdo = db();
    $pdo->beginTransaction();
    $gone = 0;
    if ($withTasks) {
        // کار انجام‌شده یا دارای پیوست و یادداشت، سابقه است و می‌ماند
        foreach (q_all('SELECT id FROM event_tasks t WHERE event_service_id = ? AND is_done = 0 AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.task_id = t.id) AND NOT EXISTS (SELECT 1 FROM notes n WHERE n.task_id = t.id)', [$row['id']]) as $t) { delete_task_row((int)$t['id']); $gone++; }
    }
    q('UPDATE event_tasks SET event_service_id = NULL WHERE event_service_id = ?', [$row['id']]);
    q('DELETE FROM event_services WHERE id = ?', [$row['id']]);
    log_action((int)$row['event_id'], "ردیف فاکتور «{$row['service_name']}» " . ($row['frozen_price'] === null ? '(بدون قیمت)' : 'به مبلغ ' . number_format((float)$row['frozen_price']) . ' تومان') . ($gone ? " همراه {$gone} وظیفه انجام‌نشده" : '') . ' حذف شد.');
    $pdo->commit();
    return ['success' => true, 'tasks_deleted' => $gone];
}

function h_update_finance_totals(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    $ev = event_access($user, $eventId, 'finance');
    $discount = in_money($in, 'discount', 'تخفیف') ?? 0;
    $tax = in_int($in, 'tax_percent', 0, 100, 'درصد مالیات') ?? 0;
    $before = event_finance($eventId, $ev);
    $sub = $before['subtotal'];
    if ($discount > $sub && abs($discount - (float)$ev['discount']) >= 0.01) {
        throw new ApiError('تخفیف نمی‌تواند از جمع ردیف‌های فاکتور (' . number_format($sub) . ' تومان) بیشتر باشد.');
    }
    // بیعانه اکنون به‌صورت پرداخت جداگانه ثبت می‌شود
    q('UPDATE events SET discount = ?, tax_percent = ? WHERE id = ?', [$discount, $tax, $eventId]);
    $changes = [];
    if (abs($discount - (float)$ev['discount']) >= 0.01) $changes[] = 'تخفیف ' . money_change((float)$ev['discount'], $discount);
    if ($tax !== (int)$ev['tax_percent']) $changes[] = 'مالیات از ' . (int)$ev['tax_percent'] . "٪ به {$tax}٪";
    $after = event_finance($eventId, ['discount' => $discount, 'tax_percent' => $tax])['total'];
    if (abs($after - $before['total']) >= 0.01) $changes[] = 'مبلغ نهایی ' . money_change($before['total'], $after);
    if ($changes) log_action($eventId, 'فاکتور ویرایش شد: ' . implode('، ', $changes) . '.');
    return ['success' => true];
}

function h_add_adhoc_service(array $in, array $user): array
{
    $eventId = in_id($in, 'event_id', 'رویداد');
    event_access($user, $eventId, 'finance');
    $name = in_str($in, 'name', 100, true, 'نام سرویس');
    $price = in_money($in, 'price', 'مبلغ');
    q("INSERT INTO event_services (event_id, service_name, frozen_price, cost_type, unit_price, qty) VALUES (?, ?, ?, 'cumulative', ?, 1)", [$eventId, $name, $price, $price]);
    log_action($eventId, "سرویس درخواستی «{$name}» " . ($price === null ? '(بدون قیمت)' : 'به مبلغ ' . number_format($price) . ' تومان') . ' به فاکتور اضافه شد.');
    return ['success' => true];
}

// ===============================================================
// واگذاری و اعلان‌ها
// ===============================================================
function h_request_delegation(array $in, array $user): array
{
    if ((int)$user['can_delegate'] !== 1) throw new ApiError('شما مجوز واگذاری وظیفه ندارید.', 403);
    $task = task_with_event(in_id($in, 'task_id', 'وظیفه'));
    if ((int)$task['assignee_id'] !== $user['id']) throw new ApiError('فقط وظایف خودتان را می‌توانید واگذار کنید.', 403);
    if ((int)$task['is_done'] === 1) throw new ApiError('وظیفه انجام‌شده قابل واگذاری نیست.');
    $to = staff_user_or_fail(in_id($in, 'to_user_id', 'همکار جایگزین'));
    if ((int)$to['id'] === $user['id']) throw new ApiError('نمی‌توانید وظیفه را به خودتان واگذار کنید.');
    if ((int)q_val("SELECT COUNT(*) FROM delegations WHERE task_id = ? AND status = 'pending'", [$task['id']]) > 0) {
        throw new ApiError('برای این وظیفه یک درخواست واگذاری در انتظار بررسی وجود دارد.');
    }
    q('INSERT INTO delegations (task_id, event_id, from_user_id, to_user_id) VALUES (?, ?, ?, ?)', [$task['id'], $task['event_id'], $user['id'], $to['id']]);
    $delId = (int)db()->lastInsertId();
    notify(0, 'SYSTEM_DELEGATION_REQUEST', 'delegation', $delId);
    $mgr = event_manager_id((int)$task['event_id']);
    if ($mgr) notify($mgr, 'SYSTEM_DELEGATION_REQUEST', 'delegation', $delId);
    return ['success' => true];
}

function h_resolve_delegation(array $in, array $user): array
{
    $delId = in_id($in, 'delegation_id', 'درخواست واگذاری');
    $status = (string)($in['status'] ?? '');
    if (!in_array($status, ['approved', 'rejected'], true)) throw new ApiError('وضعیت نامعتبر است.');

    $pdo = db();
    $pdo->beginTransaction();
    $d = q_one('SELECT d.*, t.id AS task_exists, t.title AS task_title, t.assignee_id, t.is_done, u.id AS to_exists, u.full_name AS to_name FROM delegations d LEFT JOIN event_tasks t ON t.id = d.task_id LEFT JOIN users u ON u.id = d.to_user_id WHERE d.id = ? FOR UPDATE', [$delId]);
    if (!$d) throw new ApiError('درخواست واگذاری یافت نشد.', 404);
    q("UPDATE notifications SET is_read = 1 WHERE type = 'delegation' AND ref_id = ?", [$delId]);
    if ($d['status'] !== 'pending') {
        $pdo->commit();
        throw new ApiError('این درخواست قبلاً بررسی شده است.');
    }
    if (!$d['task_exists'] || !$d['to_exists']) {
        q("UPDATE delegations SET status = 'cancelled' WHERE id = ?", [$delId]);
        $pdo->commit();
        throw new ApiError('وظیفه یا همکار مقصد این درخواست حذف شده و درخواست لغو شد.');
    }
    $eventId = (int)$d['event_id'];
    $title = $d['task_title'];
    event_access($user, $eventId, 'tasks');
    if ($status === 'approved' && ((int)$d['assignee_id'] !== (int)$d['from_user_id'] || (int)$d['is_done'] === 1)) {
        q("UPDATE delegations SET status = 'cancelled' WHERE id = ?", [$delId]);
        $pdo->commit();
        throw new ApiError('این وظیفه در این فاصله تغییر کرده (جابجا یا انجام شده) و درخواست واگذاری لغو شد.');
    }
    q('UPDATE delegations SET status = ? WHERE id = ?', [$status, $delId]);
    if ($status === 'approved') {
        q('UPDATE event_tasks SET assignee_id = ? WHERE id = ?', [$d['to_user_id'], $d['task_id']]);
        notify((int)$d['from_user_id'], "مدیریت با درخواست واگذاری وظیفه «{$title}» موافقت کرد.", 'success', $eventId);
        if (sms_enabled('delegation')) sms_to_user((int)$d['from_user_id'], "مدیریت با درخواست واگذاری وظیفه «{$title}» موافقت کرد.");
        notify_assignment((int)$d['to_user_id'], $eventId, [$title]);
        log_action($eventId, "وظیفه «{$title}» از طریق سیستم واگذاری به «{$d['to_name']}» منتقل شد.");
    } else {
        notify((int)$d['from_user_id'], "مدیریت با واگذاری وظیفه «{$title}» مخالفت کرد.", 'error', $eventId);
        if (sms_enabled('delegation')) sms_to_user((int)$d['from_user_id'], "مدیریت با واگذاری وظیفه «{$title}» مخالفت کرد.");
        log_action($eventId, "درخواست واگذاری وظیفه «{$title}» رد شد.");
    }
    $pdo->commit();
    return ['success' => true];
}

function h_get_notifications(array $in, array $user): array
{
    $where = $user['is_admin'] ? '(n.user_id = ? OR n.user_id = 0)' : 'n.user_id = ?';
    $rows = q_all("SELECT n.*, d.task_id, d.event_id AS deleg_event_id, d.to_user_id, d.from_user_id, d.status AS deleg_status, t.title AS task_title, u_from.full_name AS from_name, u_to.full_name AS to_name
        FROM notifications n
        LEFT JOIN delegations d ON n.ref_id = d.id AND n.type = 'delegation'
        LEFT JOIN event_tasks t ON d.task_id = t.id
        LEFT JOIN users u_from ON d.from_user_id = u_from.id
        LEFT JOIN users u_to ON d.to_user_id = u_to.id
        WHERE $where AND n.is_read = 0
        ORDER BY n.id DESC LIMIT 100", [$user['id']]);
    foreach ($rows as &$r) {
        if ($r['type'] === 'delegation') {
            $r['message'] = $r['from_name']
                ? "همکار ({$r['from_name']}) درخواست واگذاری وظیفه «{$r['task_title']}» را به ({$r['to_name']}) دارد."
                : 'درخواست واگذاری نامعتبر (کاربر یا وظیفه حذف شده است).';
        }
    }
    unset($r);
    return $rows;
}

function h_mark_notif_read(array $in, array $user): array
{
    $id = in_id($in, 'id', 'اعلان');
    $sql = $user['is_admin'] ? 'UPDATE notifications SET is_read = 1 WHERE id = ? AND (user_id = ? OR user_id = 0)' : 'UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?';
    q($sql, [$id, $user['id']]);
    return ['success' => true];
}

function h_mark_all_notifs_read(array $in, array $user): array
{
    // درخواست‌های واگذاری در انتظار، برای مدیر کل و مدیر پروژه فقط با تایید/رد بسته می‌شوند
    q('UPDATE notifications SET is_read = 1 WHERE is_read = 0 AND ' . ($user['is_admin'] ? '(user_id = ? OR user_id = 0)' : 'user_id = ?') . "
        AND (type <> 'delegation' OR ref_id IS NULL OR ref_id NOT IN (SELECT id FROM delegations WHERE status = 'pending'))", [$user['id']]);
    return ['success' => true];
}

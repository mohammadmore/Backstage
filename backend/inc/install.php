<?php
// ---------------------------------------------------------------
// نصب از داخل مرورگر: فقط تا وقتی inc/config.php وجود ندارد فعال است.
// دیتابیس باید روی همین هاست باشد (localhost)، تا کسی که اطلاعات دیتابیس هاست را ندارد
// نتواند سایت نصب‌نشده را به دیتابیس خودش وصل کند.
// ---------------------------------------------------------------
declare(strict_types=1);
if (!defined('EVENT_APP')) { http_response_code(403); exit; }

function config_path(): string { return __DIR__ . '/config.php'; }

/** پیش‌نیازهای هاست: [عنوان, درست است؟, راه حل] */
function install_checks(): array
{
    $ext = fn(string $e) => "افزونه $e را در cPanel بخش Select PHP Version ← Extensions روشن کنید.";
    $dir = fn(string $d) => "در File Manager روی پوشه $d راست‌کلیک کنید، Change Permissions را بزنید و 755 بگذارید.";
    $rows = [
        ['نسخه PHP: ' . PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION, true, ''],
        ['اتصال دیتابیس (pdo_mysql)', extension_loaded('pdo_mysql'), $ext('pdo_mysql')],
        ['متن فارسی (mbstring)', extension_loaded('mbstring'), $ext('mbstring')],
        ['پردازش تصویر (gd)', extension_loaded('gd'), $ext('gd')],
        ['پشتیبان‌گیری (zlib)', extension_loaded('zlib'), $ext('zlib')],
        ['نوشتن تنظیمات در پوشه inc', is_writable(__DIR__), $dir('inc')],
        ['ذخیره عکس در پوشه uploads', is_writable(uploads_dir()), $dir('uploads')],
        ['اتصال امن (https)', is_https() || is_local_request(), 'آدرس را با https:// باز کنید. اگر باز نشد، در cPanel بخش SSL/TLS Status دکمه Run AutoSSL را بزنید.'],
    ];
    return array_map(fn($r) => ['label' => $r[0], 'ok' => $r[1], 'fix' => $r[1] ? '' : $r[2]], $rows);
}

/** اطلاعات دیتابیس را می‌سنجد و می‌گوید خالی است یا متعلق به همین برنامه */
function install_db(array $in): array
{
    $host = in_str($in, 'db_host', 60) ?: 'localhost';
    if (!preg_match('/^(localhost|127\.0\.0\.1)(;port=\d{1,5})?$/', $host)) throw new ApiError('نصب از مرورگر فقط با دیتابیس همین هاست (localhost) انجام می‌شود.');
    $db = ['host' => $host, 'name' => in_str($in, 'db_name', 64, true, 'نام دیتابیس'), 'user' => in_str($in, 'db_user', 80, true, 'نام کاربری دیتابیس'), 'pass' => trim(is_string($in['db_pass'] ?? null) ? $in['db_pass'] : '')];
    if (!preg_match('/^[\w$-]+$/', $db['name'])) throw new ApiError('نام دیتابیس فقط حرف انگلیسی، عدد و _ دارد. آن را از cPanel کپی کنید.');
    try {
        $pdo = new PDO("mysql:host={$db['host']};dbname={$db['name']};charset=utf8mb4", $db['user'], $db['pass'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    } catch (PDOException $e) {
        sleep(1); // کند کردن حدس زدن رمز
        error_log('[install] ' . $e->getMessage());
        throw new ApiError(match ((int)$e->getCode()) {
            1045 => 'نام کاربری یا رمز دیتابیس درست نیست. هر دو را دوباره از cPanel کپی کنید (پیشوند ابتدای نام هم لازم است).',
            1044, 1049 => 'این کاربر به این دیتابیس وصل نیست یا نام دیتابیس اشتباه است. در cPanel ← MySQL Databases بخش «Add User To Database» را انجام دهید و ALL PRIVILEGES را تیک بزنید.',
            default => 'سرور دیتابیس پاسخ نداد. چند دقیقه دیگر دوباره امتحان کنید یا از پشتیبانی هاست بپرسید آیا MySQL روشن است.',
        });
    }
    $tables = $pdo->query('SHOW TABLES')->fetchAll(PDO::FETCH_COLUMN);
    if ($tables && array_diff(['users', 'events', 'event_tasks'], $tables)) {
        throw new ApiError('این دیتابیس مال برنامه دیگری است و دست‌نخورده ماند. در cPanel یک دیتابیس تازه و خالی بسازید.');
    }
    try {
        $pdo->exec('CREATE TABLE evm_install_check (id int, a int)');
        $pdo->exec('ALTER TABLE evm_install_check ADD KEY (id)');
        $pdo->exec('DROP TABLE evm_install_check');
    } catch (PDOException $e) {
        throw new ApiError('این کاربر اجازه کامل روی دیتابیس ندارد. در cPanel ← MySQL Databases کاربر را دوباره به دیتابیس اضافه کنید و ALL PRIVILEGES را تیک بزنید.');
    }
    $admin = $tables && $pdo->query("SELECT id FROM users WHERE is_shadow = 0 AND role IN ('" . implode("','", ADMIN_ROLES) . "') LIMIT 1")->fetchColumn();
    return [$db, (bool)$admin];
}

function install_write_config(array $db): void
{
    $php = "<?php\n// ساخته‌شده توسط نصب‌کننده. توضیح گزینه‌های دیگر در config.sample.php\nreturn " . var_export(['db' => $db, 'timezone' => 'Asia/Tehran', 'force_https' => true, 'storage_dir' => '', 'setup_key' => ''], true) . ";\n";
    $f = @fopen(config_path(), 'x'); // فایل موجود هرگز رونویسی نمی‌شود
    if (!$f) throw new ApiError('فایل تنظیمات ساخته نشد. اجازه نوشتن پوشه inc را در File Manager روی 755 بگذارید و دوباره بزنید.', 500);
    // اگر PHP با کاربر خود هاست اجرا می‌شود، فقط همان کاربر فایل را بخواند
    if (@fileowner(config_path()) === @fileowner(__FILE__)) @chmod(config_path(), 0600);
    $ok = fwrite($f, $php) === strlen($php);
    fclose($f);
    if (!$ok) { @unlink(config_path()); throw new ApiError('فایل تنظیمات کامل نوشته نشد. فضای هاست را بررسی کنید.', 500); }
    if (function_exists('opcache_invalidate')) @opcache_invalidate(config_path(), true);
}

/** پاسخ درخواست‌ها پیش از نصب */
function install_handle(string $action): array
{
    if ($action === 'me') return ['user' => null, 'needs_install' => true, 'checks' => install_checks()];
    if (!in_array($action, ['install_check', 'install'], true)) throw new ApiError('برنامه هنوز نصب نشده است.', 503);
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST' || ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'EventMaster') throw new ApiError('درخواست نامعتبر است.', 403);
    foreach (install_checks() as $c) if (!$c['ok']) throw new ApiError($c['label'] . ': ' . $c['fix']);
    $in = json_decode((string)file_get_contents('php://input'), true);
    if (!is_array($in)) throw new ApiError('داده ارسالی نامعتبر است.');

    [$db, $hasAdmin] = install_db($in);
    if ($action === 'install_check') return ['success' => true, 'existing' => $hasAdmin];

    $admin = $hasAdmin ? null : admin_fields($in);
    app_config(['db' => $db]);
    configure_error_log();
    set_time_limit(300);
    run_migrations();
    $id = $admin && !has_admin() ? create_first_admin(...$admin) : null;
    install_write_config($db); // آخرین مرحله: تا اینجا هر خطایی با «دوباره زدن دکمه» جبران می‌شود
    if (!$id) return ['success' => true, 'existing' => true];

    start_session();
    $user = login_as($id);
    $services = 0;
    if (!empty($in['with_catalog']) && !q_val('SELECT COUNT(*) FROM services')) {
        try { $services = h_catalog_import(['expected_services' => 0], $user)['services']; }
        catch (Throwable $e) { error_log('[install] catalog: ' . $e->getMessage()); } // بعداً از «دیتابیس‌ها» هم می‌شود وارد کرد
    }
    return ['success' => true, 'existing' => false, 'user' => $user, 'services' => $services];
}

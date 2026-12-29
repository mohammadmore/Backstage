<?php
// نقطه ورود برنامه. این فایل عمداً با نحو قدیمی PHP نوشته شده تا روی نسخه‌های قدیمی هم
// به‌جای خطای بی‌توضیح، پیام روشن نشان دهد. کد اصلی در inc/app.php است.
if (PHP_VERSION_ID < 80100) {
    header('Content-Type: application/json; charset=utf-8', true, 500);
    echo json_encode(array('error' => 'نسخه PHP این هاست ' . PHP_VERSION . ' است و برنامه به نسخه ۸٫۱ یا بالاتر نیاز دارد. در cPanel بخش MultiPHP Manager یا Select PHP Version آن را عوض کنید.'));
    exit;
}
require __DIR__ . '/inc/app.php';

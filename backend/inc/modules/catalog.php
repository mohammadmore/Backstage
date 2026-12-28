<?php
declare(strict_types=1);

if (!defined('EVENT_APP')) { http_response_code(403); exit; }

// ===============================================================
// وارد کردن فهرست آماده خدمات (متن فهرست در inc/catalog.php)
// ===============================================================
$ROUTES += [
    'catalog_info'   => ['h_catalog_info', 'admin', 'GET'],
    'catalog_import' => ['h_catalog_import', 'admin', 'POST'],
];

function h_catalog_info(): array
{
    require_once __DIR__ . '/../catalog.php';
    $cats = catalog_parse();
    $svcs = array_merge(...array_column($cats, 'services'));
    $priced = 0;
    foreach (q_all('SELECT packages FROM services') as $r) {
        foreach (json_list($r['packages']) as $p) if (is_array($p) && ($p['price'] ?? null) !== null && $p['price'] !== '') { $priced++; break; }
    }
    return [
        'new' => ['categories' => count($cats), 'services' => count($svcs), 'packages' => array_sum(array_map(fn($s) => count($s['packages']), $svcs))],
        'current' => ['categories' => (int)q_val('SELECT COUNT(*) FROM categories'), 'services' => (int)q_val('SELECT COUNT(*) FROM services'), 'priced' => $priced],
    ];
}

/** همه خدمات و دسته‌های فعلی حذف و فهرست آماده جایگزین می‌شود. رویدادهای موجود کپی مستقل دارند و تغییر نمی‌کنند. */
function h_catalog_import(array $in, array $user): array
{
    // تعداد فعلی باید همان باشد که مدیر در پیام تایید دیده است
    $seen = in_int($in, 'expected_services', 0, null, 'تعداد خدمات فعلی');
    if ($seen !== (int)q_val('SELECT COUNT(*) FROM services')) throw new ApiError('فهرست خدمات در این فاصله تغییر کرده است. دوباره تلاش کنید.', 409);
    require_once __DIR__ . '/../catalog.php';
    $cats = catalog_parse();
    $backup = $seen > 0 ? backup_make() : null; // پیش از هر حذفی؛ اگر پشتیبان ساخته نشود چیزی پاک نمی‌شود
    $pdo = db();
    $pdo->beginTransaction();
    q('DELETE FROM services');
    q('DELETE FROM categories');
    $n = 0;
    foreach ($cats as $i => $c) {
        q('INSERT INTO categories (name, sort_order) VALUES (?, ?)', [$c['name'], $i + 1]);
        $catId = (int)$pdo->lastInsertId();
        foreach ($c['services'] as $s) {
            q('INSERT INTO services (name, category_id, cost_type, unit, tags, description, is_default, packages, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [$s['name'], $catId, $s['cost_type'], $s['unit'], jenc($s['tags']), $s['description'], $s['is_default'], jenc(sanitize_packages($s['packages'])), ++$n]);
        }
    }
    $pdo->commit();
    return ['success' => true, 'services' => $n, 'backup' => $backup];
}

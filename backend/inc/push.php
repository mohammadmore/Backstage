<?php
declare(strict_types=1);

if (!defined('EVENT_APP')) { http_response_code(403); exit; }

// ---------------------------------------------------------------
// اعلان روی گوشی (Web Push) بدون کتابخانه: رمزنگاری RFC 8291 و امضای VAPID (RFC 8292)
// کلیدها بار اول ساخته و در تنظیمات نگه داشته می‌شوند. هر اعلان پس از پاسخ به کاربر فرستاده می‌شود
// و نرسیدنش هیچ کاری را متوقف نمی‌کند؛ خود اعلان همیشه داخل برنامه هم هست.
// ---------------------------------------------------------------
// فقط سرویس‌های رسمی مرورگرها؛ وگرنه کاربر می‌توانست سرور را به هر نشانی دلخواه بفرستد
const PUSH_HOSTS = '/^(fcm\.googleapis\.com|android\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/i';
const PUSH_MAX_DEVICES = 10;

function b64u(string $s): string { return rtrim(strtr(base64_encode($s), '+/', '-_'), '='); }
function b64u_dec(string $s): string { return (string)base64_decode(strtr($s, '-_', '+/')); }

/** نقطه عمومی خام ۶۵ بایتی یک کلید P-256 */
function ec_raw_public(OpenSSLAsymmetricKey $key): string
{
    $d = openssl_pkey_get_details($key)['ec'];
    return "\x04" . str_pad($d['x'], 32, "\0", STR_PAD_LEFT) . str_pad($d['y'], 32, "\0", STR_PAD_LEFT);
}

function ec_new_key(): ?OpenSSLAsymmetricKey
{
    return openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]) ?: null;
}

/** کلید عمومی VAPID یا null اگر هاست امکانش را ندارد */
function push_public_key(): ?string
{
    if (!function_exists('curl_multi_init') || !function_exists('openssl_pkey_derive')) return null;
    $pub = (string)get_setting('push_public', '');
    if ($pub !== '') return $pub;
    $key = ec_new_key();
    if (!$key || !openssl_pkey_export($key, $pem)) return null;
    // دو درخواست هم‌زمان نباید دو کلید متفاوت بسازند؛ اولین کلید ثبت‌شده می‌ماند
    q("INSERT IGNORE INTO settings (k, v) VALUES ('push_private', ?)", [$pem]);
    $saved = openssl_pkey_get_private((string)q_val("SELECT v FROM settings WHERE k = 'push_private'"));
    if (!$saved) return null;
    set_setting('push_public', b64u(ec_raw_public($saved)));
    return (string)get_setting('push_public', '');
}

/** بدنه رمزشده aes128gcm برای یک گوشی */
function push_encrypt(string $plain, string $p256dh, string $auth): ?string
{
    $peer = b64u_dec($p256dh);
    $local = ec_new_key();
    if (strlen($peer) !== 65 || !$local) return null;
    $pem = "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode(hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . $peer), 64) . "-----END PUBLIC KEY-----\n";
    $peerKey = openssl_pkey_get_public($pem);
    $shared = $peerKey ? openssl_pkey_derive($peerKey, $local, 32) : false;
    if ($shared === false) return null;
    $mine = ec_raw_public($local);
    $salt = random_bytes(16);
    $ikm = hash_hkdf('sha256', $shared, 32, "WebPush: info\0" . $peer . $mine, b64u_dec($auth));
    $cek = hash_hkdf('sha256', $ikm, 16, "Content-Encoding: aes128gcm\0", $salt);
    $nonce = hash_hkdf('sha256', $ikm, 12, "Content-Encoding: nonce\0", $salt);
    $ct = openssl_encrypt($plain . "\x02", 'aes-128-gcm', $cek, OPENSSL_RAW_DATA, $nonce, $tag);
    return $ct === false ? null : $salt . pack('N', 4096) . chr(65) . $mine . $ct . $tag;
}

/** سرآیند Authorization برای سرویس مقصد */
function push_vapid(string $endpoint): ?string
{
    $key = openssl_pkey_get_private((string)get_setting('push_private', ''));
    if (!$key) return null;
    $u = parse_url($endpoint);
    $sub = str_starts_with(site_url(), 'https://') ? site_url() : 'mailto:admin@localhost.localdomain';
    $jwt = b64u('{"typ":"JWT","alg":"ES256"}') . '.' . b64u((string)json_encode(['aud' => 'https://' . $u['host'], 'exp' => time() + 43200, 'sub' => $sub], JSON_UNESCAPED_SLASHES));
    if (!openssl_sign($jwt, $der, $key, OPENSSL_ALGO_SHA256)) return null;
    // امضای DER به دو عدد ۳۲ بایتی پشت سر هم تبدیل می‌شود
    $sig = ''; $at = 2;
    for ($i = 0; $i < 2; $i++) {
        $len = ord($der[$at + 1]);
        $sig .= str_pad(ltrim(substr($der, $at + 2, $len), "\0"), 32, "\0", STR_PAD_LEFT);
        $at += 2 + $len;
    }
    return 'vapid t=' . $jwt . '.' . b64u($sig) . ', k=' . get_setting('push_public', '');
}

/**
 * ارسال هم‌زمان به چند گوشی.
 * @param array $jobs ردیف‌های push_subscriptions به‌همراه payload (رشته JSON)
 * @return array<int, int> شناسه اشتراک => کد پاسخ (۰ = سرویس در دسترس نبود)
 */
function push_send(array $jobs): array
{
    $out = [];
    foreach (array_chunk($jobs, 50) as $chunk) {
        $mh = curl_multi_init(); $handles = [];
        foreach ($chunk as $j) {
            $body = push_encrypt($j['payload'], $j['p256dh'], $j['auth']);
            $vapid = $body === null ? null : push_vapid($j['endpoint']);
            if ($vapid === null) continue;
            $ch = curl_init($j['endpoint']);
            curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $body, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 6, CURLOPT_CONNECTTIMEOUT => 3, CURLOPT_FOLLOWLOCATION => false,
                CURLOPT_HTTPHEADER => ['Authorization: ' . $vapid, 'Content-Encoding: aes128gcm', 'Content-Type: application/octet-stream', 'TTL: 86400', 'Urgency: high']]);
            curl_multi_add_handle($mh, $ch);
            $handles[] = [$ch, $j];
        }
        do { $st = curl_multi_exec($mh, $running); if ($running) curl_multi_select($mh, 0.5); } while ($running && $st === CURLM_OK);
        foreach ($handles as [$ch, $j]) {
            $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $out[(int)$j['id']] = $code;
            if ($code === 404 || $code === 410) q('DELETE FROM push_subscriptions WHERE id = ?', [$j['id']]); // اشتراک در گوشی لغو شده است
            curl_multi_remove_handle($mh, $ch);
            curl_close($ch);
        }
        curl_multi_close($mh);
    }
    return $out;
}

function push_payload(string $title, string $body, string $url): string
{
    return (string)json_encode(['t' => mb_substr($title, 0, 80), 'b' => mb_substr($body, 0, 400), 'u' => $url], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}

function push_has_work(): bool
{
    return !empty($GLOBALS['__push_pending']);
}

/** فرستادن اعلان‌هایی که در همین درخواست ثبت شدند */
function push_flush(): void
{
    $pending = $GLOBALS['__push_pending'] ?? [];
    $GLOBALS['__push_pending'] = [];
    if (!$pending || !q_val('SELECT 1 FROM push_subscriptions LIMIT 1') || push_public_key() === null) return;
    $me = PHP_SAPI === 'cli' ? 0 : (int)(current_user()['id'] ?? 0);
    $subs = [];
    foreach (q_all('SELECT s.*, u.role FROM push_subscriptions s JOIN users u ON u.id = s.user_id AND u.is_shadow = 0') as $s) $subs[(int)$s['user_id']][] = $s;
    $name = branding()['system_name'];
    $jobs = [];
    foreach ($pending as [$uid, $msg, $type, $ref]) {
        $targets = $uid ? [$uid] : array_keys(array_filter($subs, fn($l) => is_admin_role($l[0]['role'])));
        if ($type === 'delegation') $msg = 'یک درخواست واگذاری وظیفه منتظر تایید شماست.';
        foreach ($targets as $t) {
            if ($t === $me) continue;
            foreach ($subs[$t] ?? [] as $s) {
                $url = !is_office_role($s['role']) ? '#/my' : ($ref && $type !== 'delegation' ? "#/events/$ref" : '#/events');
                // مدیر کلی که مدیر پروژه همان رویداد هم باشد یک اعلان می‌گیرد نه دو تا
                $jobs[$s['id'] . md5($msg)] = $s + ['payload' => push_payload($name, $msg, $url)];
            }
        }
    }
    push_send(array_values($jobs));
}

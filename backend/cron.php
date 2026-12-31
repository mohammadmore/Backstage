<?php
// ---------------------------------------------------------------
// کارهای زمان‌بندی‌شده — هر ۱۵ دقیقه از cPanel → Cron Jobs اجرا شود:
//   */15 * * * * php /home/USERNAME/public_html/event/cron.php >/dev/null 2>&1
// از وب قابل اجرا نیست (.htaccess و بررسی CLI)
// ---------------------------------------------------------------
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(403); exit('CLI only'); }

define('EVENT_APP', true);
require __DIR__ . '/inc/bootstrap.php';
require __DIR__ . '/inc/migrations.php';
require __DIR__ . '/inc/access.php';
require __DIR__ . '/inc/sms.php';
require __DIR__ . '/inc/push.php';
require __DIR__ . '/inc/totp.php';
$ROUTES = [];
foreach (glob(__DIR__ . '/inc/modules/*.php') as $__m) require $__m;

date_default_timezone_set((string)app_config()['timezone']);
configure_error_log();
run_migrations();

$out = fn(string $m) => print('[' . date('Y-m-d H:i:s') . "] $m\n");

/** هر کار فقط یک بار برای هر مرجع انجام می‌شود */
function once(string $kind, string $ref): bool
{
    return q('INSERT IGNORE INTO reminders_sent (kind, ref) VALUES (?, ?)', [$kind, $ref])->rowCount() === 1;
}

try {
    // ۱) یادآوری روز قبل از رویداد (از ساعت تعیین‌شده در تنظیمات)
    if ((int)date('G') >= (int)get_setting('reminder_hour', '18')) {
        $tomorrow = date('Y-m-d', strtotime('+1 day'));
        $rows = q_all("SELECT e.id AS event_id, e.title, e.start_date, t.assignee_id, COUNT(*) AS cnt
            FROM events e JOIN event_tasks t ON t.event_id = e.id
            WHERE e.is_template = 0 AND e.status NOT IN " . CLOSED_STATUS_SQL . " AND e.archived_at IS NULL AND DATE(e.start_date) = ? AND t.assignee_id IS NOT NULL AND t.is_done = 0
            GROUP BY e.id, t.assignee_id", [$tomorrow]);
        $n = 0;
        foreach ($rows as $r) {
            // زمان رویداد هم جزو کلید است: با تغییر تاریخ یا ساعت رویداد، یادآوری تازه فرستاده می‌شود
            if (!once('dayb', $r['event_id'] . ':' . $r['assignee_id'] . ':' . date('YmdHi', strtotime($r['start_date'])))) continue;
            $time = date('H:i', strtotime($r['start_date']));
            $msg = "یادآوری: فردا ساعت {$time} رویداد «{$r['title']}» را دارید ({$r['cnt']} کار باقیمانده).";
            notify((int)$r['assignee_id'], $msg, 'info', (int)$r['event_id']);
            if (sms_enabled('reminder')) sms_to_user((int)$r['assignee_id'], $msg);
            $n++;
        }
        if ($n) $out("reminders: $n");
    }

    // ۲) وظایف عقب‌افتاده: اعلان به متصدی (یک بار برای هر موعد هر وظیفه) + خلاصه روزانه به مدیران
    $over = q_all("SELECT t.id, t.title, t.due_at, t.assignee_id, t.event_id, e.title AS event_title FROM event_tasks t JOIN events e ON e.id = t.event_id
        WHERE t.is_done = 0 AND t.due_at IS NOT NULL AND t.due_at < NOW() AND e.is_template = 0 AND e.status NOT IN " . CLOSED_STATUS_SQL . " AND e.archived_at IS NULL");
    $byEvent = [];
    foreach ($over as $t) {
        $byEvent[(int)$t['event_id']][] = $t;
        if ($t['assignee_id'] && once('overdue', $t['id'] . ':' . date('YmdHi', strtotime($t['due_at'])))) notify_people([(int)$t['assignee_id']], "موعد وظیفه «{$t['title']}» در رویداد «{$t['event_title']}» گذشته است.", 'error', (int)$t['event_id'], 'overdue');
    }
    foreach ($byEvent as $eid => $list) {
        if (once('overdue_digest', date('Y-m-d') . ':' . $eid)) notify_event_managers($eid, count($list) . " وظیفه در رویداد «{$list[0]['event_title']}» از موعد گذشته است.", 'issue', $eid);
    }

    // ۲-ب) اقساط: سه روز مانده به کارفرما، روز بعد از سررسید به کارفرما و مدیران
    $today = date('Y-m-d');
    foreach (q_all("SELECT DISTINCT e.* FROM events e JOIN payment_plan p ON p.event_id = e.id WHERE e.is_template = 0 AND e.status <> 'cancelled' AND e.archived_at IS NULL AND p.due_date <= ?", [date('Y-m-d', strtotime('+3 days'))]) as $ev) {
        $eid = (int)$ev['id'];
        foreach (plan_rows($eid, (float)event_finance($eid, $ev)['paid']) as $p) {
            if ($p['state'] === 'paid' || $p['due_date'] > date('Y-m-d', strtotime('+3 days'))) continue;
            $late = $p['due_date'] < $today;
            // قسطی که مدت‌ها از آن گذشته، با ثبت دیرهنگامش پیامک ناگهانی نمی‌سازد
            if ($p['due_date'] < date('Y-m-d', strtotime('-14 days')) || !once($late ? 'planlate' : 'plansoon', $p['id'] . ':' . $p['due_date'])) continue;
            $amount = number_format($p['remaining']) . ' تومان';
            sms_to_client($ev, ($late ? 'یادآوری: سررسید' : 'سررسید') . " «{$p['title']}» رویداد «{$ev['title']}» " . jalali_date($p['due_date']) . ($late ? ' بود' : ' است') . ". مبلغ مانده: {$amount}.");
            if ($late) notify_event_managers($eid, "سررسید قسط «{$p['title']}» در رویداد «{$ev['title']}» گذشته و {$amount} آن مانده است.", 'issue', $eid);
        }
    }

    // ۲-پ) پیش‌فاکتوری که پس از دیده یا تایید شدن تغییر کرده: وقتی دو نوبت پشت سر هم ثابت ماند (ویرایش تمام شده) به کارفرما خبر داده می‌شود
    if (sms_enabled('client')) {
        foreach (q_all("SELECT * FROM events WHERE is_template = 0 AND archived_at IS NULL AND portal_token IS NOT NULL AND contact_phone <> '' AND COALESCE(client_notified_hash, client_approved_hash) IS NOT NULL AND status NOT IN " . CLOSED_STATUS_SQL) as $ev) {
            $hash = invoice_hash((int)$ev['id'], $ev);
            $stable = $hash === $ev['invoice_last_hash'];
            if (!$stable) q('UPDATE events SET invoice_last_hash = ? WHERE id = ?', [$hash, $ev['id']]);
            $known = [(string)$ev['client_notified_hash'], (string)$ev['client_approved_hash']];
            if (!$stable || in_array($hash, $known, true) || event_finance((int)$ev['id'], $ev)['tbd'] > 0) continue;
            q('UPDATE events SET client_notified_hash = ? WHERE id = ?', [$hash, $ev['id']]);
            sms_to_client($ev, "پیش‌فاکتور رویداد «{$ev['title']}» تغییر کرده است. لطفاً نسخه جدید را ببینید و تایید کنید.", true);
        }
    }

    // ۲-ت) تجهیزاتی که یک روز پس از پایان رویداد هنوز برنگشته‌اند
    foreach (q_all("SELECT e.id, e.title, COUNT(*) AS n FROM events e JOIN event_equipment q ON q.event_id = e.id AND q.out_at IS NOT NULL AND q.back_at IS NULL
        WHERE e.is_template = 0 AND e.archived_at IS NULL AND COALESCE(e.end_date, e.start_date) < (NOW() - INTERVAL 1 DAY) GROUP BY e.id, e.title") as $r) {
        if (once('equip', (string)$r['id'])) notify_event_managers((int)$r['id'], "{$r['n']} قلم از تجهیزات رویداد «{$r['title']}» هنوز برنگشته است.", 'issue', (int)$r['id']);
    }

    // ۳) پشتیبان‌گیری خودکار روزانه: فقط پس از موفقیت «انجام‌شده» ثبت می‌شود، پس اجرای ناموفق در نوبت بعدی cron تکرار می‌شود
    if (get_setting('backup_auto', '0') === '1' && !q_val("SELECT ref FROM reminders_sent WHERE kind = 'backup' AND ref = ?", [$today])) {
        try {
            $out('backup: ' . backup_make());
            once('backup', $today);
        } catch (Throwable $e) {
            // خرابی پشتیبان نباید جلوی پیامک‌ها و بقیه کارها را بگیرد؛ مدیر روزی یک بار باخبر می‌شود
            error_log('[cron] backup failed: ' . $e->getMessage());
            $out('BACKUP FAILED ' . $e->getMessage());
            if (once('backupfail', $today)) notify(0, 'پشتیبان خودکار امروز ساخته نشد و دوباره تلاش می‌شود. علت: ' . ($e instanceof ApiError ? $e->getMessage() : 'خطای داخلی (گزارش کامل در لاگ سرور)'), 'error', null);
        }
    }

    // ۳-ب) بایگانی خودکار رویدادهای پایان‌یافته و لغوشده پس از N روز از تاریخ پایان (۰ = غیرفعال)
    $days = (int)get_setting('archive_after_days', '0');
    if ($days > 0) {
        $old = q_all("SELECT id FROM events WHERE is_template = 0 AND archived_at IS NULL AND status IN " . CLOSED_STATUS_SQL . "
            AND COALESCE(end_date, start_date) IS NOT NULL AND COALESCE(end_date, start_date) < (NOW() - INTERVAL $days DAY)");
        foreach ($old as $r) {
            q("UPDATE events SET archived_at = NOW(), archived_by = 'بایگانی خودکار' WHERE id = ?", [$r['id']]);
            log_action((int)$r['id'], "رویداد به‌صورت خودکار ({$days} روز پس از پایان) بایگانی شد.");
        }
        if ($old) $out('archived: ' . count($old));
    }

    // ۴) ارسال پیامک‌های صف
    $sent = sms_process_queue(300); // دعوت‌نامه‌ها ممکن است چند صد پیامک باشند
    if ($sent) $out("sms sent: $sent");
    push_flush();

    // پاکسازی سوابق قدیمی
    q('DELETE FROM reminders_sent WHERE created_at < (NOW() - INTERVAL 60 DAY)');
    q("DELETE FROM sms_queue WHERE created_at < (NOW() - INTERVAL 90 DAY)");
    set_setting('cron_last_run', date('Y-m-d H:i:s'));
} catch (Throwable $e) {
    error_log('[cron] ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
    $out('ERROR ' . $e->getMessage());
    exit(1);
}

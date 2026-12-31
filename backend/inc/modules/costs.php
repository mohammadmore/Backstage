<?php
declare(strict_types=1);

if (!defined('EVENT_APP')) { http_response_code(403); exit; }

// ===============================================================
// هزینه‌های رویداد (تامین‌کننده‌ها) و برنامه اقساط کارفرما
// ===============================================================
$ROUTES += [
    'save_expense'   => ['h_save_expense', 'office', 'POST'],
    'delete_expense' => ['h_delete_expense', 'office', 'POST'],
    'save_plan'      => ['h_save_plan', 'office', 'POST'],
    'delete_plan'    => ['h_delete_plan', 'office', 'POST'],
];

function h_save_expense(array $in, array $user): array
{
    $id = in_int($in, 'id', 1, null, 'هزینه');
    $old = $id ? (q_one('SELECT * FROM event_expenses WHERE id = ?', [$id]) ?? throw new ApiError('هزینه یافت نشد.', 404)) : null;
    $eventId = $old ? (int)$old['event_id'] : in_id($in, 'event_id', 'رویداد');
    event_access($user, $eventId, 'finance');
    $amount = in_money($in, 'amount', 'مبلغ');
    if (!$amount) throw new ApiError('مبلغ هزینه را وارد کنید.');
    $title = in_str($in, 'title', 200, true, 'شرح هزینه');
    $vals = [$title, in_str($in, 'vendor', 150, false, 'تامین‌کننده') ?: null, $amount, in_date($in, 'due_date', 'سررسید'), in_date($in, 'paid_at', 'تاریخ پرداخت'), in_str($in, 'note', 255, false, 'توضیح') ?: null];
    if ($id) {
        q('UPDATE event_expenses SET title = ?, vendor = ?, amount = ?, due_date = ?, paid_at = ?, note = ? WHERE id = ?', [...$vals, $id]);
        if (abs((float)$old['amount'] - $amount) >= 0.01) log_action($eventId, "هزینه «{$title}» " . money_change((float)$old['amount'], $amount) . ' تغییر کرد.');
    } else {
        q('INSERT INTO event_expenses (title, vendor, amount, due_date, paid_at, note, event_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [...$vals, $eventId, $user['full_name']]);
        $id = (int)db()->lastInsertId();
        log_action($eventId, "هزینه «{$title}» به مبلغ " . number_format($amount) . ' تومان ثبت شد.');
    }
    return ['success' => true, 'id' => $id, 'fin' => event_finance($eventId)];
}

function h_delete_expense(array $in, array $user): array
{
    $e = q_one('SELECT * FROM event_expenses WHERE id = ?', [in_id($in, 'id', 'هزینه')]) ?? throw new ApiError('هزینه یافت نشد.', 404);
    event_access($user, (int)$e['event_id'], 'finance');
    q('DELETE FROM event_expenses WHERE id = ?', [$e['id']]);
    log_action((int)$e['event_id'], "هزینه «{$e['title']}» به مبلغ " . number_format((float)$e['amount']) . ' تومان حذف شد.');
    return ['success' => true];
}

/** اقساط به ترتیب سررسید؛ پرداختی‌ها از اولین قسط به بعد حساب می‌شوند */
function plan_rows(int $eventId, float $paid): array
{
    $rows = q_all('SELECT id, title, amount, due_date FROM payment_plan WHERE event_id = ? ORDER BY due_date, id', [$eventId]);
    $left = max(0.0, $paid);
    $today = date('Y-m-d');
    foreach ($rows as &$r) {
        $covered = min((float)$r['amount'], $left);
        $left -= $covered;
        $r['remaining'] = (float)$r['amount'] - $covered;
        $r['state'] = $r['remaining'] < 0.01 ? 'paid' : ($r['due_date'] < $today ? 'overdue' : ($covered > 0 ? 'partial' : 'due'));
    }
    unset($r);
    return $rows;
}

function h_save_plan(array $in, array $user): array
{
    $id = in_int($in, 'id', 1, null, 'قسط');
    $eventId = $id ? (int)(q_val('SELECT event_id FROM payment_plan WHERE id = ?', [$id]) ?? throw new ApiError('قسط یافت نشد.', 404)) : in_id($in, 'event_id', 'رویداد');
    event_access($user, $eventId, 'finance');
    $amount = in_money($in, 'amount', 'مبلغ');
    if (!$amount) throw new ApiError('مبلغ قسط را وارد کنید.');
    $vals = [in_str($in, 'title', 150, true, 'عنوان قسط'), $amount, in_date($in, 'due_date', 'سررسید') ?? throw new ApiError('سررسید را انتخاب کنید.')];
    if ($id) q('UPDATE payment_plan SET title = ?, amount = ?, due_date = ? WHERE id = ?', [...$vals, $id]);
    else {
        if ((int)q_val('SELECT COUNT(*) FROM payment_plan WHERE event_id = ?', [$eventId]) >= 60) throw new ApiError('حداکثر ۶۰ قسط ثبت می‌شود.');
        q('INSERT INTO payment_plan (title, amount, due_date, event_id) VALUES (?, ?, ?, ?)', [...$vals, $eventId]);
    }
    log_action($eventId, "قسط «{$vals[0]}» به مبلغ " . number_format($amount) . " با سررسید {$vals[2]} " . ($id ? 'ویرایش' : 'ثبت') . ' شد.');
    return ['success' => true];
}

function h_delete_plan(array $in, array $user): array
{
    $p = q_one('SELECT * FROM payment_plan WHERE id = ?', [in_id($in, 'id', 'قسط')]) ?? throw new ApiError('قسط یافت نشد.', 404);
    event_access($user, (int)$p['event_id'], 'finance');
    q('DELETE FROM payment_plan WHERE id = ?', [$p['id']]);
    log_action((int)$p['event_id'], "قسط «{$p['title']}» حذف شد.");
    return ['success' => true];
}

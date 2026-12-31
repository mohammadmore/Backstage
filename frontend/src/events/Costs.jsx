import React from 'react';
import { api } from '../lib/api';
import { toast, confirmDialog, formDialog } from '../lib/ui';
import { toPersianNum, toJalaliDate, formatMoney, ymd } from '../lib/utils';
import { Icons } from '../components/Icons';

const card = 'glass rounded-3xl border p-5 sm:p-6';
const dt = (d) => (d ? `${d}T00:00` : '');
export const PLAN_STATE = {
    paid: { label: '✓ پرداخت شد', cls: 'text-emerald-700 dark:text-emerald-400' },
    partial: { label: 'بخشی پرداخت شده', cls: 'text-amber-700 dark:text-amber-400' },
    due: { label: 'در انتظار', cls: 'text-slate-500 dark:text-slate-400' },
    overdue: { label: 'سررسید گذشته', cls: 'text-red-700 dark:text-red-300 font-semibold' },
};

/** اقساط کارفرما با سررسید؛ پرداخت‌ها خودشان به ترتیب از قسط‌ها کم می‌شوند */
export function PlanPanel({ eventId, plan, fin, canEdit, reload }) {
    const planned = plan.reduce((s, p) => s + Number(p.amount), 0);
    const edit = async (p = null) => {
        const v = await formDialog({ title: p ? 'ویرایش قسط' : 'قسط تازه', fields: [
            { name: 'title', label: 'عنوان', required: true, value: p?.title || (plan.length ? `قسط ${toPersianNum(plan.length + 1)}` : 'پیش‌پرداخت') },
            { name: 'amount', label: 'مبلغ (تومان)', type: 'money', required: true, value: p ? String(Number(p.amount)) : fin.total - planned > 0 ? String(Math.round(fin.total - planned)) : '' },
            { name: 'due_date', label: 'سررسید', type: 'date', required: true, value: p ? dt(p.due_date) : dt(ymd(new Date())) },
        ], confirmText: p ? 'ذخیره' : 'ثبت' });
        if (v && await api('save_plan', { event_id: eventId, id: p?.id, ...v })) { toast('قسط ذخیره شد.'); reload(); }
    };
    const del = async (p) => { if (await confirmDialog({ title: 'حذف قسط', message: `«${p.title}» حذف شود؟`, confirmText: 'حذف', danger: true }) && await api('delete_plan', { id: p.id })) reload(); };
    return (
        <section className={card} aria-labelledby="plan-h">
            <div className="flex flex-wrap justify-between items-center gap-3 mb-3">
                <h2 id="plan-h" className="font-bold text-lg text-slate-800 dark:text-white">قرار پرداخت (اقساط)</h2>
                {canEdit && <button type="button" onClick={() => edit()} className="btn-grad px-4 py-2 rounded-xl font-semibold text-sm">+ قسط</button>}
            </div>
            <ul className="space-y-2">
                {plan.length === 0 && <li className="text-sm text-slate-500 text-center py-3">قسطی تعریف نشده است. با تعیین سررسید، کارفرما آن را در صفحه خودش می‌بیند و یادآوری می‌گیرد.</li>}
                {plan.map(p => (
                    <li key={p.id} className="glass-soft border rounded-xl p-3 flex flex-wrap items-center gap-3 text-sm">
                        <div className="flex-1 min-w-[9rem]"><b className="text-slate-800 dark:text-white">{toPersianNum(p.title)}</b><div className="text-xs text-slate-500 dark:text-slate-400">{toJalaliDate(p.due_date)} · <span className={PLAN_STATE[p.state].cls}>{PLAN_STATE[p.state].label}</span>{p.remaining > 0 && p.remaining < Number(p.amount) && <> · مانده <span dir="ltr">{formatMoney(p.remaining)}</span></>}</div></div>
                        <b dir="ltr">{formatMoney(p.amount)}</b>
                        {canEdit && <span className="flex"><button type="button" onClick={() => edit(p)} className="p-1.5 text-slate-500" aria-label={`ویرایش ${p.title}`}><Icons.Edit /></button><button type="button" onClick={() => del(p)} className="p-1.5 text-red-500" aria-label={`حذف ${p.title}`}><Icons.Trash /></button></span>}
                    </li>
                ))}
            </ul>
            {plan.length > 0 && Math.abs(planned - fin.total) >= 1 && <p className="text-xs text-amber-700 dark:text-amber-400 mt-3">جمع اقساط (<span dir="ltr">{formatMoney(planned)}</span>) با مبلغ فاکتور (<span dir="ltr">{formatMoney(fin.total)}</span>) یکی نیست.</p>}
        </section>
    );
}

/** هزینه‌های رویداد: تامین‌کننده، اجاره، خرید */
export function ExpensesPanel({ eventId, expenses, fin, canEdit, reload }) {
    const edit = async (e = null) => {
        const v = await formDialog({ title: e ? 'ویرایش هزینه' : 'هزینه تازه', fields: [
            { name: 'title', label: 'شرح', required: true, value: e?.title || '', placeholder: 'مثلاً: اجاره صندلی، گل‌آرایی، شام' },
            { name: 'vendor', label: 'تامین‌کننده / فروشنده', value: e?.vendor || '' },
            { name: 'amount', label: 'مبلغ (تومان)', type: 'money', required: true, value: e ? String(Number(e.amount)) : '' },
            { name: 'due_date', label: 'باید پرداخت شود تا (اختیاری)', type: 'date', value: dt(e?.due_date) },
            { name: 'paid_at', label: 'تاریخ پرداخت (خالی = پرداخت نشده)', type: 'date', value: dt(e?.paid_at) },
            { name: 'note', label: 'توضیح', value: e?.note || '' },
        ], confirmText: e ? 'ذخیره' : 'ثبت' });
        if (v && await api('save_expense', { event_id: eventId, id: e?.id, ...v })) { toast('هزینه ذخیره شد.'); reload(); }
    };
    const paid = async (e) => { if (await api('save_expense', { ...e, paid_at: e.paid_at ? '' : ymd(new Date()) })) reload(); };
    const del = async (e) => { if (await confirmDialog({ title: 'حذف هزینه', message: `«${e.title}» حذف شود؟`, confirmText: 'حذف', danger: true }) && await api('delete_expense', { id: e.id })) reload(); };
    const unpaid = expenses.filter(e => !e.paid_at).reduce((s, e) => s + Number(e.amount), 0);
    return (
        <section className={card} aria-labelledby="exp-h">
            <div className="flex flex-wrap justify-between items-center gap-3 mb-3">
                <h2 id="exp-h" className="font-bold text-lg text-slate-800 dark:text-white">هزینه‌ها و تامین‌کننده‌ها</h2>
                {canEdit && <button type="button" onClick={() => edit()} className="btn-grad px-4 py-2 rounded-xl font-semibold text-sm">+ هزینه</button>}
            </div>
            <ul className="space-y-2">
                {expenses.length === 0 && <li className="text-sm text-slate-500 text-center py-3">هزینه‌ای ثبت نشده است. تا هزینه‌ها ثبت نشوند، سود رویداد بیشتر از واقعیت دیده می‌شود.</li>}
                {expenses.map(e => (
                    <li key={e.id} className="glass-soft border rounded-xl p-3 flex flex-wrap items-center gap-3 text-sm">
                        <div className="flex-1 min-w-[9rem]"><b className="text-slate-800 dark:text-white">{toPersianNum(e.title)}</b><div className="text-xs text-slate-500 dark:text-slate-400">{[e.vendor && toPersianNum(e.vendor), !e.paid_at && e.due_date && `تا ${toJalaliDate(e.due_date)}`, e.note && toPersianNum(e.note)].filter(Boolean).join(' · ')}</div></div>
                        <b dir="ltr">{formatMoney(e.amount)}</b>
                        {canEdit ? <button type="button" onClick={() => paid(e)} className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${e.paid_at ? 'bg-emerald-600 text-white border-transparent' : 'glass'}`}>{e.paid_at ? `✓ ${toJalaliDate(e.paid_at)}` : 'پرداخت نشده'}</button> : <span className="text-xs">{e.paid_at ? '✓ پرداخت' : 'پرداخت نشده'}</span>}
                        {canEdit && <span className="flex"><button type="button" onClick={() => edit(e)} className="p-1.5 text-slate-500" aria-label={`ویرایش ${e.title}`}><Icons.Edit /></button><button type="button" onClick={() => del(e)} className="p-1.5 text-red-500" aria-label={`حذف ${e.title}`}><Icons.Trash /></button></span>}
                    </li>
                ))}
            </ul>
            {expenses.length > 0 && <p className="text-sm text-slate-600 dark:text-slate-300 mt-3">جمع: <b dir="ltr">{formatMoney(fin.expenses)}</b>{unpaid > 0 && <> · پرداخت‌نشده: <b dir="ltr">{formatMoney(unpaid)}</b></>}</p>}
        </section>
    );
}

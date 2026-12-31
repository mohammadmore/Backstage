import React from 'react';
import { api } from '../lib/api';
import { toast, formDialog } from '../lib/ui';
import { toPersianNum, dayTime, offsetLabel, parseDate, isOn, telHref } from '../lib/utils';

/** بخشی که همین حالا در حال اجراست */
const isNow = (p, next) => {
    const s = parseDate(p.starts_at)?.getTime();
    if (!s || p.done_at || Date.now() < s) return false;
    const end = p.duration_min ? s + p.duration_min * 60000 : parseDate(next?.starts_at)?.getTime();
    return !!end && Date.now() < end;
};

/** فهرست برنامه روز؛ actions برای دکمه‌های مدیر، userId برای علامت زدن بخش خود همکار */
export function ProgramList({ rows, eventStart, userId, onChanged, actions, canManage = false }) {
    const toggle = async (p) => { if (await api('program_done', { id: p.id, done: !p.done_at })) onChanged(); };
    return (
        <ol className="space-y-2">
            {rows.map((p, i) => {
                const now = isNow(p, rows[i + 1]);
                const mine = userId && p.owner_id == userId;
                return (
                    <li key={p.id} className={`border rounded-xl p-3 flex flex-wrap items-start gap-3 text-sm ${now ? 'border-violet-500 bg-grad-soft' : 'glass-soft'}`}>
                        <b className="min-w-[3.5rem] text-violet-700 dark:text-violet-300">{p.starts_at ? dayTime(p.starts_at, eventStart) : offsetLabel(p.offset_min)}</b>
                        <div className="flex-1 min-w-[10rem]">
                            <div className={`font-semibold ${p.done_at ? 'line-through text-slate-500' : 'text-slate-800 dark:text-white'}`}>{toPersianNum(p.title)} {now && <span className="text-[10px] bg-red-500 text-white px-1.5 py-0.5 rounded">الان</span>}</div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{[p.duration_min && `${toPersianNum(p.duration_min)} دقیقه`, p.place && `📍 ${toPersianNum(p.place)}`, p.owner_name && (mine ? '👤 شما' : `👤 ${p.owner_name}`), canManage && isOn(p.client_visible) && 'در صفحه کارفرما'].filter(Boolean).join(' · ')}</div>
                            {p.note && <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{toPersianNum(p.note)}</p>}
                        </div>
                        {p.starts_at && (canManage || mine) && <button type="button" onClick={() => toggle(p)} aria-pressed={!!p.done_at} className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${p.done_at ? 'bg-green-600 text-white border-transparent' : 'glass'}`}>{p.done_at ? '✓ انجام شد' : 'انجام شد'}</button>}
                        {actions && actions(p)}
                    </li>
                );
            })}
        </ol>
    );
}

/** خروج و برگشت تجهیزات */
export function EquipmentList({ rows, onChanged, actions, canMove = true }) {
    const move = async (e, step) => {
        let qty;
        if (step !== 'undo') {
            const max = step === 'out' ? e.qty : e.out_qty;
            if (Number(max) > 1) {
                const v = await formDialog({ title: step === 'out' ? 'خروج از انبار' : 'برگشت به انبار', message: `«${e.name}»`, fields: [{ name: 'qty', label: 'تعداد', type: 'number', required: true, value: String(max) }], confirmText: 'ثبت' });
                if (!v) return;
                qty = v.qty;
            }
        }
        if (await api('move_equipment', { id: e.id, step, qty })) { toast('ثبت شد.'); onChanged(); }
    };
    return (
        <ul className="space-y-2">
            {rows.map(e => {
                const short = e.back_at ? Number(e.out_qty) - Number(e.back_qty) : 0;
                return (
                    <li key={e.id} className={`border rounded-xl p-3 flex flex-wrap items-center gap-3 text-sm ${short > 0 ? 'border-red-300 bg-red-50 dark:bg-red-900/20' : 'glass-soft'}`}>
                        <div className="flex-1 min-w-[10rem]">
                            <div className="font-semibold text-slate-800 dark:text-white">{toPersianNum(e.name)} <span className="font-normal text-slate-500">× {toPersianNum(e.qty)}</span></div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                                {e.back_at ? `برگشت ${toPersianNum(e.back_qty)} عدد، ${e.back_by}` : e.out_at ? `بیرون از انبار: ${toPersianNum(e.out_qty)} عدد، ${e.out_by}` : 'در انبار'}
                                {short > 0 && <b className="text-red-700 dark:text-red-300"> · {toPersianNum(short)} عدد کم است</b>}{e.note && ` · ${toPersianNum(e.note)}`}
                            </div>
                        </div>
                        {canMove && !e.back_at && <button type="button" onClick={() => move(e, e.out_at ? 'back' : 'out')} className="btn-grad px-3 py-1.5 rounded-lg text-xs font-semibold">{e.out_at ? 'برگشت' : 'خروج از انبار'}</button>}
                        {canMove && e.out_at && <button type="button" onClick={() => move(e, 'undo')} className="glass border px-3 py-1.5 rounded-lg text-xs font-semibold">لغو آخرین ثبت</button>}
                        {actions && actions(e)}
                    </li>
                );
            })}
        </ul>
    );
}

export function PhoneLink({ phone, className = '' }) {
    return phone ? <a href={telHref(phone)} className={`inline-flex items-center gap-1 font-semibold text-violet-700 dark:text-violet-300 hover:underline ${className}`}>📞 <bdi dir="ltr">{toPersianNum(phone)}</bdi></a> : null;
}

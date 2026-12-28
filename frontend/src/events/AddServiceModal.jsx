import React, { useEffect, useRef, useState } from 'react';
import { toPersianNum, safeJson, matches, formatMoney, serviceUnit, needsQty, GUEST_UNIT } from '../lib/utils';
import { NumInput } from '../components/NumInput';

/** افزودن یک سرویس از فهرست خدمات، همراه وظایفش، به رویداد موجود */
export default function AddServiceModal({ md, busy, existing, onAdd, onClose }) {
    const [query, setQuery] = useState('');
    const [pick, setPick] = useState(null); // { svc, idx }
    const [qty, setQty] = useState(1);
    const ref = useRef(null);
    useEffect(() => {
        ref.current?.focus();
        const onKey = (e) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);
    const cats = md?.categories || [];
    const catName = (s) => cats.find(c => c.id == s.category_id)?.name || 'سایر خدمات';
    const list = (md?.services || []).filter(s => matches(query, s.name, catName(s), s.description) && safeJson(s.packages, []).length);
    const isAdded = (s) => existing.some(e => String(e.service_name).startsWith(`${s.name} - `));

    return (
        <div className="fixed inset-0 z-[200] glass-overlay flex justify-center items-end sm:items-center sm:p-6 fade-in" role="dialog" aria-modal="true" aria-labelledby="add-svc-h">
            <div className="glass-strong w-full sm:max-w-xl rounded-t-3xl sm:rounded-3xl p-5 sm:p-7 max-h-full flex flex-col">
                <h2 id="add-svc-h" className="text-xl font-bold text-slate-800 dark:text-white mb-1">افزودن سرویس</h2>
                <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">ردیف فاکتور و وظایف پکیج با موعد هماهنگ با تاریخ همین رویداد اضافه می‌شوند.</p>
                <input ref={ref} type="search" aria-label="جستجوی سرویس" placeholder="جستجوی سرویس..." value={query} onChange={e => setQuery(e.target.value)} className="glass-field w-full border-2 p-3 rounded-xl mb-3" />
                <ul className="flex-1 min-h-[8rem] overflow-y-auto custom-scroll space-y-2 pl-1">
                    {list.length === 0 && <li className="text-center text-slate-500 py-8">سرویسی پیدا نشد.</li>}
                    {list.map(s => (
                        <li key={s.id} className="glass-soft border rounded-2xl p-3">
                            <div className="font-semibold text-slate-800 dark:text-slate-100 text-sm">{toPersianNum(s.name)} <span className="text-xs font-normal text-slate-500">{toPersianNum(catName(s))} · {serviceUnit(s)}</span>{isAdded(s) && <span className="text-xs font-normal text-amber-700 dark:text-amber-400"> · در این رویداد هست</span>}</div>
                            <div className="flex flex-wrap gap-2 mt-2">
                                {safeJson(s.packages, []).map((p, idx) => {
                                    const on = pick?.svc.id === s.id && pick.idx === idx;
                                    return <button key={idx} type="button" aria-pressed={on} title={p.desc || ''} onClick={() => { setPick({ svc: s, idx, pkg: p }); setQty(1); }} className={`text-right text-xs border-2 rounded-xl px-3 py-2 ${on ? 'border-indigo-500 bg-grad-soft font-semibold' : 'glass hover:border-indigo-300'} text-slate-700 dark:text-slate-200`}>{toPersianNum(p.name)} <span className="text-slate-500">({toPersianNum((p.tasks || []).length)} وظیفه)</span></button>;
                                })}
                            </div>
                        </li>
                    ))}
                </ul>
                {pick && (
                    <div className="border-t border-violet-200/60 dark:border-white/10 mt-3 pt-3 text-sm text-slate-700 dark:text-slate-300">
                        <b>{toPersianNum(pick.svc.name)}</b> — {toPersianNum(pick.pkg.name)}{pick.pkg.desc && <span className="block text-xs text-slate-500 dark:text-slate-400 mt-0.5">{toPersianNum(pick.pkg.desc)}</span>}
                        <span className="block text-xs mt-1">{pick.pkg.price === null || pick.pkg.price === '' || pick.pkg.price === undefined ? 'بدون قیمت (TBD)' : `${formatMoney(pick.pkg.price)} تومان`}{serviceUnit(pick.svc) === GUEST_UNIT && ' · تعداد از تعداد مهمانان گرفته می‌شود'}</span>
                        {needsQty(pick.svc) && <label className="flex items-center gap-2 font-semibold mt-2">تعداد ({serviceUnit(pick.svc)}): <NumInput aria-label="تعداد" value={qty} onChange={setQty} className="glass-field w-24 border-2 p-2 rounded-xl text-center" dir="ltr" /></label>}
                    </div>
                )}
                <div className="flex gap-3 mt-4">
                    <button type="button" onClick={onClose} className="glass-soft flex-1 py-3 rounded-xl font-semibold text-slate-700 dark:text-slate-200">انصراف</button>
                    <button type="button" disabled={!pick || busy} onClick={() => onAdd({ service_id: pick.svc.id, package_index: pick.idx, qty: Math.max(1, Number(qty) || 1) })} className="btn-grad flex-1 py-3 rounded-xl font-bold text-white disabled:opacity-60">افزودن</button>
                </div>
            </div>
        </div>
    );
}

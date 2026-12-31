import React, { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { toast, formDialog } from '../lib/ui';
import { toPersianNum, toJalaliDate, formatMoney, ymd } from '../lib/utils';
import { pushSupported, isIos, currentSubscription, enablePush, disablePush } from '../lib/push';
import { Icons } from '../components/Icons';

const card = 'glass rounded-3xl border p-5';
const H = ({ children }) => <h2 className="font-bold text-lg text-slate-800 dark:text-white">{children}</h2>;

function PushCard({ serverKey }) {
    const [on, setOn] = useState(null);
    const [problem, setProblem] = useState('');
    const [busy, setBusy] = useState(false);
    useEffect(() => { currentSubscription().then(s => setOn(!!s)); }, []);
    const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    const block = !serverKey ? 'هاست این سایت امکان اعلان گوشی را ندارد. خبرهای مهم از راه پیامک می‌آیند (اگر مدیر آن را روشن کرده باشد).'
        : isIos() && !standalone ? 'روی آیفون اول برنامه را به صفحه اصلی اضافه کنید: دکمه اشتراک‌گذاری ← Add to Home Screen. بعد از همان آیکن باز کنید و اعلان را روشن کنید.'
        : !pushSupported() ? 'این مرورگر از اعلان پشتیبانی نمی‌کند، یا سایت با https باز نشده است.' : '';
    const toggle = async () => {
        setBusy(true); setProblem('');
        if (on) { await disablePush(); setOn(false); toast('اعلان این گوشی خاموش شد.'); }
        else { const e = await enablePush(serverKey); if (e) setProblem(e); else { setOn(true); toast('اعلان این گوشی روشن شد.'); } }
        setBusy(false);
    };
    const test = async () => { setBusy(true); setProblem(''); if (await api('push_test', {}, {}, { silent: true, onError: (s, m) => setProblem(m || 'اتصال اینترنت برقرار نیست.') })) toast('اعلان آزمایشی فرستاده شد. تا چند ثانیه دیگر باید دیده شود.'); setBusy(false); };
    return (
        <section className={card}>
            <H>اعلان روی گوشی</H>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 mb-3">کار تازه، تغییر زمان و باز شدن کارها را حتی وقتی برنامه بسته است ببینید.</p>
            {block && !on ? <p className="text-sm text-slate-700 dark:text-slate-200 glass-soft border rounded-xl p-3 leading-relaxed">{block}</p> : on === null ? null : (
                <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={busy} onClick={toggle} className={`px-4 py-2.5 rounded-xl font-semibold disabled:opacity-60 ${on ? 'glass-soft border' : 'btn-grad'}`}>{on ? 'خاموش کردن در این گوشی' : 'روشن کردن در این گوشی'}</button>
                    {on && <button type="button" disabled={busy} onClick={test} className="glass-soft border px-4 py-2.5 rounded-xl font-semibold disabled:opacity-60">ارسال اعلان آزمایشی</button>}
                </div>
            )}
            {problem && <p role="alert" className="text-sm text-red-700 dark:text-red-300 mt-3">{problem}</p>}
        </section>
    );
}

/** بخش شخصی: اعلان گوشی، روزهای نبودن و دستمزد خودم */
export default function MyProfile({ assignable }) {
    const [d, setD] = useState(null);
    const load = async () => { const r = await api('get_my_info'); setD(r || { failed: true }); };
    useEffect(() => { load(); }, []);
    if (!d) return <p className="text-center py-16 text-slate-500 pulse-text">در حال بارگذاری...</p>;
    if (d.failed) return <p className="text-center py-16 text-slate-600 dark:text-slate-300">این بخش بدون اینترنت باز نمی‌شود. <button type="button" onClick={load} className="underline font-semibold">تلاش دوباره</button></p>;
    const addBusy = async () => {
        const today = ymd(new Date()) + 'T00:00';
        const v = await formDialog({ title: 'روزهایی که نیستم', message: 'مدیر هنگام سپردن کار در این روزها هشدار می‌بیند.', fields: [
            { name: 'from_date', label: 'از تاریخ', type: 'date', required: true, value: today },
            { name: 'to_date', label: 'تا تاریخ (خالی = همان روز)', type: 'date' },
            { name: 'reason', label: 'توضیح (اختیاری؛ مدیر می‌بیند)' },
        ], confirmText: 'ثبت' });
        if (!v) return;
        const r = await api('save_busy', v);
        if (r) { toast(r.conflicts.length ? `ثبت شد. در این روزها در ${r.conflicts.map(t => `«${t}»`).join('، ')} کار دارید و به مدیر خبر داده شد.` : 'ثبت شد.', r.conflicts.length ? 'warning' : 'success', 7000); load(); }
    };
    const delBusy = async (b) => { if (await api('delete_busy', { id: b.id })) { toast('حذف شد.'); load(); } };
    const unpaid = d.fees.filter(f => !f.paid_at).reduce((s, f) => s + Number(f.amount), 0);
    return (
        <div className="space-y-5 fade-in">
            <PushCard serverKey={d.push_key} />
            {assignable && (
                <section className={card}>
                    <div className="flex items-center justify-between gap-3 mb-3"><H>روزهایی که نیستم</H><button type="button" onClick={addBusy} className="btn-grad px-4 py-2 rounded-xl text-sm font-semibold">+ ثبت</button></div>
                    <ul className="space-y-2">
                        {d.busy.length === 0 && <li className="text-sm text-slate-500 py-2">روزی ثبت نشده است.</li>}
                        {d.busy.map(b => (
                            <li key={b.id} className="glass-soft border rounded-xl p-3 flex items-center justify-between gap-3 text-sm">
                                <span className="text-slate-800 dark:text-slate-100">{toJalaliDate(b.from_date)}{b.to_date !== b.from_date && ` تا ${toJalaliDate(b.to_date)}`}{b.reason && <span className="text-slate-500"> · {toPersianNum(b.reason)}</span>}</span>
                                <button type="button" onClick={() => delBusy(b)} className="p-1.5 text-red-500" aria-label={`حذف بازه ${toJalaliDate(b.from_date)}`}><Icons.Trash /></button>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
            {(assignable || d.fees.length > 0) && (
                <section className={card}>
                    <H>دستمزد من</H>
                    {d.fees.length === 0 ? <p className="text-sm text-slate-500 mt-2">هنوز دستمزدی برای شما ثبت نشده است.</p> : <>
                        <p className="text-sm text-slate-600 dark:text-slate-300 mt-1 mb-3">تسویه‌نشده: <b dir="ltr">{formatMoney(unpaid)}</b> تومان</p>
                        <ul className="space-y-2">
                            {d.fees.map((f, i) => (
                                <li key={i} className="glass-soft border rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                                    <span className="text-slate-800 dark:text-slate-100">{toPersianNum(f.title)} {f.start_date && <span className="text-slate-500">· {toJalaliDate(f.start_date)}</span>}</span>
                                    <span><b dir="ltr">{formatMoney(f.amount)}</b> <span className={f.paid_at ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500'}>{f.paid_at ? `✓ ${toJalaliDate(f.paid_at)}` : 'تسویه‌نشده'}</span></span>
                                </li>
                            ))}
                        </ul>
                    </>}
                </section>
            )}
        </div>
    );
}

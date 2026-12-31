import React, { useRef, useState } from 'react';
import { api, apiUpload, apiUrl } from '../lib/api';
import { toast } from '../lib/ui';
import { toPersianNum, toJalaliDate, formatMoney, dayTime, isOn, fileSize } from '../lib/utils';
import { PLAN_STATE } from '../events/Costs';
import { PhoneLink } from '../components/EventDay';
import Thread from '../components/Thread';

const card = 'glass rounded-3xl border p-5 sm:p-6';
const h2 = 'font-bold text-lg text-slate-800 dark:text-white mb-3';
const RSVP = { yes: ['می‌آید', 'text-emerald-700 dark:text-emerald-400'], no: ['نمی‌آید', 'text-red-700 dark:text-red-300'] };

/** نام فرستنده یک بار نوشته و در همین مرورگر نگه داشته می‌شود */
const NAME_KEY = 'evm_portal_name';
const savedName = () => { try { return localStorage.getItem(NAME_KEY) || ''; } catch (e) { return ''; } };
const keepName = (n) => { try { localStorage.setItem(NAME_KEY, n); } catch (e) { /* */ } };

export function Contact({ contact }) {
    const m = contact.manager;
    if (!contact.studio_phone && !m) return null;
    return (
        <section className={`${card} text-sm flex flex-wrap items-center gap-x-6 gap-y-2`} aria-label="تماس با مجری">
            <b className="text-slate-800 dark:text-white">تماس با مجری</b>
            {m && <span className="text-slate-700 dark:text-slate-200">مدیر پروژه: {toPersianNum(m.name)} <PhoneLink phone={m.phone} /></span>}
            {contact.studio_phone && <span className="text-slate-700 dark:text-slate-200">دفتر: <PhoneLink phone={contact.studio_phone} /></span>}
        </section>
    );
}

export function Milestones({ rows }) {
    const S = { done: ['bg-emerald-600 text-white', '✓', 'انجام شد'], now: ['bg-grad text-white', '●', 'در حال انجام'], next: ['glass-soft border text-slate-400', '○', 'در پیش'] };
    return (
        <section className={card} aria-labelledby="ms-h">
            <h2 id="ms-h" className={h2}>الان کجای کار هستیم؟</h2>
            <ol className="space-y-3">
                {rows.map(r => <li key={r.label} className="flex items-center gap-3 text-sm"><span aria-hidden="true" className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${S[r.state][0]}`}>{S[r.state][1]}</span><span className={r.state === 'now' ? 'font-bold text-slate-800 dark:text-white' : 'text-slate-600 dark:text-slate-300'}>{r.label}</span><span className="text-xs text-slate-500 dark:text-slate-400 mr-auto">{S[r.state][2]}</span></li>)}
            </ol>
        </section>
    );
}

export function Program({ rows, eventStart }) {
    if (!rows.length) return null;
    return (
        <section className={card} aria-labelledby="pr-h">
            <h2 id="pr-h" className={h2}>برنامه رویداد</h2>
            <ol className="space-y-2">{rows.map((p, i) => <li key={i} className="glass-soft border rounded-xl p-3 flex gap-3 text-sm"><b className="min-w-[3.5rem] text-violet-700 dark:text-violet-300">{dayTime(p.starts_at, eventStart)}</b><span className="text-slate-800 dark:text-slate-100">{toPersianNum(p.title)}{p.done && ' ✓'}<span className="block text-xs text-slate-500 dark:text-slate-400">{[p.duration_min && `${toPersianNum(p.duration_min)} دقیقه`, p.place && toPersianNum(p.place)].filter(Boolean).join(' · ')}</span></span></li>)}</ol>
        </section>
    );
}

export function Payment({ d, token, reload }) {
    const p = d.pay_to;
    const has = p.card || p.iban;
    const fileRef = useRef(null);
    const [v, setV] = useState({ name: savedName(), note: '' });
    const [busy, setBusy] = useState(false);
    if (!d.plan.length && !has) return null;
    const copy = async (t) => { try { await navigator.clipboard.writeText(t); toast('کپی شد.'); } catch (e) { toast('کپی نشد؛ شماره را دستی بردارید.', 'warning'); } };
    const send = async (e) => {
        e.preventDefault();
        const file = fileRef.current.files[0];
        if (!file) return toast('عکس یا فایل رسید را انتخاب کنید.', 'warning');
        if (file.size > d.max_bytes) return toast(`حجم فایل باید کمتر از ${fileSize(d.max_bytes)} باشد.`, 'warning');
        setBusy(true); keepName(v.name.trim());
        const r = await apiUpload('portal_upload', { token, name: v.name.trim(), kind: 'receipt', note: v.note.trim() }, file);
        setBusy(false);
        if (r) { toast('رسید فرستاده شد. پس از بررسی، پرداخت در همین صفحه ثبت می‌شود.', 'success', 6000); setV({ ...v, note: '' }); fileRef.current.value = ''; reload(); }
    };
    return (
        <section className={card} aria-labelledby="py-h">
            <h2 id="py-h" className={h2}>پرداخت</h2>
            {d.plan.length > 0 && <ul className="space-y-2 mb-4">{d.plan.map(x => <li key={x.id} className="glass-soft border rounded-xl p-3 flex flex-wrap justify-between gap-2 text-sm"><span className="text-slate-800 dark:text-slate-100"><b>{toPersianNum(x.title)}</b> <span className="text-slate-500 dark:text-slate-400">· سررسید {toJalaliDate(x.due_date)}</span></span><span><b dir="ltr">{formatMoney(x.amount)}</b> <span className={`text-xs ${PLAN_STATE[x.state].cls}`}>{PLAN_STATE[x.state].label}</span></span></li>)}</ul>}
            {has && d.fin.remaining > 0 && d.event.status !== 'cancelled' && <>
                <dl className="glass-soft border rounded-2xl p-4 text-sm space-y-2">
                    {[['شماره کارت', p.card], ['شماره شبا', p.iban]].filter(x => x[1]).map(([l, t]) => <div key={l} className="flex flex-wrap items-center justify-between gap-2"><dt className="text-slate-500 dark:text-slate-400">{l}</dt><dd className="flex items-center gap-2"><b dir="ltr" className="break-all text-slate-800 dark:text-white">{t}</b><button type="button" onClick={() => copy(t)} className="glass border px-2.5 py-1 rounded-lg text-xs font-semibold print:hidden">کپی</button></dd></div>)}
                    {p.owner && <div className="flex justify-between"><dt className="text-slate-500 dark:text-slate-400">به نام</dt><dd className="font-semibold text-slate-800 dark:text-white">{p.owner}</dd></div>}
                </dl>
                <form onSubmit={send} className="mt-4 space-y-3 print:hidden">
                    <h3 className="font-semibold text-sm text-slate-700 dark:text-slate-300">ارسال رسید واریز</h3>
                    <div className="grid sm:grid-cols-2 gap-3">
                        <label className="block text-sm">نام شما<input required maxLength={100} value={v.name} onChange={e => setV({ ...v, name: e.target.value })} className="mt-1 w-full glass-field border-2 p-2.5 rounded-xl" /></label>
                        <label className="block text-sm">توضیح (اختیاری)<input maxLength={300} value={v.note} onChange={e => setV({ ...v, note: e.target.value })} placeholder="مبلغ یا شماره پیگیری" className="mt-1 w-full glass-field border-2 p-2.5 rounded-xl" /></label>
                    </div>
                    <input ref={fileRef} type="file" accept="image/*,.pdf" aria-label="فایل رسید" className="w-full text-sm glass-field border-2 p-2 rounded-xl" />
                    <button type="submit" disabled={busy} className="btn-grad px-6 py-2.5 rounded-xl font-semibold disabled:opacity-60">ارسال رسید</button>
                </form>
            </>}
        </section>
    );
}

export function Files({ d, token, reload }) {
    const ref = useRef(null);
    const [busy, setBusy] = useState(false);
    const [name, setName] = useState(savedName());
    const send = async (file) => {
        if (!name.trim()) return toast('ابتدا نام خود را بنویسید.', 'warning');
        if (file.size > d.max_bytes) return toast(`حجم فایل باید کمتر از ${fileSize(d.max_bytes)} باشد.`, 'warning');
        setBusy(true); keepName(name.trim());
        const r = await apiUpload('portal_upload', { token, name: name.trim(), kind: 'message' }, file);
        setBusy(false);
        if (r) { toast('فایل فرستاده شد.'); reload(); }
    };
    return (
        <section className={`${card} print:hidden`} aria-labelledby="fl-h">
            <h2 id="fl-h" className={h2}>فایل‌ها</h2>
            <ul className="space-y-2">
                {d.files.length === 0 && <li className="text-sm text-slate-500">هنوز فایلی نیست.</li>}
                {d.files.map(a => <li key={a.id} className="glass-soft border rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-sm"><a href={apiUrl('portal_file', { token, id: a.id })} className="font-semibold text-violet-700 dark:text-violet-300 hover:underline break-all">⬇ {a.orig_name}</a><span className="text-xs text-slate-500 dark:text-slate-400">{isOn(a.from_client) ? 'ارسال شما' : 'از طرف مجری'} · {fileSize(a.size)}</span></li>)}
            </ul>
            <div className="flex flex-wrap items-end gap-2 mt-4">
                <label className="block text-sm flex-1 min-w-[10rem]">نام شما<input maxLength={100} value={name} onChange={e => setName(e.target.value)} className="mt-1 w-full glass-field border-2 p-2.5 rounded-xl" /></label>
                <button type="button" disabled={busy} onClick={() => ref.current.click()} className="glass-soft border px-4 py-3 rounded-xl font-semibold text-sm disabled:opacity-60">{busy ? 'در حال ارسال...' : 'ارسال فایل (لوگو، متن، لیست...)'}</button>
                <input ref={ref} type="file" className="hidden" onChange={e => { if (e.target.files[0]) send(e.target.files[0]); e.target.value = ''; }} />
            </div>
        </section>
    );
}

export function Messages({ d, token, reload }) {
    const [v, setV] = useState({ name: savedName(), kind: 'question', body: '' });
    const [busy, setBusy] = useState(false);
    const send = async (e) => {
        e.preventDefault();
        setBusy(true); keepName(v.name.trim());
        const r = await api('portal_message', { token, ...v, name: v.name.trim(), body: v.body.trim() });
        setBusy(false);
        if (r) { toast('پیام شما رسید. پاسخ در همین صفحه دیده می‌شود.', 'success', 5000); setV({ ...v, body: '' }); reload(); }
    };
    return (
        <section className={`${card} print:hidden`} aria-labelledby="ms2-h">
            <h2 id="ms2-h" className={h2}>سوال یا درخواست تغییر</h2>
            {d.messages.length > 0 && <div className="mb-4"><Thread messages={d.messages} side="client" /></div>}
            <form onSubmit={send} className="space-y-3">
                <div className="grid sm:grid-cols-2 gap-3">
                    <label className="block text-sm">نام شما<input required maxLength={100} value={v.name} onChange={e => setV({ ...v, name: e.target.value })} className="mt-1 w-full glass-field border-2 p-2.5 rounded-xl" /></label>
                    <label className="block text-sm">موضوع<select value={v.kind} onChange={e => setV({ ...v, kind: e.target.value })} className="mt-1 w-full glass-field border-2 p-2.5 rounded-xl"><option value="question">سوال دارم</option><option value="change">می‌خواهم چیزی تغییر کند</option></select></label>
                </div>
                <label className="block text-sm">متن<textarea required rows={3} maxLength={2000} value={v.body} onChange={e => setV({ ...v, body: e.target.value })} className="mt-1 w-full glass-field border-2 p-2.5 rounded-xl" /></label>
                <button type="submit" disabled={busy || !v.body.trim()} className="btn-grad px-6 py-2.5 rounded-xl font-semibold disabled:opacity-60">ارسال پیام</button>
            </form>
        </section>
    );
}

export function Guests({ stats, guests }) {
    const [open, setOpen] = useState(false);
    const n = (k) => Number(stats[k]);
    if (!n('total')) return null;
    return (
        <section className={card} aria-labelledby="gs-h">
            <h2 id="gs-h" className={h2}>مهمانان</h2>
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                {[['کل فهرست', n('total')], ['می‌آیند', n('yes')], ['نمی‌آیند', n('no')], ['وارد شده‌اند', n('checked_in')]].map(([l, x]) => <div key={l} className="glass-soft border rounded-2xl p-3"><dt className="text-xs text-slate-500 dark:text-slate-400">{l}</dt><dd className="text-xl font-bold text-slate-800 dark:text-white">{toPersianNum(x)}</dd></div>)}
            </dl>
            {guests.length > 0 && <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="mt-3 text-sm font-semibold text-violet-700 dark:text-violet-300 print:hidden">{open ? 'بستن فهرست' : 'دیدن فهرست مهمانان'}</button>}
            {open && <ul className="mt-2 max-h-96 overflow-y-auto custom-scroll divide-y divide-violet-100 dark:divide-white/10">{guests.map((g, i) => <li key={i} className="py-2 flex justify-between gap-2 text-sm"><span className="text-slate-800 dark:text-slate-100">{toPersianNum(g.full_name)} <span className="text-xs text-slate-500">{[g.organization, g.category !== 'عادی' && g.category].filter(Boolean).join(' · ')}</span></span><span className={`text-xs ${isOn(g.checked_in) ? RSVP.yes[1] : RSVP[g.rsvp]?.[1] || 'text-slate-500'}`}>{isOn(g.checked_in) ? '✓ وارد شد' : RSVP[g.rsvp]?.[0] || 'بی‌پاسخ'}</span></li>)}</ul>}
        </section>
    );
}

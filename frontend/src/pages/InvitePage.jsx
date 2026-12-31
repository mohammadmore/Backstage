import React, { useEffect, useState } from 'react';
import { useBranding } from '../lib/branding';
import { api } from '../lib/api';
import { toast } from '../lib/ui';
import { toPersianNum, toJalaliDateTime } from '../lib/utils';
import QrImage from '../components/QrImage';
import VenueAddress from '../components/VenueAddress';

const card = 'glass rounded-3xl border p-5 sm:p-6';

/** دعوت‌نامه مهمان: کارت ورود QR، اعلام حضور و نظرسنجی بعد از رویداد (بدون نیاز به ورود) */
export default function InvitePage({ token }) {
    const brand = useBranding();
    const [d, setD] = useState(null);
    const [err, setErr] = useState('');
    const [note, setNote] = useState('');
    const [score, setScore] = useState(0);
    const [comment, setComment] = useState('');
    const [editing, setEditing] = useState(false);
    const [busy, setBusy] = useState(false);

    const load = async () => {
        let msg = '';
        const r = await api('invite_view', null, { token }, { silent: true, onError: (s, m) => { msg = s === 0 ? 'اتصال اینترنت برقرار نیست.' : m || 'دعوت‌نامه باز نشد.'; } });
        if (!r) return setErr(msg);
        setErr(''); setD(r); setNote(r.guest.rsvp_note || ''); setScore(Number(r.guest.survey_score) || 0); setComment(r.guest.survey_comment || '');
    };
    useEffect(() => { load(); }, [token]);

    const answer = async (a) => {
        setBusy(true);
        const r = await api('invite_rsvp', { token, answer: a, note: note.trim() });
        setBusy(false);
        if (r) { toast(a === 'yes' ? 'ممنون! منتظر دیدار شما هستیم.' : 'پاسخ شما ثبت شد. ممنون که خبر دادید.'); setEditing(false); load(); }
    };
    const survey = async (e) => {
        e.preventDefault();
        if (!score) return toast('یک امتیاز انتخاب کنید.', 'warning');
        setBusy(true);
        const r = await api('invite_survey', { token, score, comment: comment.trim() });
        setBusy(false);
        if (r) { toast('نظر شما ثبت شد. سپاسگزاریم.'); setEditing(false); load(); }
    };

    if (err) return <div className="min-h-screen flex items-center justify-center p-6"><div className="glass-strong rounded-3xl p-8 max-w-md text-center"><h1 className="text-lg font-bold text-slate-800 dark:text-white mb-2">دعوت‌نامه باز نشد</h1><p className="text-sm text-slate-600 dark:text-slate-300 mb-4">{err}</p><button type="button" onClick={load} className="glass border px-4 py-2 rounded-xl font-semibold">تلاش دوباره</button></div></div>;
    if (!d) return <p className="text-center py-24 text-slate-500 pulse-text">در حال بارگذاری...</p>;
    const { guest: g, event: ev } = d;
    const canAnswer = !ev.cancelled && !ev.over && !g.checked_in;
    const canSurvey = ev.started && !ev.cancelled && (ev.over || g.checked_in);

    return (
        <div className="max-w-md mx-auto p-4 sm:py-8 space-y-4 fade-in">
            {(brand.studio_logo || brand.studio_name) && <div className="flex items-center justify-center gap-3">{brand.studio_logo && <img src={brand.studio_logo} alt="" className="h-10 max-w-[9rem] object-contain" />}{brand.studio_name && <span className="font-bold text-slate-700 dark:text-slate-200">{toPersianNum(brand.studio_name)}</span>}</div>}
            <header className="glass-strong grad-top rounded-3xl p-6 text-center">
                <p className="text-sm text-slate-500 dark:text-slate-400">{toPersianNum(g.full_name)} عزیز، دعوت‌نامه شما برای</p>
                <h1 className="text-2xl font-bold text-grad mt-1">{toPersianNum(ev.title)}</h1>
                <dl className="mt-4 text-sm space-y-2 text-slate-800 dark:text-slate-100">
                    {ev.start_date && <div><dt className="sr-only">زمان</dt><dd className="font-semibold">🕒 {toJalaliDateTime(ev.start_date)}</dd></div>}
                    {ev.venue_name && <div><dt className="sr-only">مکان</dt><dd className="font-semibold">📍 {toPersianNum(ev.venue_name)}<VenueAddress ev={ev} className="font-normal mt-1 text-slate-600 dark:text-slate-300" /></dd></div>}
                </dl>
            </header>

            {ev.cancelled && <p role="alert" className={`${card} text-center font-semibold text-red-700 dark:text-red-300`}>این رویداد لغو شده است.</p>}

            {canAnswer && (
                <section className={card} aria-labelledby="rs-h">
                    <h2 id="rs-h" className="font-bold text-slate-800 dark:text-white mb-3">تشریف می‌آورید؟</h2>
                    {g.rsvp && !editing ? (
                        <div className="flex items-center justify-between gap-3"><b className={g.rsvp === 'yes' ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-300'}>{g.rsvp === 'yes' ? '✓ حضور شما ثبت شده است' : 'گفته‌اید نمی‌آیید'}</b><button type="button" onClick={() => setEditing(true)} className="glass-soft border px-3 py-1.5 rounded-lg text-sm font-semibold">تغییر پاسخ</button></div>
                    ) : (
                        <div className="space-y-3">
                            <label className="block text-sm text-slate-600 dark:text-slate-300">توضیح (اختیاری)<input value={note} maxLength={255} onChange={e => setNote(e.target.value)} placeholder="مثلاً: غذای گیاهی، با تاخیر می‌رسم" className="mt-1 w-full glass-field border-2 p-2.5 rounded-xl" /></label>
                            <div className="grid grid-cols-2 gap-2">
                                <button type="button" disabled={busy} onClick={() => answer('yes')} className="btn-grad py-3 rounded-xl font-bold disabled:opacity-60">بله، می‌آیم</button>
                                <button type="button" disabled={busy} onClick={() => answer('no')} className="glass-soft border py-3 rounded-xl font-bold disabled:opacity-60 text-slate-700 dark:text-slate-200">نمی‌آیم</button>
                            </div>
                        </div>
                    )}
                </section>
            )}

            {!ev.cancelled && !ev.over && (
                <section className={`${card} text-center`} aria-labelledby="qr-h">
                    <h2 id="qr-h" className="font-bold text-slate-800 dark:text-white">کارت ورود</h2>
                    {g.checked_in ? <p className="text-emerald-700 dark:text-emerald-400 font-semibold mt-3">✓ خوش آمدید! ورود شما ثبت شده است.</p> : <>
                        <div className="inline-block bg-white rounded-2xl p-3 mt-3"><QrImage text={'EVG:' + token} size={220} alt="کد QR کارت ورود" /></div>
                        <p className="text-sm text-slate-500 dark:text-slate-400 mt-2">این کد را جلوی در نشان دهید. از آن عکس بگیرید تا بدون اینترنت هم همراهتان باشد. کارت شخصی است؛ آن را برای دیگران نفرستید.</p>
                    </>}
                </section>
            )}

            {canSurvey && (
                <section className={card} aria-labelledby="sv-h">
                    <h2 id="sv-h" className="font-bold text-slate-800 dark:text-white mb-3">رویداد چطور بود؟</h2>
                    {g.survey_score && !editing ? (
                        <div className="flex items-center justify-between gap-3"><b className="text-emerald-700 dark:text-emerald-400">✓ نظر شما ثبت شد ({toPersianNum(g.survey_score)} از ۵)</b><button type="button" onClick={() => setEditing(true)} className="glass-soft border px-3 py-1.5 rounded-lg text-sm font-semibold">ویرایش</button></div>
                    ) : (
                        <form onSubmit={survey} className="space-y-3">
                            <div className="flex justify-center gap-1" dir="ltr" role="radiogroup" aria-label="امتیاز">
                                {[1, 2, 3, 4, 5].map(n => <button key={n} type="button" role="radio" aria-checked={score === n} aria-label={`${toPersianNum(n)} از ۵`} onClick={() => setScore(n)} className={`text-4xl p-1 leading-none ${n <= score ? 'text-amber-500' : 'text-slate-300 dark:text-slate-600'}`}>★</button>)}
                            </div>
                            <label className="block text-sm text-slate-600 dark:text-slate-300">چه چیزی خوب بود یا بهتر می‌شد؟ (اختیاری)<textarea rows={3} maxLength={1000} value={comment} onChange={e => setComment(e.target.value)} className="mt-1 w-full glass-field border-2 p-2.5 rounded-xl" /></label>
                            <button type="submit" disabled={busy} className="btn-grad w-full py-3 rounded-xl font-bold disabled:opacity-60">ثبت نظر</button>
                        </form>
                    )}
                </section>
            )}
            {ev.over && !canSurvey && <p className={`${card} text-center text-sm text-slate-600 dark:text-slate-300`}>این رویداد برگزار شده است.</p>}
        </div>
    );
}

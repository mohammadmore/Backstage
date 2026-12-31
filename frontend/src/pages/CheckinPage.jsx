import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { api } from '../lib/api';
import { apiQueued, usePending, cancelPending } from '../lib/offline';
import { toPersianNum, matches, hm } from '../lib/utils';
import { Icons } from '../components/Icons';

/**
 * پذیرش مهمانان در ورودی رویداد: اسکن QR با دوربین (BarcodeDetector یا jsQR) + جستجوی دستی.
 * در دسترس مدیران رویداد و همکارانی که در رویداد وظیفه دارند.
 */
export default function CheckinPage({ eventId, onBack }) {
    const [raw, setData] = useState(null);
    // پذیرش‌های در صف آفلاین روی فهرست نشانده می‌شود
    const waiting = usePending().filter(p => p.action === 'guest_checkin' && p.body.event_id == eventId);
    const data = raw && { ...raw, guests: raw.guests.map(g => { const p = waiting.find(x => x.body.guest_id == g.id); return p ? { ...g, queued: true, checked_in_at: p.body.undo ? null : g.checked_in_at || new Date(p.at) } : g; }) };
    const [loadError, setLoadError] = useState('');
    const [scanning, setScanning] = useState(false);
    const [result, setResult] = useState(null); // {kind: ok|already|error, guest?, message?}
    const [q, setQ] = useState('');
    const [camError, setCamError] = useState('');
    const videoRef = useRef(null);
    const canvasRef = useRef(null);
    const streamRef = useRef(null);
    const lastRef = useRef({ text: '', at: 0 });
    const busyRef = useRef(false);

    const load = async () => { const r = await api('get_guests', null, { event_id: eventId }, { silent: true, onError: (status, msg) => setLoadError(status === 0 ? 'ارتباط با سرور برقرار نشد. اتصال اینترنت را بررسی کنید.' : msg || 'فهرست مهمانان باز نشد.') });
        if (r) { setLoadError(''); setData(r); }
    };
    useEffect(() => { load(); window.addEventListener('evm-synced', load); return () => { stop(); window.removeEventListener('evm-synced', load); }; }, [eventId]);

    const feedback = (kind) => {
        try { navigator.vibrate && navigator.vibrate(kind === 'ok' ? 80 : [60, 60, 60]); } catch (e) { /* */ }
        try {
            const ctx = new (window.AudioContext || window.webkitAudioContext)();
            const o = ctx.createOscillator(); o.frequency.value = kind === 'ok' ? 880 : 300; o.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.15);
        } catch (e) { /* */ }
    };

    const checkin = async (payload) => {
        if (busyRef.current) return;
        busyRef.current = true;
        let status = 0, message = '';
        const onError = (s, m) => { status = s; message = m; };
        const code = payload.token && String(payload.token).trim().replace(/^EVG:/, '');
        const known = dataRef.current?.guests.find(g => (code ? g.qr_token === code : g.id == payload.guest_id));
        if (known && known.queued && known.checked_in_at) { busyRef.current = false; setResult({ kind: 'already', guest: known }); return feedback('warn'); }
        const r = known
            ? await apiQueued('guest_checkin', { event_id: eventId, guest_id: known.id }, { key: `guest-${known.id}`, label: `پذیرش ${known.full_name}`, silent: true, onError })
            : await api('guest_checkin', { event_id: eventId, ...payload }, {}, { silent: true, timeout: 12000, onError });
        busyRef.current = false;
        if (r && r.queued) {
            // روی فهرست ذخیره‌شده هم اگر قبلاً پذیرش شده، دوباره ثبت نمی‌شود
            if (known.checked_in_at) cancelPending(`guest-${known.id}`);
            setResult({ kind: known.checked_in_at ? 'already' : 'ok', guest: known, queued: true });
            return feedback(known.checked_in_at ? 'warn' : 'ok');
        }
        if (r) { setResult({ kind: r.status === 'already' ? 'already' : 'ok', guest: r.guest }); feedback(r.status === 'already' ? 'warn' : 'ok'); load(); }
        else {
            // قطعی شبکه نباید «کد نامعتبر» دیده شود؛ مهمان واقعی پشت در می‌ماند
            const offline = status === 0 || status >= 500;
            setResult(offline
                ? { kind: 'offline', message: payload.token ? 'پذیرش ثبت نشد. اینترنت را بررسی کنید، کارت را از جلوی دوربین بردارید و دوباره نشان دهید.' : 'پذیرش ثبت نشد. اینترنت را بررسی کنید و دوباره بزنید.' }
                : { kind: 'error', message: status === 404 ? 'کد نامعتبر است یا مربوط به این رویداد نیست.' : message || 'پذیرش ثبت نشد.' });
            feedback('error');
        }
    };

    const undo = async (g) => {
        if (cancelPending(`guest-${g.id}`)) { setResult(null); return; }
        const r = await apiQueued('guest_checkin', { event_id: eventId, guest_id: g.id, undo: true }, { key: `guest-${g.id}`, label: `لغو پذیرش ${g.full_name}` });
        if (r) { setResult({ kind: 'undone', guest: g }); if (!r.queued) load(); }
    };
    // حلقه دوربین با اولین رندر ساخته می‌شود و باید همیشه آخرین فهرست را ببیند
    const dataRef = useRef(null);
    dataRef.current = data;

    const onCode = (text) => {
        const now = Date.now();
        // تا وقتی همان کارت جلوی دوربین است زمان تازه می‌شود؛ فقط پس از ۳ ثانیه نبودن دوباره خوانده می‌شود
        if (text === lastRef.current.text && now - lastRef.current.at < 3000) { lastRef.current.at = now; return; }
        if (busyRef.current) return; // پاسخ کارت قبلی هنوز نرسیده؛ این کارت در فریم‌های بعدی خوانده می‌شود
        lastRef.current = { text, at: now };
        checkin({ token: text });
    };

    const start = async () => {
        setCamError('');
        if (!navigator.mediaDevices?.getUserMedia) { setCamError('مرورگر شما به دوربین دسترسی ندارد (سایت باید با https باز شود).'); return; }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
            streamRef.current = stream;
            setScanning(true);
            setTimeout(() => { if (videoRef.current) { videoRef.current.srcObject = stream; videoRef.current.play(); loop(); } }, 50);
        } catch (e) { setCamError('اجازه دسترسی به دوربین داده نشد. از تنظیمات مرورگر اجازه دوربین را فعال کنید.'); }
    };
    const stop = () => { if (streamRef.current) streamRef.current.getTracks().forEach(t => t.stop()); streamRef.current = null; setScanning(false); };

    const loop = async () => {
        const detector = ('BarcodeDetector' in window) ? new window.BarcodeDetector({ formats: ['qr_code'] }) : null;
        const tick = async () => {
            if (!streamRef.current || !videoRef.current) return;
            const v = videoRef.current;
            if (v.readyState >= 2) {
                try {
                    if (detector) {
                        const codes = await detector.detect(v);
                        if (codes[0]) onCode(codes[0].rawValue);
                    } else {
                        const c = canvasRef.current; const w = 480; const h = Math.round((v.videoHeight / v.videoWidth) * w) || 360;
                        c.width = w; c.height = h;
                        const ctx = c.getContext('2d', { willReadFrequently: true });
                        ctx.drawImage(v, 0, 0, w, h);
                        const code = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
                        if (code) onCode(code.data);
                    }
                } catch (e) { /* فریم بعدی */ }
            }
            setTimeout(tick, 250);
        };
        tick();
    };

    const R = { ok: 'bg-emerald-600', already: 'bg-amber-500', error: 'bg-red-600', offline: 'bg-slate-700', undone: 'bg-slate-700' };
    const blocked = data && data.can_checkin === false ? 'شما اجازه پذیرش مهمانان این رویداد را ندارید.' : !data && loadError;
    if (blocked) return (
        <div className="max-w-xl mx-auto py-16 text-center space-y-4">
            <p className="text-slate-700 dark:text-slate-200 font-semibold" role="alert">{blocked}</p>
            <div className="flex justify-center gap-2">
                {!data && <button type="button" onClick={load} className="btn-grad px-4 py-2 rounded-xl font-semibold">تلاش دوباره</button>}
                <button type="button" onClick={onBack} className="glass border px-4 py-2 rounded-xl font-semibold">بازگشت</button>
            </div>
        </div>
    );
    if (!data) return <p className="text-center py-20 text-slate-500 pulse-text">در حال بارگذاری...</p>;
    const checked = data.guests.filter(g => g.checked_in_at).length;
    const list = q.trim() ? data.guests.filter(g => matches(q, g.full_name, g.organization)).slice(0, 30) : [];

    return (
        <div className="max-w-xl mx-auto py-5 fade-in space-y-4">
            <div className="flex items-center justify-between gap-3">
                <button type="button" onClick={onBack} className="glass border px-3.5 py-2 rounded-xl text-sm font-semibold inline-flex items-center gap-2"><Icons.ArrowRight /> بازگشت</button>
                <div className="text-left"><div className="text-xs text-slate-500 dark:text-slate-400">پذیرش‌شده</div><div className="font-bold text-lg text-slate-800 dark:text-white">{toPersianNum(checked)} / {toPersianNum(data.guests.length)}</div></div>
            </div>
            <h1 className="text-xl font-bold text-slate-800 dark:text-white">پذیرش مهمانان — {toPersianNum(data.event.title)}</h1>
            {waiting.length > 0 && <p role="status" className="text-sm rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-900/30 text-sky-900 dark:text-sky-100 px-4 py-2.5">⏳ {toPersianNum(waiting.length)} پذیرش بدون اینترنت ثبت شده و خودکار فرستاده می‌شود. تا آن موقع ورودی‌های دیگر آن را نمی‌بینند.</p>}

            <div className="glass border rounded-3xl p-4">
                {scanning ? (
                    <div className="relative">
                        <video ref={videoRef} playsInline muted className="w-full rounded-2xl bg-black aspect-[4/3] object-cover" />
                        <div className="absolute inset-[18%] border-4 border-white/80 rounded-3xl pointer-events-none" aria-hidden="true" />
                        <button type="button" onClick={stop} className="mt-3 w-full glass-soft border py-2.5 rounded-xl font-semibold">توقف دوربین</button>
                    </div>
                ) : (
                    <button type="button" onClick={start} className="w-full btn-grad py-5 rounded-2xl font-bold text-lg">📷 شروع اسکن QR</button>
                )}
                <canvas ref={canvasRef} className="hidden" />
                {camError && <p className="text-sm text-red-600 mt-3" role="alert">{camError}</p>}
            </div>

            {result && (
                <div className={`${R[result.kind]} text-white rounded-3xl p-5 slide-up`} role="status" aria-live="assertive">
                    <div className="text-sm opacity-90">{result.kind === 'ok' ? 'خوش آمدید ✓' : result.kind === 'already' ? 'قبلاً پذیرش شده است' : result.kind === 'offline' ? 'اتصال برقرار نیست' : result.kind === 'undone' ? 'پذیرش لغو شد' : 'خطا'}</div>
                    {result.guest ? (
                        <>
                            <div className="text-2xl font-bold mt-1">{toPersianNum(result.guest.full_name)}</div>
                            <div className="text-sm opacity-90 mt-1">{[result.guest.category, result.guest.organization].filter(Boolean).join(' · ')}</div>
                            {result.kind === 'already' && <div className="text-xs opacity-90 mt-2">{result.guest.checked_in_at && `ساعت ${hm(result.guest.checked_in_at)}`}{result.guest.checked_in_by && ` توسط ${result.guest.checked_in_by}`}</div>}
                            {result.queued && <div className="text-xs opacity-90 mt-2">بدون اینترنت ثبت شد و پس از وصل شدن فرستاده می‌شود.</div>}
                            {result.kind === 'ok' && <button type="button" onClick={() => undo(result.guest)} className="mt-3 bg-white/20 border border-white/40 px-4 py-2 rounded-xl text-sm font-semibold">اشتباه شد؛ لغو پذیرش</button>}
                        </>
                    ) : <div className="font-semibold mt-1">{result.message}</div>}
                </div>
            )}

            <div className="glass border rounded-3xl p-4">
                <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-2" htmlFor="ck-search">جستجوی دستی (بدون کارت)</label>
                <input id="ck-search" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="نام مهمان..." className="w-full glass-field border-2 p-3 rounded-xl" />
                <ul className="mt-3 space-y-2">
                    {list.map(g => (
                        <li key={g.id} className="glass-soft border rounded-xl p-3 flex items-center justify-between gap-3">
                            <span><b className="text-slate-800 dark:text-white">{toPersianNum(g.full_name)}</b> <span className="text-xs text-slate-500">{[g.category, g.organization, g.rsvp === 'no' && 'گفته بود نمی‌آید'].filter(Boolean).join(' · ')}</span></span>
                            {g.checked_in_at ? <span className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400 font-semibold whitespace-nowrap">✓ {hm(g.checked_in_at)}{g.queued && ' ⏳'}<button type="button" onClick={() => undo(g)} className="glass border px-2.5 py-1.5 rounded-lg text-slate-600 dark:text-slate-300">لغو</button></span>
                                : <button type="button" onClick={() => checkin({ guest_id: g.id })} className="bg-emerald-600 text-white px-3 py-1.5 rounded-lg text-sm font-semibold">پذیرش</button>}
                        </li>
                    ))}
                    {q.trim() && list.length === 0 && <li className="text-sm text-slate-500 text-center py-3">مهمانی پیدا نشد.</li>}
                </ul>
            </div>
        </div>
    );
}

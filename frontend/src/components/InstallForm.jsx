import React, { useState } from 'react';
import { api } from '../lib/api';
import { toast } from '../lib/ui';
import { toPersianNum } from '../lib/utils';

const cls = 'glass-field w-full border-2 p-3 rounded-xl';

/** نصب از مرورگر: پیش‌نیازها ← دیتابیس ← مدیر کل. فقط وقتی inc/config.php وجود ندارد نمایش داده می‌شود */
export default function InstallForm({ checks, onDone }) {
    const [f, setF] = useState({ db_name: '', db_user: '', db_pass: '', full_name: '', username: '', password: '', repeat: '', with_catalog: true });
    const [step, setStep] = useState('db');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [showPass, setShowPass] = useState(false);
    const bad = checks.filter(c => !c.ok);

    const send = async (action) => {
        const { repeat, ...body } = f;
        setBusy(true); setError('');
        const res = await api(action, body, {}, { silent: true, onError: (st, msg) => setError(msg || 'سرور پاسخ نداد. چند لحظه بعد دوباره امتحان کنید.') });
        setBusy(false);
        return res;
    };
    const submitDb = async (e) => {
        e.preventDefault();
        const r = await send('install_check');
        if (r) setStep(r.existing ? 'existing' : 'admin');
    };
    const submitInstall = async (e) => {
        e.preventDefault();
        if (step === 'admin' && f.password !== f.repeat) return toast('رمز عبور و تکرار آن یکسان نیستند.', 'warning');
        const r = await send('install');
        if (r) onDone(r);
    };
    const field = (name, label, hint, props = {}) => (
        <label className="block text-right">
            <span className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1">{label}</span>
            <input name={name} type="text" required value={f[name]} onChange={e => { setF({ ...f, [name]: e.target.value }); setError(''); }} className={cls} {...props} />
            {hint && <span className="block text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">{hint}</span>}
        </label>
    );
    const secret = { type: showPass ? 'text' : 'password', dir: 'ltr', autoComplete: 'new-password' };
    const show = <label className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300"><input type="checkbox" checked={showPass} onChange={e => setShowPass(e.target.checked)} className="w-4 h-4 accent-violet-600" /> نمایش رمز</label>;
    const err = error && <p role="alert" className="text-sm leading-relaxed text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-xl p-3 text-right">{error}</p>;
    const btn = (label) => <button type="submit" disabled={busy} className="btn-grad w-full p-3.5 rounded-2xl font-bold text-lg disabled:opacity-60">{busy ? 'لطفاً صبر کنید...' : label}</button>;
    const back = <button type="button" onClick={() => { setStep('db'); setError(''); }} className="w-full text-sm text-slate-500 dark:text-slate-400 font-semibold py-2">بازگشت به اطلاعات دیتابیس</button>;

    if (bad.length) return (
        <div className="text-right space-y-3">
            <h2 className="font-bold text-lg text-slate-800 dark:text-white">هاست هنوز آماده نصب نیست</h2>
            <ul className="space-y-2">{bad.map(c => <li key={c.label} className="glass-soft border rounded-xl p-3 text-sm leading-relaxed text-slate-700 dark:text-slate-200"><b className="block text-red-700 dark:text-red-300">{c.label}</b>{c.fix}</li>)}</ul>
            <button type="button" onClick={() => window.location.reload()} className="btn-grad w-full p-3.5 rounded-2xl font-bold">درست کردم، دوباره بررسی کن</button>
        </div>
    );
    if (step === 'db') return (
        <form onSubmit={submitDb} className="space-y-4">
            <div className="text-right"><h2 className="font-bold text-lg text-slate-800 dark:text-white">نصب، مرحله ۱ از ۲: دیتابیس</h2><p className="text-sm text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">هاست آماده است. سه موردی را که در cPanel ساختید اینجا وارد کنید.</p></div>
            {field('db_name', 'نام دیتابیس', 'کامل و با پیشوند، مثل ali_event', { dir: 'ltr', autoComplete: 'off', autoCapitalize: 'none', spellCheck: false })}
            {field('db_user', 'نام کاربری دیتابیس', 'این هم با پیشوند، مثل ali_eventuser', { dir: 'ltr', autoComplete: 'off', autoCapitalize: 'none', spellCheck: false })}
            {field('db_pass', 'رمز کاربر دیتابیس', 'رمزی که هنگام ساخت این کاربر گذاشتید، نه رمز cPanel', secret)}
            {show}{err}{btn('بررسی اتصال و ادامه')}
        </form>
    );
    if (step === 'existing') return (
        <form onSubmit={submitInstall} className="space-y-4">
            <div className="text-right"><h2 className="font-bold text-lg text-slate-800 dark:text-white">اطلاعات قبلی پیدا شد</h2><p className="text-sm text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">این دیتابیس از قبل کاربر و رویداد دارد. همه چیز حفظ می‌شود و فقط ساختار به نسخه جدید می‌رود. اگر هنوز از دیتابیس پشتیبان نگرفته‌اید، اول در phpMyAdmin دکمه Export را بزنید.</p></div>
            {err}{btn('پشتیبان دارم، وصل کن')}{back}
        </form>
    );
    return (
        <form onSubmit={submitInstall} className="space-y-4">
            <div className="text-right"><h2 className="font-bold text-lg text-slate-800 dark:text-white">نصب، مرحله ۲ از ۲: مدیر کل</h2><p className="text-sm text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">دیتابیس وصل شد. حساب خودتان را بسازید؛ از این به بعد با همین وارد می‌شوید.</p></div>
            {field('full_name', 'نام و نام خانوادگی', '', { autoComplete: 'name', maxLength: 100 })}
            {field('username', 'نام کاربری', 'انگلیسی و بدون فاصله', { autoComplete: 'username', maxLength: 50, dir: 'ltr', autoCapitalize: 'none', spellCheck: false })}
            {field('password', 'رمز عبور', `حداقل ${toPersianNum(8)} کاراکتر و بدون نام کاربری؛ جایی یادداشتش کنید`, secret)}
            {field('repeat', 'تکرار رمز عبور', '', secret)}
            {show}
            <label className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-200 text-right leading-relaxed"><input type="checkbox" checked={f.with_catalog} onChange={e => setF({ ...f, with_catalog: e.target.checked })} className="w-4 h-4 mt-1 accent-violet-600" /> فهرست آماده خدمات را هم وارد کن (بدون قیمت)</label>
            {err}{btn('نصب')}{back}
        </form>
    );
}

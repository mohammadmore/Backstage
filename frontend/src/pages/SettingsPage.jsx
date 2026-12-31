import React, { useEffect, useState } from 'react';
import { SlideGroup } from '../lib/motion';
import { api, apiUrl } from '../lib/api';
import { toast, confirmDialog, formDialog } from '../lib/ui';
import { toPersianNum, toJalaliDateTime, fileSize, ROLE_LABELS } from '../lib/utils';
import { Icons } from '../components/Icons';
import ImageUploader from '../components/ImageUploader';
import { loadBranding, DEFAULT_SYSTEM_NAME } from '../lib/branding';

const Section = ({ title, desc, children }) => (
    <section className="glass border rounded-3xl p-5 sm:p-6">
        <h2 className="font-bold text-lg text-slate-800 dark:text-white">{title}</h2>
        {desc && <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 mb-4 leading-relaxed">{desc}</p>}
        {children}
    </section>
);
const Toggle = ({ checked, onChange, label }) => (
    <label className="flex items-center justify-between gap-3 py-2 cursor-pointer">
        <span className="text-sm text-slate-700 dark:text-slate-200">{label}</span>
        <span className="relative inline-flex">
            <input type="checkbox" className="sr-only peer" checked={!!checked} onChange={e => onChange(e.target.checked)} />
            <span className="w-11 h-6 rounded-full bg-slate-300 dark:bg-white/15 peer-checked:bg-violet-600 transition-colors" />
            <span className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform peer-checked:-translate-x-5" />
        </span>
    </label>
);

export default function SettingsPage({ user, onOpenSecurity }) {
    const [s, setS] = useState(null);
    const [dirty, setDirty] = useState(false);
    const [backups, setBackups] = useState([]);
    const [log, setLog] = useState(null);

    const load = async () => { const r = await api('get_settings'); if (r) { setS({ ...r, sms_api_key: '' }); setDirty(false); } };
    const loadBackups = async () => { const r = await api('backup_list'); if (r) setBackups(r); };
    useEffect(() => { load(); loadBackups(); }, []);
    if (!s) return <p className="text-center py-16 text-slate-500 pulse-text">در حال بارگذاری تنظیمات...</p>;

    const set = (k, v) => { setS({ ...s, [k]: v }); setDirty(true); };
    const save = async () => {
        const payload = {};
        ['twofa_mode', 'sms_provider', 'sms_sender', 'sms_signature', 'sms_api_key', 'reminder_hour', 'backup_auto', 'backup_files', 'backup_keep', 'archive_after_days', 'company_name', 'studio_phone', 'pay_card', 'pay_iban', 'pay_owner', 'system_name', 'system_logo', 'studio_logo',
            ...Object.keys(s.sms_events).map(k => 'sms_on_' + k)].forEach(k => { if (s[k] !== undefined && s[k] !== null) payload[k] = typeof s[k] === 'boolean' ? s[k] : String(s[k]); });
        Object.keys(s.sms_events).forEach(k => { payload['sms_on_' + k] = s['sms_on_' + k] === true || s['sms_on_' + k] === '1'; });
        ['backup_auto', 'backup_files', 'portal_manager', 'team_phones'].forEach(k => { payload[k] = s[k] === true || s[k] === '1'; });
        if (await api('save_settings', payload)) { toast('تنظیمات ذخیره شد.'); load(); loadBranding(); }
    };
    const testSms = async () => {
        if (dirty) return toast('ابتدا تنظیمات را ذخیره کنید.', 'warning');
        const v = await formDialog({ title: 'ارسال پیامک آزمایشی', fields: [{ name: 'phone', label: 'شماره موبایل', required: true, placeholder: '09121234567' }], confirmText: 'ارسال' });
        if (v && await api('sms_test', v)) toast(s.sms_provider === 'log' ? 'در حالت آزمایشی پیامک واقعی ارسال نمی‌شود؛ فقط در گزارش ثبت شد.' : 'پیامک آزمایشی ارسال شد.');
        if (log) setLog((await api('sms_log')) || []);
    };
    const makeBackup = async () => { if (await api('backup_create', {})) { toast('نسخه پشتیبان ساخته شد.'); loadBackups(); } };
    const restoreBackup = async (b) => {
        const v = await formDialog({
            title: 'بازیابی نسخه پشتیبان',
            message: `همه اطلاعات سیستم به ${toJalaliDateTime(b.created_at)} برمی‌گردد و هرچه بعد از آن ثبت شده از سیستم برداشته می‌شود. پیش از بازیابی، از وضعیت فعلی یک پشتیبان ساخته می‌شود. در پایان همه کاربران، از جمله خودتان، باید دوباره وارد شوند (با رمز همان زمان).`,
            fields: [{ name: 'password', label: 'رمز عبور فعلی شما', type: 'password', required: true }], confirmText: 'بازیابی کن', danger: true,
        });
        if (!v) return;
        const r = await api('backup_restore', { name: b.name, password: v.password });
        if (r) { toast('بازیابی انجام شد. دوباره وارد شوید.', 'success', 6000); setTimeout(() => location.reload(), 2500); }
    };
    const delBackup = async (b) => { if (await confirmDialog({ title: 'حذف نسخه پشتیبان', message: `«${b.name}» حذف شود؟`, confirmText: 'حذف', danger: true }) && await api('backup_delete', { name: b.name })) loadBackups(); };
    const isOn = (v) => v === true || v === '1';

    return (
        <div className="fade-in mt-6 space-y-5 max-w-4xl mx-auto pb-24">
            <div className="glass border rounded-3xl p-5 flex flex-wrap items-center justify-between gap-3">
                <div><h1 className="text-xl sm:text-2xl font-bold text-slate-800 dark:text-white">تنظیمات سیستم</h1><p className="text-sm text-slate-500 dark:text-slate-400 mt-1">فقط برای مدیر کل</p></div>
                <button type="button" disabled={!dirty} onClick={save} className="btn-grad px-6 py-3 rounded-xl font-bold disabled:opacity-40">ذخیره تغییرات</button>
            </div>

            <Section title="برند و هویت" desc="نام و لوگوی سیستم در صفحه ورود، نوار بالا، عنوان و آیکون تب مرورگر و برنامه نصب‌شده روی گوشی نمایش داده می‌شود. نام و لوگوی استودیو روی پیش‌فاکتور چاپی، پورتال کارفرما و کارت مهمانان می‌آید. بعد از تغییر، «ذخیره تغییرات» را بزنید.">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div>
                        <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5" htmlFor="brand-system-name">نام سیستم</label>
                        <input id="brand-system-name" value={s.system_name || ''} maxLength={60} onChange={e => set('system_name', e.target.value)} placeholder={DEFAULT_SYSTEM_NAME} className="glass-field w-full border-2 p-3 rounded-xl mb-3" />
                        <span className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">لوگوی سیستم</span>
                        <ImageUploader type="brand" value={s.system_logo || ''} onChange={v => set('system_logo', v)} placeholder="آپلود لوگوی سیستم" />
                        <p className="text-xs text-slate-500 dark:text-slate-400 -mt-2">بهترین نتیجه: تصویر مربعی PNG با پس‌زمینه شفاف. خالی بماند = آیکون پیش‌فرض.</p>
                    </div>
                    <div>
                        <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5" htmlFor="brand-studio-name">نام استودیو</label>
                        <input id="brand-studio-name" value={s.company_name || ''} maxLength={100} onChange={e => set('company_name', e.target.value)} placeholder="مثلاً: استودیو آوا" className="glass-field w-full border-2 p-3 rounded-xl mb-3" />
                        <span className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">لوگوی استودیو</span>
                        <ImageUploader type="brand" value={s.studio_logo || ''} onChange={v => set('studio_logo', v)} placeholder="آپلود لوگوی استودیو" />
                        <p className="text-xs text-slate-500 dark:text-slate-400 -mt-2">لوگوهای افقی (عریض) هم بدون برش نمایش داده می‌شوند.</p>
                    </div>
                </div>
            </Section>

            <Section title="ورود دومرحله‌ای (اختیاری)" desc="با فعال‌سازی، کاربران علاوه بر رمز عبور یک کد ۶ رقمی از برنامه احراز هویت گوشی (Google Authenticator و مشابه) وارد می‌کنند.">
                <SlideGroup className="grid sm:grid-cols-3 gap-2" indicatorClass="border-2 border-violet-500 bg-grad-soft rounded-2xl" role="radiogroup" aria-label="حالت ورود دومرحله‌ای">
                    {[['off', 'غیرفعال', 'هیچ‌کس کد نمی‌خواهد'], ['optional', 'اختیاری', 'هر کاربر خودش می‌تواند فعال کند'], ['required_office', 'الزامی برای مدیران', 'مدیر کل، مدیر پروژه و حسابدار باید فعال کنند']].map(([k, l, d]) => (
                        <button key={k} type="button" role="radio" aria-checked={s.twofa_mode === k} onClick={() => set('twofa_mode', k)} className={`text-right p-3.5 rounded-2xl border-2 duration-300 ${s.twofa_mode === k ? 'border-transparent' : 'glass-soft'}`}>
                            <b className="block text-sm text-slate-800 dark:text-white">{l}</b><span className="text-xs text-slate-500 dark:text-slate-400">{d}</span>
                        </button>
                    ))}
                </SlideGroup>
                <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
                    <span className={user.totp_enabled ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>{user.totp_enabled ? '✓ برای حساب شما فعال است' : 'برای حساب شما فعال نیست'}</span>
                    {s.twofa_mode !== 'off' && <button type="button" onClick={onOpenSecurity} className="glass-soft border px-3 py-1.5 rounded-lg font-semibold">مدیریت ۲FA حساب من</button>}
                </div>
                {s.twofa_mode === 'required_office' && s.office_without_2fa?.length > 0 && (
                    <p className="text-xs text-amber-700 dark:text-amber-400 mt-3">این کاربران هنوز فعال نکرده‌اند و در ورود بعدی مجبور به فعال‌سازی می‌شوند: {s.office_without_2fa.map(u => `${u.full_name} (${ROLE_LABELS[u.role] || u.role})`).join('، ')}</p>
                )}
            </Section>

            <Section title="تماس، پرداخت و دسترسی به شماره‌ها" desc="شماره تماس و اطلاعات واریز در صفحه کارفرما نشان داده می‌شود. هر کدام را خالی بگذارید، دیده نمی‌شود.">
                <div className="grid sm:grid-cols-2 gap-3">
                    {[['studio_phone', 'تلفن مجموعه', '02188776655'], ['pay_owner', 'نام صاحب حساب', ''], ['pay_card', 'شماره کارت', '6037 9911 2233 4455'], ['pay_iban', 'شماره شبا', 'IR...']].map(([k, l, ph]) => (
                        <label key={k} className="text-sm text-slate-700 dark:text-slate-300">{l}<input value={s[k] || ''} onChange={e => set(k, e.target.value)} placeholder={ph} dir={k === 'pay_owner' ? undefined : 'ltr'} className="mt-1 w-full glass-field border-2 p-2.5 rounded-xl" /></label>
                    ))}
                </div>
                <div className="mt-3 divide-y divide-violet-100 dark:divide-white/10">
                    <Toggle label="نام و موبایل مدیر پروژه در صفحه کارفرما دیده شود" checked={isOn(s.portal_manager)} onChange={v => set('portal_manager', v)} />
                    <Toggle label="همکاران یک رویداد شماره همدیگر را ببینند" checked={isOn(s.team_phones)} onChange={v => set('team_phones', v)} />
                </div>
            </Section>

            <Section title="اعلان پیامکی" desc="سرویس کاوه‌نگار پشتیبانی می‌شود. حالت «آزمایشی» پیامک‌ها را فقط در گزارش ثبت می‌کند (برای تست بدون هزینه).">
                <div className="grid sm:grid-cols-2 gap-3">
                    <label className="text-sm text-slate-700 dark:text-slate-300">سرویس‌دهنده
                        <select value={s.sms_provider} onChange={e => set('sms_provider', e.target.value)} className="mt-1 w-full glass-field border-2 p-2.5 rounded-xl">
                            <option value="none">غیرفعال</option><option value="kavenegar">کاوه‌نگار (Kavenegar)</option><option value="log">آزمایشی (بدون ارسال)</option>
                        </select>
                    </label>
                    <label className="text-sm text-slate-700 dark:text-slate-300">کلید API {s.sms_api_key_set && <span className="text-xs text-emerald-700 dark:text-emerald-400">(ذخیره‌شده — برای تغییر مقدار جدید وارد کنید)</span>}
                        <input type="password" autoComplete="off" value={s.sms_api_key} onChange={e => set('sms_api_key', e.target.value)} placeholder={s.sms_api_key_set ? 'بدون تغییر' : 'کلید را از پنل کاوه‌نگار کپی کنید'} className="mt-1 w-full glass-field border-2 p-2.5 rounded-xl" dir="ltr" />
                    </label>
                    <label className="text-sm text-slate-700 dark:text-slate-300">شماره خط ارسال (اختیاری)
                        <input value={s.sms_sender || ''} onChange={e => set('sms_sender', e.target.value)} className="mt-1 w-full glass-field border-2 p-2.5 rounded-xl" dir="ltr" />
                    </label>
                    <label className="text-sm text-slate-700 dark:text-slate-300">امضای انتهای پیامک
                        <input value={s.sms_signature || ''} onChange={e => set('sms_signature', e.target.value)} placeholder="مثلاً: آسوا استودیو" className="mt-1 w-full glass-field border-2 p-2.5 rounded-xl" />
                    </label>
                </div>
                <div className="mt-4 divide-y divide-violet-100 dark:divide-white/10">
                    {Object.entries(s.sms_events).map(([k, label]) => <Toggle key={k} label={label} checked={isOn(s['sms_on_' + k])} onChange={v => set('sms_on_' + k, v)} />)}
                </div>
                <div className="flex flex-wrap items-center gap-3 mt-3">
                    <label className="text-sm text-slate-700 dark:text-slate-300 flex items-center gap-2">ساعت ارسال یادآوری روز قبل
                        <select value={s.reminder_hour} onChange={e => set('reminder_hour', e.target.value)} className="glass-field border-2 p-1.5 rounded-lg">{Array.from({ length: 24 }).map((_, h) => <option key={h} value={String(h)}>{toPersianNum(h)}:۰۰</option>)}</select>
                    </label>
                    <button type="button" onClick={testSms} className="glass-soft border px-3 py-1.5 rounded-lg text-sm font-semibold">ارسال پیامک آزمایشی</button>
                    <button type="button" onClick={async () => setLog((await api('sms_log')) || [])} className="text-sm text-violet-700 dark:text-violet-300 underline">گزارش ارسال‌ها</button>
                </div>
                {!s.curl && <p className="text-xs text-red-600 mt-2">افزونه curl روی سرور فعال نیست؛ ارسال پیامک واقعی ممکن نیست.</p>}
                {log && (
                    <ul className="mt-4 max-h-64 overflow-y-auto custom-scroll text-xs space-y-1">
                        {log.length === 0 && <li className="text-slate-500">پیامکی ثبت نشده است.</li>}
                        {log.map(l => <li key={l.id} className="glass-soft border rounded-lg p-2 flex flex-wrap gap-2 justify-between"><span dir="ltr">{l.phone}</span><span className="flex-1 truncate text-slate-600 dark:text-slate-300">{l.message}</span><span className={l.status === 'sent' ? 'text-emerald-600' : l.status === 'failed' ? 'text-red-600' : 'text-amber-600'}>{{ sent: 'ارسال شد', failed: 'ناموفق', pending: 'در صف', sending: 'در حال ارسال' }[l.status]}{l.error ? ` — ${l.error}` : ''}</span></li>)}
                    </ul>
                )}
            </Section>

            <Section title="زمان‌بندی خودکار (Cron)" desc="یادآوری‌ها، اعلان وظایف عقب‌افتاده، ارسال پیامک‌های صف و پشتیبان‌گیری خودکار با اجرای دوره‌ای این فرمان انجام می‌شود. در cPanel ← Cron Jobs گزینه «Once Per Fifteen Minutes» را انتخاب و این فرمان را در کادر Command بچسبانید:">
                <code className="block glass-soft border rounded-xl p-3 text-xs break-all select-all" dir="ltr">{s.cron_command}</code>
                <button type="button" onClick={() => navigator.clipboard.writeText(s.cron_command).then(() => toast('فرمان کپی شد.', 'success'), () => toast('کپی نشد؛ متن را انتخاب و دستی کپی کنید.', 'warning'))} className="glass border px-4 py-2 rounded-xl text-sm font-semibold mt-2">کپی فرمان</button>
                <label className="text-sm text-slate-700 dark:text-slate-300 flex flex-wrap items-center gap-2 mt-4">بایگانی خودکار رویدادهای «پایان‌یافته»
                    <select value={String(s.archive_after_days ?? '0')} onChange={e => set('archive_after_days', e.target.value)} className="glass-field border-2 p-1.5 rounded-lg">
                        {[['0', 'غیرفعال'], ['1', '۱ روز بعد از پایان'], ['7', '۷ روز بعد از پایان'], ['30', '۳۰ روز بعد از پایان'], ['90', '۹۰ روز بعد از پایان']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                </label>
                <p className="text-sm mt-3 text-slate-600 dark:text-slate-300">آخرین اجرا: {s.cron_last_run ? <bdi>{toJalaliDateTime(s.cron_last_run)}</bdi> : <b className="text-amber-700 dark:text-amber-400">هنوز اجرا نشده است</b>}</p>
            </Section>

            <Section title="پشتیبان‌گیری و بازیابی" desc="هر نسخه شامل همه داده‌ها، پیوست‌ها و تصاویر است. نسخه‌ها روی همین هاست‌اند؛ هر چند وقت یک نسخه را دانلود و جای دیگری نگه دارید.">
                <div className="flex flex-wrap items-center gap-4 mb-4">
                    <Toggle label="پشتیبان خودکار روزانه (با Cron)" checked={isOn(s.backup_auto)} onChange={v => set('backup_auto', v)} />
                    <Toggle label="شامل فایل‌های پیوست و تصاویر (فضای بیشتری می‌گیرد)" checked={isOn(s.backup_files)} onChange={v => set('backup_files', v)} />
                    <label className="text-sm text-slate-700 dark:text-slate-300 flex items-center gap-2">تعداد نسخه نگه‌داشته‌شده
                        <select value={s.backup_keep} onChange={e => set('backup_keep', e.target.value)} className="glass-field border-2 p-1.5 rounded-lg">{[3, 7, 14, 30].map(n => <option key={n} value={String(n)}>{toPersianNum(n)}</option>)}</select>
                    </label>
                    <button type="button" onClick={makeBackup} className="btn-grad px-4 py-2 rounded-xl font-semibold text-sm">ساخت نسخه پشتیبان الان</button>
                </div>
                <ul className="space-y-2">
                    {backups.length === 0 && <li className="text-sm text-slate-500">هنوز نسخه پشتیبانی ساخته نشده است.</li>}
                    {backups.map(b => (
                        <li key={b.name} className="glass-soft border rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                            <span><bdi>{toJalaliDateTime(b.created_at)}</bdi> · {fileSize(b.size)}{!b.has_files && ' · فقط دیتابیس (قالب قدیمی)'}</span>
                            <span className="flex gap-2"><a href={apiUrl('backup_download', { name: b.name })} className="glass border px-3 py-1.5 rounded-lg font-semibold inline-flex items-center gap-1"><Icons.Download /> دانلود</a><button type="button" onClick={() => restoreBackup(b)} className="glass border px-3 py-1.5 rounded-lg font-semibold">بازیابی</button><button type="button" onClick={() => delBackup(b)} className="p-2 text-red-500" aria-label="حذف نسخه پشتیبان"><Icons.Trash /></button></span>
                        </li>
                    ))}
                </ul>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-3 leading-relaxed">برای بازیابی نسخه‌ای که قبلاً دانلود کرده‌اید، فایل را با همان نام در این پوشه هاست بگذارید تا در فهرست بالا دیده شود: <bdi dir="ltr" className="break-all">{s.backup_dir}</bdi></p>
            </Section>
        </div>
    );
}

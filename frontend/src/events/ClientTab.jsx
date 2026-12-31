import React, { useEffect, useState } from 'react';
import { api, apiUrl } from '../lib/api';
import { toast, formDialog } from '../lib/ui';
import { toPersianNum, toJalaliDateTime, fileSize, isOn, safeJson } from '../lib/utils';
import Thread from '../components/Thread';
import { PortalPanel } from './EventExtras';

const card = 'glass rounded-3xl border p-5 sm:p-6';

/** تب «کارفرما»: لینک صفحه رویداد، خبر دادن، گفتگو و فایل‌های مشترک */
export default function ClientTab({ ev, fin, org, reload, onOpenFiles }) {
    const [t, setT] = useState(null);
    const [body, setBody] = useState('');
    const [busy, setBusy] = useState(false);
    const load = async () => { const r = await api('portal_thread', null, { event_id: ev.id }); if (r) setT(r); return r; };
    useEffect(() => { load().then(r => { if (r && r.messages.some(m => isOn(m.from_client) && !m.seen_at)) reload(); }); }, [ev.id]);

    const editPhone = async () => {
        const contacts = safeJson(org?.contacts, []).filter(c => c && c.phone);
        const guess = ev.contact_phone || (contacts.find(c => c.name === ev.contact_name) || contacts[0])?.phone || '';
        const v = await formDialog({ title: 'موبایل کارفرما', message: 'لینک صفحه و خبرهای رویداد به این شماره پیامک می‌شود.', fields: [{ name: 'contact_phone', label: 'شماره موبایل', value: guess, placeholder: '09121234567' }], confirmText: 'ذخیره' });
        if (v && await api('portal_settings', { event_id: ev.id, ...v })) { toast('ذخیره شد.'); reload(); }
    };
    const sendLink = async () => {
        const v = await formDialog({ title: 'پیامک لینک به کارفرما', message: `به ${toPersianNum(ev.contact_phone)} فرستاده می‌شود. لینک خودش به آخر متن اضافه می‌شود.`, fields: [{ name: 'text', label: 'متن', type: 'textarea', value: `صفحه رویداد «${ev.title}» آماده است. پیش‌فاکتور، برنامه و فایل‌ها را اینجا ببینید:` }], confirmText: 'ارسال پیامک' });
        if (v && await api('portal_send_link', { event_id: ev.id, ...v })) toast('پیامک در صف ارسال قرار گرفت.');
    };
    const reply = async (e) => {
        e.preventDefault();
        if (!body.trim()) return;
        setBusy(true);
        const r = await api('portal_reply', { event_id: ev.id, body: body.trim() });
        setBusy(false);
        if (r) { setBody(''); toast(r.sms ? 'پاسخ ثبت و به کارفرما پیامک شد.' : 'پاسخ در صفحه کارفرما ثبت شد (پیامک خبر فرستاده نشد).'); load(); }
    };
    return (
        <div className="fade-in grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="space-y-5">
                <PortalPanel ev={ev} fin={fin} reload={reload} />
                <section className={card} aria-labelledby="ct-h">
                    <h2 id="ct-h" className="font-bold text-lg text-slate-800 dark:text-white mb-3">خبر دادن به کارفرما</h2>
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="text-slate-700 dark:text-slate-200">موبایل: <b><bdi dir="ltr">{ev.contact_phone ? toPersianNum(ev.contact_phone) : 'ثبت نشده'}</bdi></b></span>
                        <button type="button" onClick={editPhone} className="glass-soft border px-3 py-1.5 rounded-lg font-semibold">{ev.contact_phone ? 'تغییر' : 'ثبت شماره'}</button>
                        {ev.portal_token && ev.contact_phone && <button type="button" onClick={sendLink} className="btn-grad px-3 py-1.5 rounded-lg font-semibold">پیامک لینک</button>}
                    </div>
                    {t && <p className="text-xs text-slate-500 dark:text-slate-400 mt-3 leading-relaxed">{t.sms ? 'خبر خودکار روشن است: تغییر پیش‌فاکتور، تغییر زمان یا مکان، سررسید قسط و پاسخ پیام به کارفرما پیامک می‌شود.' : 'خبر خودکار خاموش است. مدیر کل می‌تواند آن را در «تنظیمات ← اعلان پیامکی» روشن کند.'}</p>}
                    <label className="flex items-start gap-2 text-sm mt-4 text-slate-700 dark:text-slate-200"><input type="checkbox" checked={isOn(ev.portal_guests)} onChange={async e => { if (await api('portal_settings', { event_id: ev.id, portal_guests: e.target.checked })) reload(); }} className="w-5 h-5 accent-violet-600 shrink-0" /> نام مهمانان و پاسخ دعوتشان در صفحه کارفرما دیده شود (بدون شماره تلفن). آمار مهمانان همیشه دیده می‌شود.</label>
                </section>
            </div>
            <div className="space-y-5">
                <section className={card} aria-labelledby="msg-h">
                    <h2 id="msg-h" className="font-bold text-lg text-slate-800 dark:text-white mb-3">گفتگو با کارفرما</h2>
                    {!t ? <p className="text-sm text-slate-500 pulse-text py-4">در حال بارگذاری...</p> : <>
                        {t.messages.length === 0 ? <p className="text-sm text-slate-500 py-3">پیامی نیست. کارفرما می‌تواند از صفحه خودش سوال بپرسد یا تغییر بخواهد.</p> : <Thread messages={t.messages} side="team" />}
                        {ev.portal_token ? (
                            <form onSubmit={reply} className="mt-3 flex gap-2">
                                <textarea rows={2} aria-label="پاسخ به کارفرما" value={body} onChange={e => setBody(e.target.value)} placeholder="پاسخ یا پیام برای کارفرما..." className="flex-1 glass-field border-2 rounded-xl p-2.5 text-sm" />
                                <button type="submit" disabled={busy || !body.trim()} className="btn-grad px-4 rounded-xl font-semibold text-sm disabled:opacity-50">ارسال</button>
                            </form>
                        ) : <p className="text-sm text-slate-500 mt-3">برای گفتگو ابتدا لینک پورتال را بسازید.</p>}
                    </>}
                </section>
                <section className={card} aria-labelledby="sf-h">
                    <h2 id="sf-h" className="font-bold text-lg text-slate-800 dark:text-white mb-1">فایل‌های مشترک</h2>
                    <p className="text-sm text-slate-500 dark:text-slate-400 mb-3">برای نشان دادن پوستر، قرارداد یا عکس به کارفرما، در <button type="button" onClick={onOpenFiles} className="underline font-semibold">فایل‌ها و یادداشت‌ها</button> دکمه «نمایش به کارفرما» را بزنید.</p>
                    <ul className="space-y-2">
                        {t && t.files.length === 0 && <li className="text-sm text-slate-500">فایل مشترکی نیست.</li>}
                        {t && t.files.map(a => <li key={a.id} className="glass-soft border rounded-xl p-3 text-sm"><a href={apiUrl('download_attachment', { id: a.id })} className="font-semibold text-violet-700 dark:text-violet-300 hover:underline break-all">{a.orig_name}</a><p className="text-[11px] text-slate-500">{isOn(a.from_client) ? `از ${a.uploaded_by}` : 'از طرف شما'} · {fileSize(a.size)} · <bdi>{toJalaliDateTime(a.created_at)}</bdi></p></li>)}
                    </ul>
                </section>
            </div>
        </div>
    );
}

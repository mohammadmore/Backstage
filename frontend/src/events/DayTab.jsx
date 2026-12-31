import React from 'react';
import { api } from '../lib/api';
import { toast, confirmDialog, formDialog } from '../lib/ui';
import { toPersianNum, toJalaliDateTime, isOn, dayTime, hm } from '../lib/utils';
import { Icons } from '../components/Icons';
import { ProgramList, EquipmentList, PhoneLink } from '../components/EventDay';

const card = 'glass rounded-3xl border p-5 sm:p-6';
const toInput = (s) => (s ? String(s).slice(0, 16).replace(' ', 'T') : '');
const Head = ({ id, title, desc, children }) => (
    <div className="flex flex-wrap justify-between items-start gap-3 mb-4">
        <div><h2 id={id} className="font-bold text-lg text-slate-800 dark:text-white">{title}</h2>{desc && <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">{desc}</p>}</div>
        <span className="flex flex-wrap gap-2">{children}</span>
    </div>
);
const mini = 'p-1.5 text-slate-500';

/** تب «روز رویداد»: برنامه دقیقه‌به‌دقیقه، حضور نیروها و تجهیزات */
export default function DayTab({ data, assignable, canEdit, isTpl, currentUserId, reload }) {
    const ev = data.event;
    const start = ev.start_date;
    const needStart = () => { if (start) return false; toast('ابتدا تاریخ شروع رویداد را در «ویرایش اطلاعات» ثبت کنید.', 'warning'); return true; };
    const people = (id) => [{ value: '', label: '(بدون مسئول)' }, ...assignable.map(s => ({ value: String(s.id), label: s.full_name })), ...(id && !assignable.some(s => s.id == id) ? [{ value: String(id), label: '(همکار فعلی)' }] : [])];

    const editProgram = async (p = null) => {
        if (!p && needStart()) return;
        const last = data.program[data.program.length - 1];
        const v = await formDialog({
            title: p ? 'ویرایش بخش برنامه' : 'افزودن به برنامه',
            fields: [
                { name: 'title', label: 'عنوان', required: true, value: p?.title || '', placeholder: 'مثلاً: ورود مهمانان، پخش سرود، سخنرانی' },
                ...(start ? [{ name: 'starts_at', label: 'زمان شروع', type: 'datetime', required: true, value: toInput(p ? p.starts_at : last?.starts_at || start) }] : []),
                { name: 'duration_min', label: 'مدت (دقیقه، اختیاری)', type: 'number', value: p?.duration_min ?? '' },
                { name: 'owner_id', label: 'مسئول', type: 'select', value: p?.owner_id ? String(p.owner_id) : '', options: people(p?.owner_id) },
                { name: 'place', label: 'محل (اختیاری)', value: p?.place || '' },
                { name: 'note', label: 'توضیح برای تیم', type: 'textarea', value: p?.note || '' },
                { name: 'client_visible', label: 'کارفرما', type: 'checkbox', value: p ? isOn(p.client_visible) : false, hint: 'در صفحه کارفرما هم دیده شود' },
            ],
            confirmText: p ? 'ذخیره' : 'افزودن',
        });
        if (v && await api('save_program', { event_id: ev.id, id: p?.id, ...v, owner_id: v.owner_id || null, duration_min: v.duration_min || null })) { toast('برنامه ذخیره شد.'); reload(); }
    };
    const shift = async (p) => {
        const v = await formDialog({ title: 'جابجایی برنامه', message: `«${p.title}» و همه بخش‌های انجام‌نشده بعد از آن جابجا می‌شوند و مسئول‌ها خبردار می‌شوند.`, fields: [
            { name: 'dir', label: 'جهت', type: 'select', value: '1', options: [{ value: '1', label: 'عقب بیفتد (دیرتر)' }, { value: '-1', label: 'جلو بیاید (زودتر)' }] },
            { name: 'minutes', label: 'چند دقیقه؟', type: 'number', required: true, value: '15' },
        ], confirmText: 'جابجا کن' });
        if (!v) return;
        const r = await api('shift_program', { id: p.id, minutes: Number(v.minutes) * Number(v.dir) });
        if (r) { toast(`${toPersianNum(r.moved)} بخش جابجا شد.`); reload(); }
    };
    const del = async (action, item, label) => { if (await confirmDialog({ title: 'حذف', message: `«${label}» حذف شود؟`, confirmText: 'حذف', danger: true }) && await api(action, { id: item.id })) reload(); };

    const editEquipment = async (e = null) => {
        const v = await formDialog({ title: e ? 'ویرایش وسیله' : 'افزودن وسیله', fields: [
            { name: 'name', label: 'نام وسیله', required: true, value: e?.name || '', placeholder: 'مثلاً: بی‌سیم، میز پذیرش، کابل برق' },
            { name: 'qty', label: 'تعداد', type: 'number', required: true, value: String(e?.qty || 1) },
            { name: 'note', label: 'توضیح (اختیاری)', value: e?.note || '' },
        ], confirmText: e ? 'ذخیره' : 'افزودن' });
        if (v && await api('save_equipment', { event_id: ev.id, id: e?.id, ...v })) reload();
    };

    // همه کسانی که در رویداد کاری دارند، حتی اگر هنوز ساعت حضور نگرفته باشند
    const ids = [...new Set([...data.members.map(m => m.user_id), ...data.tasks.map(t => t.assignee_id), ...data.program.map(p => p.owner_id)].filter(Boolean).map(Number))];
    const crew = ids.map(id => { const m = data.members.find(x => x.user_id == id); const s = assignable.find(x => x.id == id); return { id, name: m?.full_name || s?.full_name || 'همکار حذف‌شده', phone: m?.phone || s?.phone, m, known: !!(m || s) }; })
        .sort((a, b) => String(a.m?.call_at || '9').localeCompare(String(b.m?.call_at || '9')));
    const arrived = crew.filter(c => c.m?.arrived_at).length;
    const setCall = async (c = null) => {
        if (needStart()) return;
        const v = await formDialog({ title: 'ساعت حضور', message: c ? `«${c.name}»` : '', fields: [
            ...(c ? [] : [{ name: 'user_id', label: 'همکار', type: 'select', required: true, value: '', options: [{ value: '', label: '(انتخاب کنید)' }, ...assignable.filter(s => !ids.includes(Number(s.id))).map(s => ({ value: String(s.id), label: s.full_name }))] }]),
            { name: 'call_at', label: 'زمان حضور در محل', type: 'datetime', required: true, value: toInput(c?.m?.call_at || start) },
            { name: 'note', label: 'توضیح (اختیاری)', value: c?.m?.note || '', placeholder: 'مثلاً: درِ پشتی سالن' },
        ], confirmText: 'ثبت و خبر دادن' });
        if (v && await api('save_member', { event_id: ev.id, user_id: c ? c.id : Number(v.user_id), call_at: v.call_at, note: v.note })) { toast('ساعت حضور ثبت شد.'); reload(); }
    };
    const callAll = async () => {
        if (needStart()) return;
        const v = await formDialog({ title: 'ساعت حضور برای همه', message: `برای ${toPersianNum(crew.filter(c => c.known).length)} نفرِ همین فهرست یک ساعت ثبت می‌شود.`, fields: [{ name: 'call_at', label: 'زمان حضور در محل', type: 'datetime', required: true, value: toInput(start) }, { name: 'note', label: 'توضیح (اختیاری)' }], confirmText: 'ثبت و خبر دادن' });
        if (!v) return;
        let n = 0;
        for (const c of crew.filter(x => x.known)) if (await api('save_member', { event_id: ev.id, user_id: c.id, ...v })) n++;
        toast(`ساعت حضور ${toPersianNum(n)} نفر ثبت شد.`); reload();
    };
    const arrive = async (c) => { if (await api('member_arrive', { event_id: ev.id, user_id: c.id, undo: !!c.m?.arrived_at })) reload(); };

    return (
        <div className="fade-in grid grid-cols-1 lg:grid-cols-2 gap-5">
            <section className={`${card} lg:row-span-2`} aria-labelledby="prog-h">
                <Head id="prog-h" title="برنامه روز رویداد" desc={isTpl ? 'زمان‌ها در رویداد تازه نسبت به شروع آن حساب می‌شوند.' : 'با تغییر تاریخ رویداد، زمان‌ها خودشان جابجا می‌شوند.'}>
                    {canEdit && !isTpl && <button type="button" onClick={() => editProgram()} className="btn-grad px-4 py-2 rounded-xl font-semibold text-sm">+ بخش تازه</button>}
                </Head>
                {data.program.length === 0 ? <p className="text-sm text-slate-500 text-center py-6">هنوز برنامه‌ای نوشته نشده است. ترتیب ورود مهمانان، سخنرانی‌ها، پذیرایی و اجراها را با ساعت و مسئول وارد کنید؛ همه تیم آن را در گوشی می‌بینند.</p>
                    : <ProgramList rows={data.program} eventStart={start} userId={currentUserId} canManage={canEdit && !isTpl} onChanged={reload} actions={canEdit ? p => (
                        <span className="flex items-center">
                            {p.starts_at && !p.done_at && <button type="button" onClick={() => shift(p)} className="px-2 py-1.5 text-xs font-semibold text-violet-700 dark:text-violet-300">جابجایی</button>}
                            <button type="button" onClick={() => editProgram(p)} className={mini} aria-label={`ویرایش ${p.title}`}><Icons.Edit /></button>
                            <button type="button" onClick={() => del('delete_program', p, p.title)} className="p-1.5 text-red-500" aria-label={`حذف ${p.title}`}><Icons.Trash /></button>
                        </span>) : null} />}
            </section>

            {!isTpl && (
                <section className={card} aria-labelledby="crew-h">
                    <Head id="crew-h" title="حضور نیروها" desc={crew.length ? `${toPersianNum(arrived)} نفر از ${toPersianNum(crew.length)} نفر رسیده‌اند` : ''}>
                        {canEdit && crew.length > 0 && <button type="button" onClick={callAll} className="btn-grad px-3 py-2 rounded-xl font-semibold text-sm">ساعت حضور همه</button>}
                        {canEdit && <button type="button" onClick={() => setCall()} className="glass-soft border px-3 py-2 rounded-xl font-semibold text-sm">+ نفر دیگر</button>}
                    </Head>
                    <ul className="space-y-2">
                        {crew.length === 0 && <li className="text-sm text-slate-500 text-center py-4">هنوز کسی در این رویداد کاری ندارد.</li>}
                        {crew.map(c => (
                            <li key={c.id} className="glass-soft border rounded-xl p-3 flex flex-wrap items-center gap-3 text-sm">
                                <div className="flex-1 min-w-[9rem]"><b className="text-slate-800 dark:text-white">{toPersianNum(c.name)}</b> <PhoneLink phone={c.phone} className="text-xs mr-1" />
                                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{c.m?.call_at ? `حضور: ${dayTime(c.m.call_at, start)}` : 'ساعت حضور ثبت نشده'}{c.m?.note && ` · ${toPersianNum(c.m.note)}`}</div></div>
                                {canEdit && c.known && <button type="button" onClick={() => setCall(c)} className="glass border px-3 py-1.5 rounded-lg text-xs font-semibold">ساعت</button>}
                                {canEdit ? <button type="button" onClick={() => arrive(c)} aria-pressed={!!c.m?.arrived_at} title={c.m?.arrived_at ? toJalaliDateTime(c.m.arrived_at) : ''} className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${c.m?.arrived_at ? 'bg-green-600 text-white border-transparent' : 'glass'}`}>{c.m?.arrived_at ? `✓ رسید ${hm(c.m.arrived_at)}` : 'رسید'}</button>
                                    : c.m?.arrived_at && <span className="text-xs text-green-700 dark:text-green-400">✓ رسید {hm(c.m.arrived_at)}</span>}
                            </li>
                        ))}
                    </ul>
                </section>
            )}

            <section className={card} aria-labelledby="eq-h">
                <Head id="eq-h" title="تجهیزات" desc="چه چیزی از انبار رفته و چه چیزی برگشته است.">
                    {canEdit && <button type="button" onClick={() => editEquipment()} className="btn-grad px-4 py-2 rounded-xl font-semibold text-sm">+ وسیله</button>}
                </Head>
                {data.equipment.length === 0 ? <p className="text-sm text-slate-500 text-center py-4">وسیله‌ای ثبت نشده است.</p>
                    : <EquipmentList rows={data.equipment} canMove={canEdit && !isTpl} onChanged={reload} actions={canEdit ? e => <span className="flex"><button type="button" onClick={() => editEquipment(e)} className={mini} aria-label={`ویرایش ${e.name}`}><Icons.Edit /></button><button type="button" onClick={() => del('delete_equipment', e, e.name)} className="p-1.5 text-red-500" aria-label={`حذف ${e.name}`}><Icons.Trash /></button></span> : null} />}
            </section>
        </div>
    );
}

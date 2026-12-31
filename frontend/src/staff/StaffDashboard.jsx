import React, { useState, useEffect } from 'react';
import { Fade, SlideGroup } from '../lib/motion';
import { api, apiUpload } from '../lib/api';
import { apiQueued, usePending } from '../lib/offline';
import { toPersianNum, toJalaliDateTime, isOn, parseDate, detectPhase, isEventOver, TIMINGS, isOverdue, dueLabel, isToday, dayTime, formatMoney } from '../lib/utils';
import { navigate } from '../lib/router';
import VenueAddress from '../components/VenueAddress';
import { TaskExtrasModal } from '../components/ExtrasPanel';
import { toast, formDialog } from '../lib/ui';
import { Icons } from '../components/Icons';
import NotificationPanel from '../components/NotificationPanel';
import { ProgramList, EquipmentList, PhoneLink } from '../components/EventDay';
import MyProfile from './MyProfile';

const loadPref = () => { try { return localStorage.getItem('evm_staff_pending') !== '0'; } catch (e) { return true; } };

/** کارهای در صف آفلاین روی آخرین اطلاعات سرور نشانده می‌شود تا صفحه همان چیزی را نشان دهد که همکار ثبت کرده است */
const applyPending = (groups, pending) => {
    const patch = {};
    pending.filter(p => p.action === 'update_task').forEach(p => { const { task_id, ...rest } = p.body; patch[task_id] = { ...patch[task_id], ...rest, queued: true }; });
    if (!Object.keys(patch).length) return groups;
    const doneOf = (id, v) => (patch[id] && patch[id].is_done !== undefined ? patch[id].is_done : v);
    return groups.map(g => ({ ...g, tasks: g.tasks.map(t => ({ ...t, ...patch[t.id], dep_done: t.depends_on_id ? doneOf(t.depends_on_id, t.dep_done) : t.dep_done })) }));
};
const VIEWS = [['today', 'امروز'], ['all', 'همه کارها'], ['me', 'من']];

// =====================================
// داشبورد کارمندان
// =====================================
// embedded: داخل پنل کاربر دفتری (بدون سربرگ جدا)
export default function StaffDashboard({ user, onLogout, onChangePassword, onSecurity, theme, onToggleTheme, embedded = false }) {
    const [rawGroups, setGroups] = useState([]);
    const pending = usePending();
    const groups = applyPending(rawGroups, pending);
    const [view, setView] = useState('');
    const [openInfo, setOpenInfo] = useState({}); // `${eventId}:program` و ... باز یا بسته
    const [loading, setLoading] = useState(true);
    const [staffList, setStaffList] = useState([]);
    const [notifs, setNotifs] = useState([]);
    const [onlyPending, setOnlyPending] = useState(loadPref);
    const [showPast, setShowPast] = useState(false);
    const [highlight, setHighlight] = useState(null);
    const [extras, setExtras] = useState(null); // {eventId, task}
    const canDelegate = isOn(user.can_delegate);

    const loadTasks = async () => { const res = await api('get_my_tasks'); if (res) setGroups(res); setLoading(false); };
    const loadStaff = async () => { const res = await api('get_colleagues'); if (res) setStaffList(res); };
    const fetchNotifs = async () => { const res = await api('get_notifications', null, {}, { silent: true }); if (res) setNotifs(res); };

    useEffect(() => {
        loadTasks();
        if (canDelegate) loadStaff();
        window.addEventListener('evm-synced', loadTasks);
        const off = () => window.removeEventListener('evm-synced', loadTasks);
        if (embedded) return off;
        fetchNotifs();
        const intv = setInterval(() => { if (!document.hidden) fetchNotifs(); }, 15000);
        return () => { clearInterval(intv); off(); };
    }, []);
    useEffect(() => { try { localStorage.setItem('evm_staff_pending', onlyPending ? '1' : '0'); } catch (e) { /* */ } }, [onlyPending]);

    // فهرست مهمانان رویدادهای نزدیک از قبل در گوشی ذخیره می‌شود تا پذیرش بدون اینترنت هم ممکن باشد
    const nearIds = rawGroups.filter(g => { const s = parseDate(g.event.start_date)?.getTime(); return s && s - Date.now() < 36 * 3600e3 && Date.now() - s < 24 * 3600e3; }).map(g => g.event.id).join(',');
    useEffect(() => { if (nearIds) nearIds.split(',').forEach(id => api('get_guests', null, { event_id: id }, { silent: true })); }, [nearIds]);

    const isLockedTask = (t) => !!t.depends_on_id && !isOn(t.dep_done) && !isOn(t.is_done);

    const toggleTask = async (task) => {
        const done = isOn(task.is_done);
        if (!done && isLockedTask(task)) return toast(`این تسک قفل است؛ ابتدا «${task.dep_title}» باید انجام شود.`, 'warning');
        const res = await apiQueued('update_task', { task_id: task.id, is_done: !done }, { key: `done-${task.id}`, label: task.title });
        if (res && res.queued) return toast('بدون اینترنت ذخیره شد و پس از وصل شدن فرستاده می‌شود.', 'info');
        if (res) toast(done ? 'وظیفه به حالت انجام‌نشده برگشت.' : 'وظیفه انجام شد. خسته نباشید!');
        loadTasks();
    };
    const reportIssue = async (task) => {
        if (isOn(task.has_issue)) {
            if (await apiQueued('update_task', { task_id: task.id, has_issue: false }, { key: `issue-${task.id}`, label: task.title })) toast('مانع برطرف شد.');
        } else {
            const v = await formDialog({ title: 'گزارش مشکل', message: `وظیفه: «${task.title}»\nمدیریت بلافاصله مطلع می‌شود.`, fields: [{ name: 'note', label: 'شرح مشکل', type: 'textarea', required: true }, { name: 'photo', label: 'عکس (اختیاری)', type: 'file', accept: 'image/*' }], confirmText: 'ارسال گزارش', danger: true });
            if (!v) return;
            const res = await apiQueued('update_task', { task_id: task.id, has_issue: true, issue_note: v.note }, { key: `issue-${task.id}`, label: task.title });
            if (res && res.queued) return toast(`گزارش ذخیره شد و پس از وصل شدن اینترنت فرستاده می‌شود.${v.photo ? ' عکس را بعد از وصل شدن از دکمه 📎 بفرستید.' : ''}`, 'info', 7000);
            if (res) toast(!v.photo || await apiUpload('upload_attachment', { event_id: task.event_id, task_id: task.id }, v.photo) ? 'گزارش مشکل برای مدیریت ارسال شد.' : 'گزارش فرستاده شد ولی عکس نرسید؛ آن را از دکمه 📎 بفرستید.');
        }
        loadTasks();
    };
    const requestDelegation = async (task) => {
        if (staffList.length === 0) return toast('همکار دیگری برای واگذاری وجود ندارد.', 'warning');
        const v = await formDialog({
            title: 'درخواست واگذاری وظیفه',
            message: `«${task.title}»\nپس از ثبت، مدیریت باید این انتقال را تایید کند.`,
            fields: [{ name: 'to', label: 'همکار جایگزین', type: 'select', value: '', required: true, options: [{ value: '', label: '(انتخاب کنید)' }, ...staffList.map(s => ({ value: String(s.id), label: s.full_name + (isOn(s.is_shadow) ? ' (📞)' : '') }))] }],
            confirmText: 'ارسال درخواست',
        });
        if (!v) return;
        if (await api('request_delegation', { task_id: task.id, to_user_id: Number(v.to) })) toast('درخواست واگذاری برای مدیریت ارسال شد.');
        loadTasks();
    };

    const acceptAll = async (g) => { const r = await api('respond_task', { event_id: g.event.id }); if (r) { toast('ممنون! به مدیر نشان داده می‌شود که کارها را پذیرفته‌اید.'); loadTasks(); } };
    const respond = async (task, accept) => {
        let note;
        if (!accept) {
            const v = await formDialog({ title: 'نمی‌توانم انجام دهم', message: `«${task.title}»\nمدیر خبردار می‌شود تا کس دیگری را انتخاب کند.`, fields: [{ name: 'note', label: 'دلیل', required: true }], confirmText: 'ارسال' });
            if (!v) return;
            note = v.note;
        }
        if (await api('respond_task', { task_id: task.id, accept, note })) { toast(accept ? 'پذیرفته شد.' : 'به مدیر خبر داده شد. تا تغییر متصدی، کار در فهرست شما می‌ماند.', 'success', 5000); loadTasks(); }
    };
    const arrive = async (g, undo) => { if (await api('member_arrive', { event_id: g.event.id, undo })) { toast(undo ? 'حضور لغو شد.' : 'حضور شما ثبت شد.'); loadTasks(); } };

    const markRead = async (id) => { await api('mark_notif_read', { id }); fetchNotifs(); };
    const markAll = async () => { await api('mark_all_notifs_read', {}); fetchNotifs(); };
    const openEvent = (evId) => {
        loadTasks();
        setView('all');
        const past = groups.find(g => g.event.id == evId && isPast(g));
        if (past) setShowPast(true);
        setTimeout(() => {
            const el = document.getElementById(`event-${evId}`);
            if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); setHighlight(evId); setTimeout(() => setHighlight(null), 2000); }
            else toast('وظیفه‌ای از این رویداد به شما محول نیست.', 'info');
        }, 100);
    };

    const isPast = (g) => isEventOver(g.event);
    const byDate = (a, b) => (parseDate(a.event.start_date)?.getTime() ?? Infinity) - (parseDate(b.event.start_date)?.getTime() ?? Infinity);
    const current = groups.filter(g => !isPast(g)).sort(byDate);
    const past = groups.filter(isPast).sort((a, b) => byDate(b, a));
    // امروز: عقب‌افتاده، موعد امروز، کارهای بی‌موعد رویداد امروز، بخش‌های برنامه و ساعت حضور امروز
    const today = current.map(g => {
        const s = parseDate(g.event.start_date), e = parseDate(g.event.end_date) || s;
        const eventDay = !!s && (isToday(g.event.start_date) || (s <= new Date() && e >= new Date()));
        return { ...g, eventDay, tasks: g.tasks.filter(t => !isOn(t.is_done) && (isOverdue(t) || isToday(t.due_at) || (!t.due_at && eventDay))), mine: g.program.filter(p => p.owner_id == user.id && isToday(p.starts_at)), callToday: !!g.call && isToday(g.call.call_at) };
    }).filter(g => g.eventDay || g.tasks.length || g.mine.length || g.callToday);
    const todayCount = today.reduce((n, g) => n + g.tasks.length + g.mine.filter(p => !p.done_at).length, 0);
    const nextTask = current.flatMap(g => g.tasks).filter(t => !isOn(t.is_done) && t.due_at).sort((a, b) => parseDate(a.due_at) - parseDate(b.due_at))[0];
    const shownView = view || (today.length ? 'today' : 'all');
    const remainingCount = current.reduce((n, g) => n + g.tasks.filter(t => !isOn(t.is_done)).length, 0);

    const renderTask = (t) => {
        const done = isOn(t.is_done);
        const hasIssue = isOn(t.has_issue);
        const locked = isLockedTask(t);
        const pendingDeleg = Number(t.pending_delegation) > 0;
        return (
            <li key={t.id} className={`p-4 rounded-2xl border-2 ${locked ? 'glass-soft gray-chain-locked' : hasIssue ? 'bg-red-50 dark:bg-red-900/20 border-red-300' : done ? 'bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-900' : 'glass'}`}>
                <div className="flex gap-3 items-start">
                    <button type="button" disabled={locked} onClick={() => toggleTask(t)} aria-pressed={done} aria-label={done ? `برگرداندن «${t.title}» به انجام‌نشده` : `علامت انجام‌شده برای «${t.title}»`} className={`w-12 h-12 shrink-0 rounded-xl border-2 flex items-center justify-center transition-colors disabled:cursor-not-allowed ${done ? 'bg-green-500 border-green-600 text-white' : locked ? 'bg-slate-200 dark:bg-slate-700 border-slate-300 dark:border-white/10 text-slate-500' : 'border-indigo-200 dark:border-indigo-700 text-indigo-500 hover:bg-violet-600 hover:text-white bg-grad-soft'}`}>{locked ? <Icons.Lock /> : <Icons.Check />}</button>
                    <div className="flex-1 min-w-0">
                        <div className={`font-semibold leading-relaxed ${done ? 'line-through text-slate-500' : 'text-slate-800 dark:text-white'}`}>{toPersianNum(t.title)}</div>
                        <div className="flex flex-wrap gap-1.5 mt-1.5">
                            {t.service_name && <span className="text-xs text-slate-600 dark:text-slate-300 px-2 py-0.5 rounded-md border glass-soft">{toPersianNum(t.service_name.split(' - ')[0])}</span>}
                            {t.role_tag && <span className="text-xs text-indigo-700 dark:text-indigo-300 px-2 py-0.5 rounded-md border border-indigo-200 dark:border-indigo-700/50 bg-grad-soft">@{toPersianNum(t.role_tag)}</span>}
                            {locked && <span className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/40 px-2 py-0.5 rounded-md border border-amber-200 dark:border-amber-800 inline-flex items-center gap-1"><Icons.Lock /> منتظر: {toPersianNum(t.dep_title)}</span>}
                            {t.queued && <span className="text-xs text-sky-800 dark:text-sky-200 bg-sky-50 dark:bg-sky-900/40 px-2 py-0.5 rounded-md border border-sky-200 dark:border-sky-800">⏳ در صف ارسال</span>}
                            {t.accept_state === 'declined' && !done && <span className="text-xs text-red-700 dark:text-red-300 px-2 py-0.5 rounded-md border border-red-200">اعلام کرده‌اید نمی‌توانید</span>}
                            {pendingDeleg && <span className="text-xs text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-900/30 px-2 py-0.5 rounded-md border border-blue-200">در انتظار تایید واگذاری</span>}
                            {t.due_at && !done && <span className={`text-xs px-2 py-0.5 rounded-md border inline-flex items-center gap-1 ${isOverdue(t) ? 'text-red-700 bg-red-50 border-red-300 dark:bg-red-900/30 dark:text-red-300 font-semibold' : 'text-slate-600 dark:text-slate-300 glass-soft'}`} title={toJalaliDateTime(t.due_at)}><Icons.Clock /> {isOverdue(t) ? 'عقب‌افتاده: ' : 'موعد: '}{dueLabel(t.due_at)}</span>}
                            <button type="button" onClick={() => setExtras({ eventId: t.event_id, task: t })} className="text-xs px-2 py-0.5 rounded-md border glass-soft text-slate-600 dark:text-slate-300" aria-label={`فایل‌ها و یادداشت‌های «${t.title}»`}>📎 {toPersianNum(Number(t.attach_count) || 0)} · 💬 {toPersianNum(Number(t.note_count) || 0)}</button>
                        </div>
                        {hasIssue && <div className="text-xs text-red-700 bg-red-100 p-2 rounded-lg mt-2 border border-red-200">مانع: {toPersianNum(t.issue_note)}</div>}
                        {!done && (
                            <div className="flex flex-wrap gap-2 mt-3">
                                <button type="button" onClick={() => reportIssue(t)} className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${hasIssue ? 'bg-green-50 text-green-700 border-green-300 hover:bg-green-100' : 'glass text-red-600 dark:text-red-400 border-red-200 hover:bg-red-50'}`}>{hasIssue ? 'رفع توقف' : 'گزارش مشکل'}</button>
                                {canDelegate && !pendingDeleg && <button type="button" onClick={() => requestDelegation(t)} className="glass px-3 py-1.5 rounded-lg border border-blue-200 text-blue-700 dark:text-blue-300 text-xs font-semibold hover:bg-blue-50">واگذاری وظیفه</button>}
                                {t.accept_state === 'declined' ? <button type="button" onClick={() => respond(t, true)} className="glass px-3 py-1.5 rounded-lg border text-xs font-semibold text-slate-700 dark:text-slate-200">می‌توانم انجام دهم</button>
                                    : <button type="button" onClick={() => respond(t, false)} className="glass px-3 py-1.5 rounded-lg border text-xs font-semibold text-slate-600 dark:text-slate-300">نمی‌توانم</button>}
                            </div>
                        )}
                    </div>
                </div>
            </li>
        );
    };

    /** چیزهایی که همین حالا جواب می‌خواهند: پذیرفتن کار تازه و اعلام رسیدن */
    const renderActions = (g) => {
        const e = g.event;
        const fresh = g.tasks.filter(t => !isOn(t.is_done) && !t.accept_state).length;
        if (isPast(g) || (!fresh && !g.call && !g.eventDay && !isToday(e.start_date))) return null;
        return (
            <div className="space-y-2">
                {fresh > 0 && !isPast(g) && (
                    <div className="border border-violet-300 dark:border-violet-700 bg-grad-soft rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                        <span className="text-slate-800 dark:text-slate-100">{toPersianNum(fresh)} کار تازه به شما سپرده شده است.</span>
                        <button type="button" onClick={() => acceptAll(g)} className="btn-grad px-3 py-1.5 rounded-lg text-xs font-semibold">همه را می‌پذیرم</button>
                    </div>
                )}
                {(g.call || g.eventDay || isToday(e.start_date)) && !isPast(g) && (
                    <div className="glass border rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                        <span className="text-slate-800 dark:text-slate-100">{g.call?.call_at ? <>ساعت حضور شما: <b>{dayTime(g.call.call_at)}</b>{g.call.note && <span className="text-slate-500"> · {toPersianNum(g.call.note)}</span>}</> : 'حضور در محل'}</span>
                        {g.call?.arrived_at ? <button type="button" onClick={() => arrive(g, true)} title="برای لغو بزنید" className="bg-green-600 text-white px-3 py-1.5 rounded-lg text-xs font-semibold">✓ رسیدید</button>
                            : (isToday(g.call?.call_at) || isToday(e.start_date) || g.eventDay) && <button type="button" onClick={() => arrive(g, false)} className="btn-grad px-3 py-1.5 rounded-lg text-xs font-semibold">رسیدم</button>}
                    </div>
                )}
            </div>
        );
    };

    /** مدیر پروژه، دستمزد، برنامه، هم‌تیمی‌ها و تجهیزات رویداد */
    const renderInfo = (g) => {
        const e = g.event;
        const fold = (id, label, count, body) => count > 0 && (
            <div key={id}>
                <button type="button" aria-expanded={!!openInfo[`${e.id}:${id}`]} onClick={() => setOpenInfo(o => ({ ...o, [`${e.id}:${id}`]: !o[`${e.id}:${id}`] }))} className="w-full flex justify-between items-center glass border rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200"><span>{label} <span className="font-normal text-slate-500">({toPersianNum(count)})</span></span><span aria-hidden="true">{openInfo[`${e.id}:${id}`] ? '▲' : '▼'}</span></button>
                {openInfo[`${e.id}:${id}`] && <div className="mt-2">{body()}</div>}
            </div>
        );
        return (
            <div className="space-y-2">
                {(e.manager_name || Number(e.my_fee) > 0) && (
                    <div className="glass border rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-700 dark:text-slate-200">
                        {e.manager_name && <span>مدیر پروژه: <b>{toPersianNum(e.manager_name)}</b> <PhoneLink phone={e.manager_phone} className="mr-2" /></span>}
                        {Number(e.my_fee) > 0 && <span>دستمزد من: <b dir="ltr">{formatMoney(e.my_fee)}</b> تومان{e.my_fee_paid_at && ' ✓ تسویه'}</span>}
                    </div>
                )}
                {fold('program', '🕒 برنامه رویداد', g.program.length, () => <ProgramList rows={g.program} eventStart={e.start_date} userId={user.id} onChanged={loadTasks} />)}
                {fold('team', '👥 هم‌تیمی‌ها', g.team.length, () => <ul className="space-y-1.5">{g.team.map(m => <li key={m.id} className="glass-soft border rounded-lg px-3 py-2 text-sm flex flex-wrap justify-between gap-2"><span className="text-slate-800 dark:text-slate-100">{toPersianNum(m.full_name)}{m.roles && <span className="text-slate-500 text-xs"> · {toPersianNum(m.roles)}</span>}</span><PhoneLink phone={m.phone} /></li>)}</ul>)}
                {fold('equipment', '📦 تجهیزات', g.equipment.length, () => <EquipmentList rows={g.equipment} onChanged={loadTasks} />)}
            </div>
        );
    };

    const renderGroup = (g) => {
        const phaseNow = detectPhase(g.event);
        const total = g.tasks.length;
        const doneN = g.tasks.filter(t => isOn(t.is_done)).length;
        const shown = onlyPending ? g.tasks.filter(t => !isOn(t.is_done)) : g.tasks;
        const phases = [...TIMINGS, null].map(ph => ({ ph, list: shown.filter(t => ph === null ? !TIMINGS.includes(t.timing_tag) : t.timing_tag === ph) })).filter(x => x.list.length);
        return (
            <section key={g.event.id} id={`event-${g.event.id}`} aria-labelledby={`ev-h-${g.event.id}`} className={`glass scroll-mt-24 rounded-3xl border overflow-hidden transition-shadow ${highlight == g.event.id ? 'ring-4 ring-indigo-400 border-indigo-400' : 'border-violet-200/60 dark:border-white/10'}`}>
                <div className="glass-ink p-5 text-white relative">
                    {g.event.org_logo && <img src={g.event.org_logo} alt="" className="absolute left-4 top-4 w-12 h-12 rounded-lg opacity-30" />}
                    <div className="text-xs text-indigo-300 mb-1">پرونده {toPersianNum(g.event.id)}</div>
                    <h2 id={`ev-h-${g.event.id}`} className="font-bold text-xl mb-2">{toPersianNum(g.event.title)}</h2>
                    <div className="text-sm text-slate-300 flex flex-wrap gap-x-4 gap-y-1">
                        <span className="flex items-center gap-1.5"><Icons.Building /> {toPersianNum(g.event.venue_name) || 'بدون سالن'}</span>
                        <span className="flex items-center gap-1.5"><Icons.Calendar /> {toJalaliDateTime(g.event.start_date)}</span>
                        {!isPast(g) && <button type="button" onClick={() => navigate(`checkin/${g.event.id}`)} className="text-xs bg-white/15 border border-white/25 px-2.5 py-1 rounded-lg font-semibold">📷 پذیرش مهمانان</button>}
                    </div>
                    <VenueAddress ev={g.event} className="text-slate-300 mt-2" linkClass="text-indigo-200" />
                    <div className="mt-3 flex items-center gap-3">
                        <div className="flex-1 h-1.5 rounded-full overflow-hidden bg-white/20" role="progressbar" aria-valuenow={doneN} aria-valuemax={total} aria-valuemin={0}><div className="bg-green-400 h-full" style={{ width: `${total ? (doneN / total) * 100 : 0}%` }} /></div>
                        <span className="text-xs text-slate-300">{total ? `${toPersianNum(doneN)} از ${toPersianNum(total)} انجام شده` : 'بدون وظیفه جدا'}</span>
                    </div>
                </div>
                <div className="glass-soft p-4 space-y-5">
                    {renderActions(g)}
                    {renderInfo(g)}
                    {total > 0 && phases.length === 0 && <p className="text-sm text-green-700 dark:text-green-400 text-center py-3">همه کارهای شما در این رویداد انجام شده است. 🎉</p>}
                    {phases.map(({ ph, list }) => (
                        <div key={ph || 'other'}>
                            <h3 className="text-sm font-semibold text-slate-600 dark:text-slate-300 mb-2 flex items-center gap-2">
                                <Icons.Clock /> {ph || 'بدون زمان‌بندی'}
                                {ph === phaseNow && !isPast(g) && <span className="text-[10px] bg-red-500 text-white px-1.5 py-0.5 rounded">فاز فعلی</span>}
                            </h3>
                            <ul className="space-y-2.5">{list.map(renderTask)}</ul>
                        </div>
                    ))}
                </div>
            </section>
        );
    };

    const renderToday = () => (
        <div className="space-y-5">
            {today.length === 0 && (
                <div className="glass text-center py-12 px-4 rounded-3xl border text-slate-600 dark:text-slate-300">
                    <p className="font-semibold">برای امروز کاری ندارید. 🎉</p>
                    {nextTask && <p className="text-sm mt-2">نزدیک‌ترین کار: «{toPersianNum(nextTask.title)}»، {dueLabel(nextTask.due_at)}</p>}
                </div>
            )}
            {today.map(g => (
                <section key={g.event.id} aria-labelledby={`td-${g.event.id}`} className="glass rounded-3xl border p-4 sm:p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 id={`td-${g.event.id}`} className="font-bold text-lg text-slate-800 dark:text-white">{toPersianNum(g.event.title)} {g.eventDay && <span className="text-[11px] bg-red-500 text-white px-2 py-0.5 rounded">روز رویداد</span>}</h2>
                        {g.eventDay && <button type="button" onClick={() => navigate(`checkin/${g.event.id}`)} className="glass-soft border px-3 py-1.5 rounded-lg text-sm font-semibold">📷 پذیرش مهمانان</button>}
                    </div>
                    <p className="text-sm text-slate-500 dark:text-slate-400">{toPersianNum(g.event.venue_name) || 'بدون سالن'} · {toJalaliDateTime(g.event.start_date)}</p>
                    {renderActions(g)}
                    {g.mine.length > 0 && <div><h3 className="text-sm font-semibold text-slate-600 dark:text-slate-300 mb-2">بخش‌های برنامه که با شماست</h3><ProgramList rows={g.mine} eventStart={g.event.start_date} userId={user.id} onChanged={loadTasks} /></div>}
                    {g.tasks.length > 0 && <ul className="space-y-2.5">{g.tasks.map(renderTask)}</ul>}
                    {renderInfo(g)}
                </section>
            ))}
        </div>
    );

    return (
        <div className={embedded ? 'pb-16' : 'min-h-screen flex flex-col pb-16'}>
            {!embedded && <header className="glass-nav text-white px-4 py-3 flex justify-between items-center z-40 sticky top-0 gap-2">
                <div className="flex items-center gap-3 min-w-0">
                    {user.avatar ? <img src={user.avatar} alt="" className="w-10 h-10 rounded-full border-2 border-indigo-400 object-cover bg-white shrink-0" /> : <div className="w-10 h-10 rounded-full bg-indigo-800 flex items-center justify-center shrink-0"><Icons.Users /></div>}
                    <div className="min-w-0">
                        <h1 className="font-bold truncate">سلام، {toPersianNum(user.full_name)}</h1>
                        <p className="hidden sm:block text-xs text-indigo-200">داشبورد اختصاصی وظایف</p>
                    </div>
                </div>
                <div className="flex gap-1.5 items-center shrink-0">
                    <NotificationPanel onRefresh={fetchNotifs} notifs={notifs} onRead={markRead} onReadAll={markAll} onOpen={openEvent} />
                    <button type="button" onClick={onToggleTheme} className="p-2 on-nav rounded-full" aria-label={theme === 'dark' ? 'پوسته روشن' : 'پوسته تیره'} title="تغییر پوسته">{theme === 'dark' ? <Icons.Sun /> : <Icons.Moon />}</button>
                    {onSecurity && <button type="button" onClick={onSecurity} className="p-2 on-nav rounded-full" aria-label="ورود دومرحله‌ای" title="ورود دومرحله‌ای">🛡</button>}
                    <button type="button" onClick={onChangePassword} className="p-2 on-nav rounded-full" aria-label="تغییر رمز عبور" title="تغییر رمز عبور"><Icons.Key /></button>
                    <button type="button" onClick={onLogout} className="text-white bg-white/10 px-3 py-2 rounded-xl text-sm font-semibold hover:bg-white/20">خروج</button>
                </div>
            </header>}

            <main className="flex-1 p-4 w-full max-w-3xl mx-auto">
                <SlideGroup className="glass flex gap-1 p-1 rounded-2xl border mb-4" indicatorClass="bg-grad rounded-xl" role="group" aria-label="نمایش">
                    {VIEWS.map(([k, l]) => <button key={k} type="button" aria-pressed={shownView === k} onClick={() => setView(k)} className={`flex-1 py-2.5 rounded-xl text-sm font-semibold transition-colors duration-300 ${shownView === k ? 'text-white' : 'text-slate-600 dark:text-slate-300'}`}>{l}{k === 'today' && todayCount > 0 && ` (${toPersianNum(todayCount)})`}</button>)}
                </SlideGroup>
                {pending.length > 0 && <p role="status" className="mb-4 text-sm rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-900/30 text-sky-900 dark:text-sky-100 px-4 py-2.5">⏳ {toPersianNum(pending.length)} کار بدون اینترنت ثبت شده و خودکار فرستاده می‌شود.</p>}
                {shownView === 'me' ? <MyProfile assignable /> : loading ? <div className="text-center py-20 pulse-text text-slate-500">در حال دریافت وظایف...</div> : shownView === 'today' ? <div className="fade-in">{renderToday()}</div> : (
                    <div className="space-y-5 fade-in">
                        <div className="glass flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3">
                            <p className="text-sm text-slate-700 dark:text-slate-300">{remainingCount > 0 ? <><b className="text-indigo-700 dark:text-indigo-300">{toPersianNum(remainingCount)}</b> کار باقیمانده در {toPersianNum(current.length)} رویداد جاری</> : 'کار باقیمانده‌ای ندارید.'}</p>
                            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                                <input type="checkbox" checked={onlyPending} onChange={e => setOnlyPending(e.target.checked)} className="w-4 h-4 accent-indigo-600" />
                                فقط کارهای باقیمانده
                            </label>
                        </div>

                        {groups.length === 0 && <div className="glass text-center py-16 rounded-3xl border text-slate-500">هیچ وظیفه‌ای به شما محول نشده است.</div>}
                        {current.map(renderGroup)}

                        {past.length > 0 && (
                            <div>
                                <button type="button" aria-expanded={showPast} onClick={() => setShowPast(!showPast)} className="glass w-full text-sm font-semibold text-slate-600 dark:text-slate-300 border rounded-2xl py-3 hover:bg-white/60 dark:hover:bg-white/10">
                                    {showPast ? '▲ پنهان کردن' : '▼ نمایش'} رویدادهای گذشته ({toPersianNum(past.length)})
                                </button>
                                {showPast && <div className="space-y-5 mt-4">{past.map(renderGroup)}</div>}
                            </div>
                        )}
                    </div>
                )}
            </main>
            <Fade show={!!extras}>{() => <TaskExtrasModal eventId={extras.eventId} task={extras.task} currentUserId={user.id} onClose={() => setExtras(null)} onChanged={loadTasks} />}</Fade>
        </div>
    );
}

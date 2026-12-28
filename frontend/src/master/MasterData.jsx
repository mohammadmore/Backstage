import React, { useState, useEffect, useRef } from 'react';
import { SlideGroup } from '../lib/motion';
import { api } from '../lib/api';
import { toPersianNum, isOn, matches, safeJson, ROLE_LABELS } from '../lib/utils';
import { RatingBadge } from '../components/Stars';
import { toast, confirmDialog } from '../lib/ui';
import { Icons } from '../components/Icons';
import SortControls from '../components/SortControls';
import StaffForm from './StaffForm';
import OrgForm from './OrgForm';
import VenueForm from './VenueForm';
import ServiceForm from './ServiceForm';

export const MASTER_TABS = [
    { id: 'categories', label: 'دسته‌بندی‌ها', type: 'category', noun: 'دسته‌بندی' },
    { id: 'services', label: 'خدمات', type: 'service', noun: 'سرویس' },
    { id: 'venues', label: 'مکان‌ها', type: 'venue', noun: 'مکان' },
    { id: 'orgs', label: 'سازمان‌ها', type: 'org', noun: 'سازمان' },
    { id: 'staff', label: 'کاربران و همکاران', type: 'staff', noun: 'کاربر' },
];
const isDesktop = () => window.matchMedia('(min-width: 1024px)').matches;

export default function MasterData({ md, user, reload, tab = 'categories', onTabChange }) {
    const tabInfo = MASTER_TABS.find(t => t.id === tab) || MASTER_TABS[0];
    const typeStr = tabInfo.type;
    const [catName, setCatName] = useState('');
    const [editItem, setEditItem] = useState(null);
    const [query, setQuery] = useState('');
    const [catFilter, setCatFilter] = useState('');
    const [formOpen, setFormOpen] = useState(false); // فقط روی موبایل/تبلت معنا دارد
    const [order, setOrder] = useState(null);         // ترتیب محلی هنگام کشیدن و رها کردن
    const [dragId, setDragId] = useState(null);
    const [overId, setOverId] = useState(null);
    const formRef = useRef(null);
    // formKey با هر ثبت موفق تغییر می‌کند تا فرم افزودن خالی شود (جلوگیری از ثبت تکراری)
    const [formKey, setFormKey] = useState(0);
    const [busy, setBusy] = useState(false);

    useEffect(() => { setEditItem(null); setCatName(''); setQuery(''); setCatFilter(''); setFormOpen(false); setOrder(null); }, [tab]);

    const listKey = { categories: 'categories', services: 'services', venues: 'venues', orgs: 'organizations', staff: 'staff' }[tabInfo.id];
    const fullList = md[listKey] || [];
    useEffect(() => { setOrder(null); }, [md]);
    const ordered = order ? order.map(id => fullList.find(x => x.id === id)).filter(Boolean) : fullList;
    const categoryName = (id) => (md.categories || []).find(c => String(c.id) === String(id))?.name;

    const visibleList = ordered.filter(item => {
        if (tab === 'services' && catFilter) {
            if (catFilter === 'none' ? (item.category_id && categoryName(item.category_id)) : String(item.category_id) !== catFilter) return false;
        }
        return matches(query, item.name, item.full_name, item.username, item.phone, item.national_id, item.address, item.venue_type,
            tab === 'services' ? categoryName(item.category_id) : '', tab === 'staff' ? safeJson(item.skills, []).join(' ') : '');
    });
    const filtering = !!query.trim() || !!catFilter;

    const saveItem = async (type, data, editId = null) => {
        if (busy) return false;
        setBusy(true);
        const res = editId ? await api('edit_master_item', { type, id: editId, ...data }) : await api('add_master_item', { type, ...data });
        setBusy(false);
        if (!res) return false; // در صورت خطا، داده‌های فرم حفظ می‌شوند
        toast(editId ? 'تغییرات ذخیره شد.' : `${tabInfo.noun} جدید ثبت شد.`);
        setEditItem(null); setFormKey(k => k + 1); reload();
        if (!isDesktop()) setFormOpen(false);
        return true;
    };
    const saveCategory = async () => {
        if (!catName.trim()) return toast('نام دسته‌بندی را وارد کنید.', 'warning');
        const ok = await saveItem('category', { name: catName.trim() }, editItem ? editItem.id : null);
        if (ok) setCatName('');
    };
    const deleteItem = async (item) => {
        const name = item.name || item.full_name;
        const ok = await confirmDialog({
            title: `حذف ${tabInfo.noun}`,
            message: typeStr === 'category'
                ? `دسته‌بندی «${name}» حذف شود؟\nسرویس‌های این دسته حذف نمی‌شوند و به «سایر خدمات» منتقل می‌شوند.`
                : `«${name}» حذف شود؟ این کار قابل بازگشت نیست.`,
            confirmText: 'حذف', danger: true,
        });
        if (!ok) return;
        const res = await api('delete_master_item', { type: typeStr, id: item.id });
        if (!res) return;
        toast(`«${name}» حذف شد.`);
        if (editItem && editItem.id === item.id) { setEditItem(null); setCatName(''); }
        reload();
    };
    const startEdit = (item) => {
        setEditItem(item);
        if (typeStr === 'category') setCatName(item.name);
        // روی دسکتاپ فرم کنار لیست ثابت است و نیازی به پرش صفحه نیست
        if (!isDesktop()) { setFormOpen(true); setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); }
    };
    const cancelEdit = () => { setEditItem(null); setCatName(''); if (!isDesktop()) setFormOpen(false); };

    // ---------- کشیدن و رها کردن ----------
    const onDrop = async (targetId) => {
        if (!dragId || dragId === targetId) { setDragId(null); setOverId(null); return; }
        const ids = ordered.map(x => x.id);
        const from = ids.indexOf(dragId);
        ids.splice(from, 1);
        ids.splice(ids.indexOf(targetId), 0, dragId);
        const to = ids.indexOf(dragId);
        const dragged = ordered.find(x => x.id === dragId);
        const target = ordered.find(x => x.id === targetId);
        setDragId(null); setOverId(null);
        if (from === to) return;
        // تایید قبل از جابجایی تا رها کردن ناخواسته ترتیب را به هم نزند
        const ok = await confirmDialog({
            title: 'تغییر ترتیب',
            message: `«${dragged.name || dragged.full_name}» از ردیف ${toPersianNum(from + 1)} به ردیف ${toPersianNum(to + 1)} (قبل از «${target.name || target.full_name}») منتقل شود؟`,
            confirmText: 'جابجا کن',
        });
        if (!ok) return;
        setOrder(ids);
        const res = await api('set_order', { type: typeStr, ids });
        if (res) toast('ترتیب جدید ذخیره شد.');
        if (!res) setOrder(null);
        reload();
    };

    /** جایگزینی همه خدمات و دسته‌ها با فهرست آماده (فقط مدیر کل) */
    const importCatalog = async () => {
        const info = await api('catalog_info');
        if (!info) return;
        const c = info.current, n = info.new;
        const ok = await confirmDialog({
            title: 'جایگزینی با فهرست آماده',
            message: toPersianNum((c.services || c.categories ? `هر ${c.services} سرویس و ${c.categories} دسته فعلی حذف می‌شود${c.priced ? ` (قیمت ${c.priced} سرویس هم پاک می‌شود)` : ''}. پیش از حذف، نسخه پشتیبان ساخته می‌شود.\n` : '')
                + `${n.services} سرویس در ${n.categories} دسته با ${n.packages} پکیج، بدون قیمت، وارد می‌شود.\nرویدادها و قالب‌های موجود تغییر نمی‌کنند.`),
            confirmText: c.services ? 'حذف و جایگزینی' : 'وارد کردن', danger: c.services > 0,
        });
        if (!ok) return;
        setBusy(true);
        const r = await api('catalog_import', { expected_services: c.services });
        setBusy(false);
        if (r) { toast(`${toPersianNum(r.services)} سرویس وارد شد. قیمت‌ها را از ویرایش هر سرویس وارد کنید.`, 'success', 8000); setEditItem(null); setFormKey(k => k + 1); }
        reload();
    };

    const showForm = formOpen || !!editItem;

    return (
        <div className="fade-in max-w-6xl mx-auto pb-20">
            <SlideGroup className="glass flex overflow-x-auto gap-2 mb-6 p-2 rounded-2xl border custom-scroll" indicatorClass="bg-grad rounded-xl" role="tablist">
                {MASTER_TABS.map((t) => (
                    <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => onTabChange(t.id)} className={`whitespace-nowrap px-5 py-2.5 rounded-xl font-semibold text-sm transition-colors duration-300 ${tab === t.id ? 'text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-white/10'}`}>
                        {t.label} <span className="text-xs opacity-70">({toPersianNum((md[{ categories: 'categories', services: 'services', venues: 'venues', orgs: 'organizations', staff: 'staff' }[t.id]] || []).length)})</span>
                    </button>
                ))}
            </SlideGroup>

            {/* مدیران کل جدا از همکاران‌اند: وظیفه نمی‌گیرند و در ترتیب فهرست نیستند */}
            {tab === 'staff' && (md.admins || []).length > 0 && (
                <section className="glass border rounded-2xl p-4 mb-6" aria-labelledby="admins-h">
                    <h2 id="admins-h" className="font-bold text-slate-800 dark:text-white mb-2">مدیران کل</h2>
                    <ul className="space-y-2">
                        {md.admins.map(a => (
                            <li key={a.id} className="glass-soft border rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                                <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">{toPersianNum(a.full_name)} <span className="text-xs font-normal text-slate-500" dir="ltr">{a.username}</span></span>
                                <span className="flex gap-1 shrink-0">
                                    <button type="button" onClick={() => startEdit(a)} className="p-2 text-blue-600 rounded-lg" aria-label={`ویرایش ${a.full_name}`}><Icons.Edit /></button>
                                    <button type="button" onClick={() => deleteItem(a)} className="p-2 text-red-500 rounded-lg" aria-label={`حذف ${a.full_name}`}><Icons.Trash /></button>
                                </span>
                            </li>
                        ))}
                    </ul>
                </section>
            )}

            {/* موبایل: فرم به‌صورت پیش‌فرض بسته است تا لیست مستقیم دیده شود */}
            {!showForm && (
                <button type="button" onClick={() => setFormOpen(true)} className="btn-grad lg:hidden w-full mb-4 text-white py-3.5 rounded-2xl font-bold flex items-center justify-center gap-2"><Icons.Plus /> افزودن {tabInfo.noun} جدید</button>
            )}

            <div key={tab} className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 fade-in">
                <div ref={formRef} className={`${showForm ? 'block' : 'hidden'} glass lg:block lg:col-span-5 p-5 md:p-7 rounded-3xl border h-fit lg:sticky lg:top-24 max-h-none lg:max-h-[85vh] lg:overflow-y-auto custom-scroll scroll-mt-24`}>
                    <div className="flex justify-between items-center mb-5 border-b dark:border-white/10 pb-4">
                        <h2 className={`font-bold text-lg ${editItem ? 'text-blue-600 dark:text-blue-400' : 'text-indigo-900 dark:text-indigo-300'}`}>{editItem ? `ویرایش «${editItem.name || editItem.full_name}»` : `افزودن ${tabInfo.noun} جدید`}</h2>
                        {editItem
                            ? <button type="button" onClick={cancelEdit} className="glass-soft text-xs text-slate-600 dark:text-slate-300 px-3 py-1.5 rounded-lg hover:bg-white/60 font-semibold border">انصراف</button>
                            : <button type="button" onClick={() => setFormOpen(false)} className="glass-soft lg:hidden text-xs text-slate-600 dark:text-slate-300 px-3 py-1.5 rounded-lg font-semibold">بستن</button>}
                    </div>
                    {tab === 'categories' && (
                        <div className="space-y-4">
                            <input type="text" aria-label="نام دسته‌بندی" placeholder="نام دسته‌بندی *" value={catName} onChange={(e) => setCatName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') saveCategory(); }} className="w-full border-2 dark:border-white/10 p-3.5 rounded-xl focus:border-indigo-500 font-semibold dark:text-white" />
                            <button type="button" disabled={busy} onClick={saveCategory} className={`w-full text-white p-3.5 rounded-xl font-bold transition-colors disabled:opacity-60 ${editItem ? 'bg-blue-600 hover:bg-blue-700' : 'bg-green-600 hover:bg-green-700'}`}>{editItem ? 'ذخیره تغییرات' : 'ثبت دسته‌بندی'}</button>
                        </div>
                    )}
                    {tab === 'staff' && <StaffForm key={'s' + formKey} onSave={saveItem} mdStaff={md.staff || []} canAdmin={!!md.admins} editItem={editItem} />}
                    {tab === 'orgs' && <OrgForm key={'o' + formKey} onSave={saveItem} editItem={editItem} />}
                    {tab === 'venues' && <VenueForm key={'v' + formKey} onSave={saveItem} editItem={editItem} />}
                    {tab === 'services' && <ServiceForm key={'sv' + formKey} onSave={saveItem} categories={md.categories || []} editItem={editItem} />}
                </div>

                <div className="lg:col-span-7 min-w-0">
                    <div className="flex flex-col sm:flex-row gap-2 mb-3">
                        <div className="relative flex-1">
                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none"><Icons.Search /></span>
                            <input type="search" aria-label={`جستجو در ${tabInfo.label}`} placeholder={`جستجو در ${tabInfo.label}...`} value={query} onChange={e => setQuery(e.target.value)} className="glass-field w-full border-2 pr-10 pl-3 py-2.5 rounded-xl dark:text-white focus:border-indigo-500" />
                        </div>
                        {tab === 'services' && (
                            <select aria-label="فیلتر دسته‌بندی" value={catFilter} onChange={e => setCatFilter(e.target.value)} className="w-full sm:w-auto sm:max-w-[14rem] glass-field border-2 px-3 py-2.5 rounded-xl dark:text-white">
                                <option value="">همه دسته‌ها</option>
                                {(md.categories || []).map(c => <option key={c.id} value={String(c.id)}>{toPersianNum(c.name)}</option>)}
                                <option value="none">بدون دسته</option>
                            </select>
                        )}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mb-4 leading-relaxed">
                        {filtering
                            ? `${toPersianNum(visibleList.length)} مورد از ${toPersianNum(fullList.length)} — برای تغییر ترتیب، جستجو را پاک کنید.`
                            : 'آیتم‌های بالای لیست در جلسات پرزنت اول نمایش داده می‌شوند. برای تغییر ترتیب، ردیف را با دستگیره ⠿ بکشید (یا از فلش‌ها استفاده کنید).'}
                    </p>
                    {tab === 'services' && user?.is_admin && (
                        <div className="glass-soft border rounded-2xl p-3.5 mb-4 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-700 dark:text-slate-300">
                            <span>فهرست آماده خدمات با وظایف، موعد و پیش‌نیاز</span>
                            <button type="button" disabled={busy} onClick={importCatalog} className="glass border px-4 py-2 rounded-xl font-semibold disabled:opacity-60">{fullList.length ? 'جایگزینی با فهرست آماده' : 'وارد کردن فهرست آماده'}</button>
                        </div>
                    )}
                    <ul className="space-y-2.5">
                        {fullList.length === 0 && <li className="text-center text-slate-500 py-8">هنوز {tabInfo.noun}ی ثبت نشده است.</li>}
                        {fullList.length > 0 && visibleList.length === 0 && <li className="text-center text-slate-500 py-8">موردی با این جستجو پیدا نشد.</li>}
                        {visibleList.map((item, idx) => {
                            const name = item.name || item.full_name;
                            const sub = tab === 'venues' ? `ظرفیت: ${toPersianNum(item.capacity || 0)} نفر` : tab === 'services' ? (categoryName(item.category_id) || 'بدون دسته') + ` · ${toPersianNum(safeJson(item.packages, []).length)} پکیج` : item.phone ? `تلفن: ${toPersianNum(item.phone)}` : tab === 'staff' ? item.username : '';
                            return (
                                <li key={item.id}
                                    draggable={!filtering}
                                    onDragStart={(e) => { setDragId(item.id); e.dataTransfer.effectAllowed = 'move'; }}
                                    onDragOver={(e) => { if (dragId) { e.preventDefault(); setOverId(item.id); } }}
                                    onDragEnd={() => { setDragId(null); setOverId(null); }}
                                    onDrop={(e) => { e.preventDefault(); onDrop(item.id); }}
                                    className={`flex flex-col sm:flex-row justify-between sm:items-center gap-3 p-3.5 border rounded-2xl transition-colors ${overId === item.id && dragId !== item.id ? 'drag-over' : ''} ${dragId === item.id ? 'opacity-50' : ''} ${editItem && editItem.id === item.id ? 'bg-blue-50 dark:bg-blue-900/30 border-blue-300' : 'glass hover:border-slate-300 dark:hover:border-slate-600'}`}>
                                    <div className="flex items-center gap-3 w-full sm:w-auto overflow-hidden">
                                        {!filtering && <span className="hidden lg:inline-block cursor-grab text-slate-500 text-lg leading-none select-none" title="برای جابجایی بکشید" aria-hidden="true">⠿</span>}
                                        <span className="glass-soft w-7 h-7 shrink-0 rounded-full text-slate-500 dark:text-slate-300 flex items-center justify-center text-xs">{toPersianNum(fullList.indexOf(item) + 1)}</span>
                                        {item.avatar && <img src={item.avatar} alt="" className="w-11 h-11 rounded-full object-cover border border-violet-200/60 shrink-0 bg-white" />}
                                        {item.logo && <img src={item.logo} alt="" className="w-11 h-11 rounded-xl object-cover border border-violet-200/60 shrink-0 bg-white" />}
                                        <div className="min-w-0">
                                            <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                                                {toPersianNum(name)}
                                                {isOn(item.is_shadow) && <span className="text-xs font-normal bg-slate-200 dark:bg-slate-700 px-2 rounded-full text-slate-600 dark:text-slate-300 mr-1.5">تلفنی</span>}
                                                {tab === 'staff' && item.role && item.role !== 'staff' && <span className="text-xs font-normal bg-grad text-white px-2 rounded-full mr-1.5">{ROLE_LABELS[item.role]}</span>}
                                                {(tab === 'staff' || tab === 'venues') && <span className="mr-1.5"><RatingBadge score={item.rating_score} count={item.rating_count} /></span>}
                                                {isOn(item.can_delegate) && <span className="text-xs font-normal text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-900/50 px-2 rounded border border-blue-200 dark:border-blue-800 mr-1.5">مجوز واگذاری</span>}
                                            </div>
                                            {sub && <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate" dir="auto">{toPersianNum(sub)}</div>}
                                        </div>
                                    </div>
                                    <div className="flex items-center justify-between sm:justify-end gap-2 w-full sm:w-auto pt-2 sm:pt-0 border-t sm:border-0 border-violet-200/60 dark:border-white/10">
                                        <div className="flex gap-1 shrink-0">
                                            <button type="button" onClick={() => startEdit(item)} className="p-2 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/30 rounded-lg" aria-label={`ویرایش ${name}`} title="ویرایش"><Icons.Edit /></button>
                                            <button type="button" onClick={() => deleteItem(item)} className="p-2 text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-900/30 rounded-lg" aria-label={`حذف ${name}`} title="حذف"><Icons.Trash /></button>
                                        </div>
                                        {!filtering && <SortControls type={typeStr} id={item.id} onSort={reload} name={name} />}
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                </div>
            </div>
        </div>
    );
}

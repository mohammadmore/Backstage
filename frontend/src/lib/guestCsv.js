import { toEnDigits } from './utils';

/**
 * اگر سطر اول عنوان ستون‌هاست جای هر ستون را برمی‌گرداند، وگرنه null.
 * کلمه‌ها کامل مقایسه می‌شوند؛ «بهنام رضایی» عنوان نیست و «نام سازمان» ستون سازمان است، نه نام مهمان.
 */
function csvHeader(cells) {
    if (cells.some(c => (toEnDigits(c).match(/\d/g) || []).length >= 7)) return null; // سطری که شماره تلفن دارد داده است
    const col = { name: -1, last: -1, phone: -1, org: -1, cat: -1 };
    let labels = 0;
    cells.forEach((cell, i) => {
        const w = cell.toLowerCase().replace(/ي/g, 'ی').replace(/ك/g, 'ک').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
        const has = (...names) => names.some(n => w.includes(n));
        const set = (k) => { labels++; if (col[k] === -1) col[k] = i; };
        if (has('سازمان', 'شرکت', 'موسسه', 'org', 'organization', 'organisation', 'company') && !has('کننده', 'کنندگان')) set('org');
        else if (has('تلفن', 'موبایل', 'همراه', 'تماس', 'phone', 'mobile', 'tel', 'cell')) set('phone');
        else if (has('دسته', 'نوع', 'category', 'type')) set('cat');
        else if ((has('خانوادگی') && !has('و')) || has('surname', 'lastname') || (has('last', 'family') && has('name'))) set('last');
        else if (has('نام', 'اسم', 'name', 'firstname', 'fullname')) set('name');
    });
    if (col.name === -1 && col.last === -1) {
        // عنوان «مهمان»/«میهمان» هم ستون نام است، به شرطی که ستون دیگری نشان دهد این سطر عنوان است
        const g = cells.findIndex(c => /^(مهمان|میهمان|مهمانان|guest|guests)$/.test(c.trim().toLowerCase()));
        if (g >= 0 && labels > 0) col.name = g;
    }
    // یک داده مثل «شرکت الف» هم کلمه «شرکت» دارد؛ پس بدون ستون نام، فقط وقتی همه خانه‌ها عنوان باشند سطر عنوان است
    if (col.name === -1 && col.last === -1) return cells.length > 1 && labels === cells.length ? col : null;
    return col;
}

/** خواندن CSV ساده (با پشتیبانی از جداکننده , یا ; یا تب و ستون‌های فارسی/انگلیسی) */
export function parseGuestCsv(text) {
    const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
    if (!lines.length) return [];
    const sep = [',', ';', '\t'].sort((a, b) => lines[0].split(b).length - lines[0].split(a).length)[0];
    const split = (l) => { const out = []; let cur = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === sep && !q) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out.map(s => s.trim()); };
    const first = split(lines[0]);
    const cols = csvHeader(first);
    // بدون سطر عنوان: نام، تلفن، سازمان، دسته
    const col = cols || { name: 0, last: -1, phone: 1, org: 2, cat: 3 };
    const at = (c, i) => (i >= 0 && c[i]) || '';
    return (cols ? lines.slice(1) : lines).map(split)
        .map(c => ({ full_name: [at(c, col.name), at(c, col.last)].filter(Boolean).join(' '), phone: at(c, col.phone), organization: at(c, col.org), category: at(c, col.cat) }))
        .filter(r => r.full_name);
}

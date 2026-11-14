import { useEffect, useState } from 'react';
import { api } from './api';

// ---------------------------------------------------------------
// برند سیستم: نام و لوگوی سیستم و استودیو (از تنظیمات مدیر)
// ---------------------------------------------------------------
export const DEFAULT_SYSTEM_NAME = 'ای‌ونت مستر';
const CACHE_KEY = 'evm_branding';

const fromCache = () => {
    try { return JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); } catch (e) { return null; }
};

let brand = { system_name: DEFAULT_SYSTEM_NAME, system_logo: '', studio_name: '', studio_logo: '', ...(fromCache() || {}) };
const listeners = new Set();

/** عنوان تب مرورگر و آیکون آن را با برند هماهنگ می‌کند */
function applyToDocument(b) {
    document.title = b.system_name;
    const meta = document.querySelector('meta[name="apple-mobile-web-app-title"]');
    if (meta) meta.setAttribute('content', b.system_name);
    const icon = document.querySelector('link[rel="icon"]');
    if (icon) {
        if (!icon.dataset.default) icon.dataset.default = icon.getAttribute('href');
        icon.setAttribute('href', b.system_logo || icon.dataset.default);
        icon.removeAttribute('type');
    }
}

export function setBranding(next) {
    brand = { ...brand, ...next };
    if (!brand.system_name) brand.system_name = DEFAULT_SYSTEM_NAME;
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(brand)); } catch (e) { /* حالت خصوصی */ }
    applyToDocument(brand);
    listeners.forEach((l) => l(brand));
}

export const loadBranding = () => api('get_branding', null, {}, { silent: true }).then((r) => { if (r && r.system_name) setBranding(r); });

export const getBranding = () => brand;

export function useBranding() {
    const [b, setB] = useState(brand);
    useEffect(() => { listeners.add(setB); setB(brand); return () => listeners.delete(setB); }, []);
    return b;
}

// اعمال فوری از کش تا نام قدیمی هنگام بارگذاری چشمک نزند
applyToDocument(brand);

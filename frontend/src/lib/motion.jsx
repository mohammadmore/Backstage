import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

// ---------------------------------------------------------------
// حرکت و انتقال‌های نرم سراسری
// قاعده: هیچ تغییر ناگهانی نداریم.
//  - تغییر حالت/پوسته و باز و بسته شدن پنجره‌ها: فید
//  - تغییر آیتم انتخاب‌شده در تب‌ها و گروه گزینه‌ها: لیز خوردن نشانگر از روی آیتم‌های میانی
// ---------------------------------------------------------------

export const reducedMotion = () => {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
};

export const FADE_MS = 220;

/**
 * نمایش با فید ورود و خروج.
 * فرزند هنگام بسته شدن تا پایان فید خروج روی صفحه می‌ماند (آخرین حالت نمایش‌داده‌شده).
 * children می‌تواند تابع باشد تا فقط هنگام show ساخته شود.
 */
export function Fade({ show, children, ms = FADE_MS }) {
    const [mounted, setMounted] = useState(!!show);
    const [leaving, setLeaving] = useState(false);
    const last = useRef(null);
    if (show) last.current = typeof children === 'function' ? children() : children;

    useEffect(() => {
        if (show) { setMounted(true); setLeaving(false); return undefined; }
        if (!mounted) return undefined;
        if (reducedMotion()) { setMounted(false); return undefined; }
        setLeaving(true);
        const t = setTimeout(() => { setMounted(false); setLeaving(false); last.current = null; }, ms);
        return () => clearTimeout(t);
    }, [show]);

    if (!show && !mounted) return null;
    return <div className={leaving ? 'fx-leave' : 'fx-enter'} style={{ display: 'contents' }}>{last.current}</div>;
}

const ACTIVE_SEL = ':scope [aria-selected="true"], :scope [aria-pressed="true"], :scope [aria-current]:not([aria-current="false"]), :scope [aria-checked="true"], :scope [data-active="true"]';

/**
 * گروه گزینه با نشانگر لغزان: پس‌زمینه گزینه فعال یک لایه جداست که با تغییر انتخاب
 * از روی گزینه‌های میانی سُر می‌خورد و به گزینه جدید می‌رسد (افقی، عمودی یا شبکه‌ای).
 * گزینه فعال با یکی از aria-selected / aria-pressed / aria-current / aria-checked شناخته می‌شود
 * و خودش نباید پس‌زمینه رنگی داشته باشد (فقط رنگ متن).
 */
export function SlideGroup({ as: Tag = 'div', className = '', indicatorClass = 'bg-grad rounded-xl', children, ...rest }) {
    const ref = useRef(null);
    const ind = useRef(null);
    const ready = useRef(false);

    const place = () => {
        const box = ref.current, el = ind.current;
        if (!box || !el) return;
        const active = [...box.querySelectorAll(ACTIVE_SEL)].find(n => !n.hidden && n.closest('.slide-group') === box);
        if (!active || active.offsetParent === null) { el.style.opacity = '0'; return; }
        const b = box.getBoundingClientRect(), a = active.getBoundingClientRect();
        const x = a.left - b.left + box.scrollLeft - box.clientLeft;
        const y = a.top - b.top + box.scrollTop - box.clientTop;
        if (!ready.current) el.style.transition = 'none';
        el.style.width = a.width + 'px';
        el.style.height = a.height + 'px';
        el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
        el.style.opacity = '1';
        if (!ready.current) { void el.offsetWidth; el.style.transition = ''; ready.current = true; }
        // در گروه‌های قابل اسکرول، گزینه فعال در دید بماند
        if (box.scrollWidth > box.clientWidth + 2) {
            const left = a.left - b.left, right = left + a.width;
            if (left < 0 || right > box.clientWidth) box.scrollTo({ left: box.scrollLeft + (left < 0 ? left - 16 : right - box.clientWidth + 16), behavior: reducedMotion() ? 'auto' : 'smooth' });
        }
    };

    useLayoutEffect(place);
    useEffect(() => {
        const box = ref.current;
        if (!box) return undefined;
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => place()) : null;
        if (ro) { ro.observe(box); [...box.children].forEach(c => ro.observe(c)); }
        window.addEventListener('resize', place);
        document.fonts && document.fonts.ready.then(place);
        return () => { ro && ro.disconnect(); window.removeEventListener('resize', place); };
    }, []);

    return (
        <Tag ref={ref} className={`slide-group relative ${className}`} {...rest}>
            <span ref={ind} aria-hidden="true" className={`slide-ind ${indicatorClass}`} />
            {children}
        </Tag>
    );
}

/**
 * تغییر پوسته با فید: در مرورگرهای جدید کل صفحه نرم جابه‌جا می‌شود (View Transitions)
 * و در بقیه، رنگ‌ها با transition به رنگ جدید می‌روند.
 */
export function fadeTheme(apply) {
    if (reducedMotion()) { apply(); return; }
    const root = document.documentElement;
    if (document.startViewTransition) {
        root.classList.add('theme-vt');
        const vt = document.startViewTransition(() => apply());
        vt.finished.finally(() => root.classList.remove('theme-vt'));
        return;
    }
    root.classList.add('theme-fading');
    apply();
    setTimeout(() => root.classList.remove('theme-fading'), 600);
}

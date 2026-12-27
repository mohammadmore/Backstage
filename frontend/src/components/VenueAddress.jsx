import React from 'react';
import { toPersianNum } from '../lib/utils';

/** آدرس مکان و لینک نقشه (فقط http/https؛ داده‌های قدیمی ممکن است لینک نامعتبر داشته باشند) */
export default function VenueAddress({ ev, className = '', linkClass = 'text-violet-700 dark:text-violet-300' }) {
    const map = /^https?:\/\//i.test(ev.venue_gps || '') ? ev.venue_gps : '';
    if (!ev.venue_address && !map) return null;
    return (
        <span className={`block text-xs leading-relaxed ${className}`}>
            {ev.venue_address && <span className="whitespace-pre-line">{toPersianNum(ev.venue_address)}</span>}
            {map && <a href={map} target="_blank" rel="noopener noreferrer" className={`inline-block font-semibold underline ${ev.venue_address ? 'mr-2' : ''} ${linkClass}`}>📍 نمایش روی نقشه</a>}
        </span>
    );
}

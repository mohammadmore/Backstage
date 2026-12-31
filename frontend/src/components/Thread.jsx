import React from 'react';
import { toPersianNum, toJalaliDateTime, isOn } from '../lib/utils';

const KINDS = { question: 'سوال', change: 'درخواست تغییر', receipt: 'رسید پرداخت' };

/** گفتگوی کارفرما و تیم؛ side مشخص می‌کند پیام چه کسی «خودم» است */
export default function Thread({ messages, side }) {
    return (
        <ul className="space-y-2 max-h-[50vh] overflow-y-auto custom-scroll">
            {messages.map(m => {
                const me = isOn(m.from_client) === (side === 'client');
                return (
                    <li key={m.id} className={`max-w-[88%] w-fit rounded-2xl border p-3 text-sm ${me ? 'bg-grad-soft ml-auto' : 'glass-soft mr-auto'}`}>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mb-1">{m.author} {KINDS[m.kind] && <b className="text-violet-700 dark:text-violet-300">· {KINDS[m.kind]}</b>} · <bdi>{toJalaliDateTime(m.created_at)}</bdi></div>
                        <p className="whitespace-pre-line leading-relaxed text-slate-800 dark:text-slate-100 break-words">{toPersianNum(m.body)}</p>
                    </li>
                );
            })}
        </ul>
    );
}

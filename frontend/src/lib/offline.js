// صف کارهای بدون اینترنت: تیک وظیفه، گزارش مشکل و پذیرش مهمان در گوشی نگه داشته و با وصل شدن فرستاده می‌شود.
// - هر کار یک کلید دارد؛ کار تازه روی همان وظیفه یا مهمان جای قبلی را می‌گیرد (فقط آخرین حالت مهم است)
// - صف هر کاربر جداست و با خروج پاک نمی‌شود
import { useEffect, useReducer } from 'react';
import { api } from './api';
import { toast } from './ui';
import { toPersianNum } from './utils';

const KEY = 'evm_queue';
const MAX_TRIES = 5; // خطای داخلی سرور برای یک کار نباید بقیه صف را برای همیشه نگه دارد
let userId = null;
let flushing = null;
const listeners = new Set();

const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { return []; } };
const write = (q) => {
  try { localStorage.setItem(KEY, JSON.stringify(q)); listeners.forEach((f) => f()); return true; } catch (e) { return false; }
};
const mine = () => read().filter((x) => x.user === userId);
const drop = (key) => { const q = read(); const n = q.filter((x) => !(x.user === userId && x.key === key)); if (n.length !== q.length) write(n); };

export const setQueueUser = (id) => { userId = id; if (id) flushQueue(); listeners.forEach((f) => f()); };
export const pendingActions = mine;
export const cancelPending = (key) => { const had = mine().some((x) => x.key === key); drop(key); return had; };

/** کارهای در صف؛ با هر تغییر صف دوباره رندر می‌شود */
export function usePending() {
  const [, tick] = useReducer((n) => n + 1, 0);
  useEffect(() => { listeners.add(tick); return () => listeners.delete(tick); }, []);
  return mine();
}

const withAge = (it) => (it.action === 'guest_checkin' ? { ...it.body, ago_sec: Math.max(0, Math.min(172800, Math.round((Date.now() - it.at) / 1000))) } : it.body);

/** @returns {Promise<any|null|{queued: true}>} در نبود اینترنت { queued: true } */
export async function apiQueued(action, body, { key, label, silent = false, onError } = {}) {
  if (flushing) await flushing;
  drop(key);
  let status = -1;
  const res = await api(action, body, {}, { silent: true, timeout: 12000, onError: (s, m) => { status = s; if (s !== 0 && s !== 401 && !silent) toast(m || 'خطای ناشناخته', 'error'); if (s !== 0 && onError) onError(s, m); } });
  if (status !== 0) return res;
  if (!write([...read(), { user: userId, key, action, body, label, at: Date.now(), tries: 0 }])) {
    toast('ذخیره در گوشی ممکن نشد. پس از وصل شدن اینترنت دوباره انجام دهید.', 'error');
    return null;
  }
  return { queued: true };
}

export function flushQueue() {
  if (!flushing) flushing = run().finally(() => { flushing = null; });
  return flushing;
}

async function run() {
  let sent = 0;
  while (userId && mine().length) {
    const it = mine()[0];
    let status = 200, msg = '';
    await api(it.action, withAge(it), {}, { silent: true, timeout: 12000, onError: (s, m) => { status = s; msg = m; } });
    if (status === 0 || status === 401 || status === 429) break;
    if (status >= 500 && it.tries + 1 < MAX_TRIES) { write(read().map((x) => (x.user === it.user && x.key === it.key && x.at === it.at ? { ...x, tries: x.tries + 1 } : x))); break; }
    // کاری که وسط ارسال عوض شده باشد در صف می‌ماند
    write(read().filter((x) => !(x.user === it.user && x.key === it.key && x.at === it.at)));
    if (status === 200) sent += 1;
    else toast(`«${it.label}» که بدون اینترنت ثبت شده بود پذیرفته نشد: ${msg || 'خطای سرور'}`, 'error', 12000);
  }
  if (sent) {
    toast(`${toPersianNum(sent)} کار ثبت‌شده بدون اینترنت فرستاده شد.`);
    window.dispatchEvent(new Event('evm-synced'));
  }
}

window.addEventListener('online', () => flushQueue());
setInterval(() => { if (userId && navigator.onLine && mine().length) flushQueue(); }, 20000);

// اعلان روی گوشی (Web Push). روی آیفون فقط وقتی برنامه به صفحه اصلی اضافه شده باشد کار می‌کند.
import { api } from './api';

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const registration = async () => (await navigator.serviceWorker.getRegistration()) || null;
export const currentSubscription = async () => { try { return (await (await registration())?.pushManager.getSubscription()) || null; } catch (e) { return null; } };

const keyBytes = (b64) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const save = (sub) => { const j = sub.toJSON(); return api('push_subscribe', { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }); };

/** @returns {Promise<string>} خالی یعنی موفق، وگرنه دلیل */
export async function enablePush(serverKey) {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return 'اجازه اعلان داده نشد. از تنظیمات مرورگر، اعلان را برای این سایت آزاد کنید.';
  const reg = await registration();
  if (!reg) return 'برنامه هنوز آماده نیست. صفحه را یک بار دوباره باز کنید (سایت باید با https باز شود).';
  try {
    const old = await reg.pushManager.getSubscription();
    if (old) await old.unsubscribe(); // ممکن است با کلید نصب قبلی ساخته شده باشد
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(serverKey) });
    return (await save(sub)) ? '' : 'ثبت این گوشی انجام نشد.';
  } catch (e) { return 'سرویس اعلان مرورگر در دسترس نیست. اینترنت یا فیلترشکن را بررسی کنید.'; }
}

export async function disablePush() {
  const sub = await currentSubscription();
  if (!sub) return;
  await api('push_unsubscribe', { endpoint: sub.endpoint }, {}, { silent: true });
  try { await sub.unsubscribe(); } catch (e) { /* در سرور حذف شده و دیگر اعلانی نمی‌آید */ }
}

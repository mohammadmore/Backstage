// تست منطق سمت مرورگر؛ به دیتابیس نیاز ندارد
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

let vite, utils, csv, router;
before(async () => {
  globalThis.window ??= { location: { hash: '' } };
  vite = await createServer({ root: 'frontend', configFile: false, logLevel: 'error', server: { middlewareMode: true, ws: false, hmr: false, watch: null }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
  utils = await vite.ssrLoadModule('/src/lib/utils.js');
  csv = await vite.ssrLoadModule('/src/lib/guestCsv.js');
  router = await vite.ssrLoadModule('/src/lib/router.js');
});
after(() => vite.close());

test('تبدیل تاریخ شمسی و میلادی رفت‌وبرگشت درست است', () => {
  assert.deepEqual([...utils.g2j(2026, 3, 21)], [1405, 1, 1]);
  assert.deepEqual([...utils.j2g(1403, 12, 30)], [2025, 3, 20]);
  for (let d = new Date(Date.UTC(2015, 0, 1)); d.getUTCFullYear() < 2045; d.setUTCDate(d.getUTCDate() + 1)) {
    const g = [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
    assert.deepEqual([...utils.j2g(...utils.g2j(...g))], g);
  }
});

test('ارقام فارسی و عربی به انگلیسی تبدیل می‌شوند', () => {
  assert.equal(utils.toEnDigits('۰۹۱۲٣٤٥'), '0912345');
  assert.equal(utils.toEnDigits('۱٬۵۰۰٫۵'), '1500.5');
});

test('رویداد لغوشده و پایان‌یافته بسته حساب می‌شود', () => {
  assert.ok(utils.isEventOver({ status: 'cancelled' }));
  assert.ok(utils.isEventOver({ status: 'completed' }));
  assert.ok(!utils.isEventOver({ status: 'confirmed', end_date: null }));
});

test('آدرس خراب، مسیریاب را متوقف نمی‌کند', () => {
  assert.deepEqual(router.parse('#/%').parts, ['%']);
  assert.deepEqual(router.parse('#/events/12/%E0%A4%A').parts, ['events', '12', '%E0%A4%A']);
  assert.deepEqual(router.parse('#/events/12/finance?x=1').parts, ['events', '12', 'finance']);
});

test('خواندن فایل CSV مهمانان', () => {
  const [a] = csv.parseGuestCsv('\uFEFFنام,تلفن,سازمان,دسته\nبهنام رضایی,09121234567,شرکت الف,VIP');
  assert.deepEqual(a, { full_name: 'بهنام رضایی', phone: '09121234567', organization: 'شرکت الف', category: 'VIP' });
  assert.equal(csv.parseGuestCsv('بهنام رضایی,09121234567').length, 1, 'سطر اولِ بدون عنوان نباید حذف شود');
  assert.equal(csv.parseGuestCsv('نام;نام خانوادگی\nسارا;احمدی')[0].full_name, 'سارا احمدی');
  assert.equal(csv.parseGuestCsv('نام\n' + Array.from({ length: 7001 }, (_, i) => `م${i}`).join('\n')).length, 7001);
});

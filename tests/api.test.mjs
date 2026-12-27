// تست سرور روی یک دیتابیس آزمایشی. همه جدول‌های آن دیتابیس پاک می‌شود، پس نامش باید به _test ختم شود:
//   TEST_DB_NAME=event_test TEST_DB_USER=root TEST_DB_PASS=... npm test
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { TEST_DB_NAME: NAME = '', TEST_DB_USER = 'root', TEST_DB_PASS = '', TEST_DB_HOST = '127.0.0.1', TEST_PORT = '8099' } = process.env;
const skip = NAME ? false : 'TEST_DB_NAME تعیین نشده است';
if (NAME && !/^\w+_test$/.test(NAME)) throw new Error('نام دیتابیس آزمایشی باید به _test ختم شود؛ همه جدول‌هایش پاک می‌شود.');
const BASE = `http://127.0.0.1:${TEST_PORT}/api.php`;
const PASS = 'Kx8!start-pass', KEY = 'test-setup-key-1234';
let dir, server;
const php = (v) => `'${String(v).replace(/[\\']/g, '\\$&')}'`;

class Client {
  cookie = '';
  async call(action, body, params = {}) {
    const res = await fetch(`${BASE}?${new URLSearchParams({ action, ...params })}`, {
      method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'EventMaster', Cookie: this.cookie },
    });
    for (const c of res.headers.getSetCookie()) this.cookie = c.split(';')[0];
    return { status: res.status, data: await res.json() };
  }
  async ok(...a) { const r = await this.call(...a); assert.equal(r.status, 200, `${a[0]}: ${JSON.stringify(r.data)}`); return r.data; }
}
const admin = new Client();
const event = async (extra = {}) => (await admin.ok('create_event', { title: 'رویداد آزمایشی', start_date: '2030-05-01T18:00', end_date: '2030-05-01T22:00', guest_count: 10, ...extra })).id;
const detail = (id, c = admin) => c.ok('get_event_detail', null, { id });

before(async () => {
  if (skip) return;
  dir = mkdtempSync(join(tmpdir(), 'evm-test-'));
  cpSync('backend', join(dir, 'site'), { recursive: true, filter: (p) => !/inc[\\/](config\.php|sessions|logs)/.test(p) });
  writeFileSync(join(dir, 'site/inc/config.php'), `<?php return ['db'=>['host'=>${php(TEST_DB_HOST)},'name'=>${php(NAME)},'user'=>${php(TEST_DB_USER)},'pass'=>${php(TEST_DB_PASS)}],'force_https'=>false,'setup_key'=>${php(KEY)},'storage_dir'=>${php(join(dir, 'data'))}];`);
  writeFileSync(join(dir, 'reset.php'), `<?php $c=(require ${php(join(dir, 'site/inc/config.php'))})['db'];$p=new PDO("mysql:host={$c['host']};dbname={$c['name']}",$c['user'],$c['pass']);foreach($p->query('SHOW TABLES')->fetchAll(PDO::FETCH_COLUMN) as $t)$p->exec("DROP TABLE \`$t\`");`);
  execFileSync('php', [join(dir, 'reset.php')]);
  server = spawn('php', ['-S', `127.0.0.1:${TEST_PORT}`, '-t', join(dir, 'site')], { stdio: 'ignore', env: { ...process.env, PHP_CLI_SERVER_WORKERS: '4' }, detached: true });
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + '?action=me'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  await admin.ok('setup_admin', { setup_key: KEY, full_name: 'مدیر', username: 'boss', password: PASS });
});
after(() => {
  if (server) try { process.kill(-server.pid); } catch { /* تمام شده است */ }
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test('بدون ورود به داده‌ها دسترسی نیست', { skip }, async () => {
  assert.equal((await new Client().call('get_events')).status, 401);
  assert.equal((await new Client().call('login', { username: 'boss', password: 'wrong' })).status, 401);
});

test('پرداخت، ویرایش و بازپرداخت', { skip }, async () => {
  const id = await event();
  await admin.ok('add_adhoc_service', { event_id: id, name: 'سالن', price: '1000000' });
  await admin.ok('add_payment', { event_id: id, amount: '600000', paid_at: '2030-01-01' });
  const p = (await detail(id)).payments[0];
  await admin.ok('edit_payment', { id: p.id, amount: '500000', paid_at: '2030-01-02', method: 'چک' });
  assert.equal((await admin.call('add_payment', { event_id: id, amount: '500001', is_refund: true })).status, 400, 'بازپرداخت بیشتر از دریافتی');
  const r = await admin.ok('add_payment', { event_id: id, amount: '200000', is_refund: true });
  assert.equal(r.fin.paid, 300000);
  assert.equal(r.fin.remaining, 700000);
  assert.equal((await admin.call('delete_payment', { id: p.id })).status, 400, 'حذف پرداختی که بازپرداخت دارد');
  const row = (await admin.ok('get_events')).find((e) => Number(e.id) === id);
  assert.deepEqual(row.fin, (await detail(id)).fin, 'فهرست و پرونده باید یک عدد نشان دهند');
});

test('عدد بزرگ در فاکتور خطای قابل فهم می‌دهد', { skip }, async () => {
  const id = await event();
  await admin.ok('add_adhoc_service', { event_id: id, name: 'الف', price: '9999999999999' });
  const s = (await detail(id)).services[0];
  assert.equal((await admin.call('update_finance_item', { service_id: s.id, qty: 1000000, unit_price: '9999999999999' })).status, 400);
});

test('موبایل و شبا بررسی و یکدست می‌شوند', { skip }, async () => {
  const add = (x) => admin.call('add_master_item', { type: 'staff', full_name: 'همکار', is_shadow: true, ...x });
  for (const bad of [{ phone: '12345' }, { phone: 'abc' }, { iban: 'IR12' }, { iban: 'IR820540102680020817909003' }]) assert.equal((await add(bad)).status, 400, JSON.stringify(bad));
  const { data } = await add({ phone: '۰۹۱۲ ۱۲۳ ۴۵۶۷', phone2: '021-88776655', iban: 'IR82 0540 1026 8002 0817 9090 02' });
  const u = (await admin.ok('get_master_data')).staff.find((x) => Number(x.id) === data.id);
  assert.deepEqual([u.phone, u.phone2, u.iban], ['09121234567', '02188776655', 'IR820540102680020817909002']);
});

test('ورود مهمان: تکراری با ارقام فارسی و سقف ردیف', { skip }, async () => {
  const id = await event();
  const r = await admin.ok('import_guests', { event_id: id, rows: [{ full_name: 'علی', phone: '09121234567' }, { full_name: 'علي', phone: '۰۹۱۲۱۲۳۴۵۶۷' }, { full_name: 'علی', phone: '+989121234567' }, { full_name: 'علی', phone: '' }] });
  assert.deepEqual([r.added, r.skipped], [2, 2]);
  assert.equal((await admin.call('import_guests', { event_id: id, rows: Array.from({ length: 5001 }, (_, i) => ({ full_name: 'م' + i })) })).status, 400);
});

test('یک کارت فقط یک بار پذیرش می‌شود', { skip }, async () => {
  const id = await event();
  const g = (await admin.ok('save_guest', { event_id: id, full_name: 'سارا' })).id;
  const second = new Client(); await second.ok('login', { username: 'boss', password: PASS });
  const rs = await Promise.all([admin, second].map((c) => c.ok('guest_checkin', { event_id: id, guest_id: g })));
  assert.deepEqual(rs.map((r) => r.status).sort(), ['already', 'ok']);
});

test('رویداد بایگانی‌شده در تقویم تداخل نمی‌سازد', { skip }, async () => {
  const venue_id = (await admin.ok('add_master_item', { type: 'venue', name: 'سالن', address: 'تهران', gps_link: 'https://maps.example/x' })).id;
  const a = await event({ venue_id }), b = await event({ venue_id });
  const conflicts = async () => (await admin.ok('get_calendar', null, { from: '2030-05-01', to: '2030-05-31' })).filter((e) => [a, b].includes(Number(e.id))).flatMap((e) => e.conflicts).length;
  assert.equal(await conflicts(), 2);
  await admin.ok('archive_events', { event_ids: [b] });
  assert.equal(await conflicts(), 0);
  assert.equal((await detail(a)).event.venue_address, 'تهران');
});

test('قالب ویرایش می‌شود و موعد وظایفش حفظ می‌شود', { skip }, async () => {
  const src = await event();
  await admin.ok('add_quick_task', { event_id: src, title: 'چیدمان', timing: 'روز رویداد', due_at: '2030-05-01T16:00' });
  const tpl = (await admin.ok('duplicate_event', { event_id: src, title: 'قالب', as_template: true })).id;
  const t = (await detail(tpl)).tasks[0];
  await admin.ok('update_task_info', { task_id: t.id, title: 'چیدمان سالن', role_tag: 'فنی', timing_tag: t.timing_tag });
  const made = (await admin.ok('duplicate_event', { event_id: tpl, title: 'جدید', start_date: '2030-06-10T10:00' })).id;
  const n = (await detail(made)).tasks[0];
  assert.deepEqual([n.title, n.due_at], ['چیدمان سالن', '2030-06-10 08:00:00']);
});

// تست سرور روی یک دیتابیس آزمایشی. همه جدول‌های آن دیتابیس پاک می‌شود، پس نامش باید به _test ختم شود:
//   TEST_DB_NAME=event_test TEST_DB_USER=root TEST_DB_PASS=... npm test
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
  writeFileSync(join(dir, 'reset.php'), `<?php $c=(require ${php(join(dir, 'site/inc/config.php'))})['db'];$p=new PDO("mysql:host={$c['host']};dbname={$c['name']}",$c['user'],$c['pass']);foreach($p->query('SHOW TABLES')->fetchAll(PDO::FETCH_COLUMN) as $t)$p->exec("DROP TABLE \`$t\`");if(isset($argv[1]))$p->exec('CREATE TABLE wp_posts (id int)');`);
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

test('فهرست آماده: ورود، ساختار درست و اتصال وظیفه به سرویس', { skip }, async () => {
  const info = await admin.ok('catalog_info');
  assert.equal((await admin.call('catalog_import', { expected_services: info.current.services + 1 })).status, 409);
  await admin.ok('add_master_item', { type: 'service', name: 'سرویس قدیمی', packages: [{ name: 'الف', price: '1000', tasks: [] }] });
  const { current } = await admin.ok('catalog_info');
  assert.equal(current.priced, 1);
  const r = await admin.ok('catalog_import', { expected_services: current.services });
  assert.ok(r.backup, 'پیش از حذف باید پشتیبان ساخته شود');
  const md = await admin.ok('get_master_data');
  assert.equal(md.services.length, info.new.services);
  assert.ok(!md.services.some((s) => s.name === 'سرویس قدیمی'));
  assert.equal(new Set(md.services.map((s) => s.name)).size, md.services.length, 'نام تکراری');
  // کار این سرویس‌ها پیش از پایان رویداد تمام می‌شود
  const before = ['طراحی هویت بصری رویداد', 'دعوت و پیگیری مهمانان', 'مجوزها و بیمه رویداد', 'اطلاع‌رسانی و تبلیغات رویداد', 'کلیپ و موشن‌گرافیک صحنه', 'صبحانه', 'آب معدنی با برچسب اختصاصی', 'کارت شناسایی مهمان', 'بلیت سفر'];
  for (const s of md.services) {
    for (const p of JSON.parse(s.packages)) {
      const at = `${s.name} / ${p.name}`;
      assert.equal(p.price, null, at);
      assert.ok(p.tasks.length >= 3 && p.desc, at);
      assert.ok(`${s.name} - ${p.name}`.length <= 100, at);
      assert.ok(before.includes(s.name) || p.tasks.some((t) => t.from_end), `${at}: کاری برای حین یا پایان رویداد ندارد`);
      const key = (t) => (t.from_end ? 1e7 : 0) + t.due;
      for (const t of p.tasks) if (t.dep) assert.ok(key(p.tasks.find((x) => x.title === t.dep)) <= key(t), `${at}: ${t.title}`);
    }
  }

  const svc = (n) => md.services.find((s) => s.name === n).id;
  const id = await event({ guest_count: 120, selected_services: [
    { service_id: svc('عکاسی رویداد'), package_index: 0, qty: 2 }, { service_id: svc('شام'), package_index: 0, qty: 7 }, { service_id: svc('مدیریت و هماهنگی رویداد'), package_index: 0, qty: 9 }] });
  let d = await detail(id);
  assert.deepEqual(d.services.map((s) => [s.qty, s.unit]), [[2, 'روز'], [120, 'مهمان'], [1, 'پروژه']]);
  const row = d.services[0].id;
  const back = () => d.tasks.find((t) => t.event_service_id === row && t.title.startsWith('کپی همه کارت‌ها'));
  assert.equal(back().due_at, '2030-05-02 01:00:00', '۳ ساعت بعد از پایان');
  const put = (end) => admin.ok('update_event_details', { event_id: id, guest_count: 120, start_date: '2030-05-01T18:00', end_date: end });
  await put('2030-05-03T20:00'); d = await detail(id);
  assert.equal(back().due_at, '2030-05-03 23:00:00', 'با پایان رویداد جابجا می‌شود');
  // ویرایش عنوان نباید موعد را از پایان رویداد جدا کند
  await admin.ok('update_task_info', { task_id: back().id, title: 'کپی همه کارت‌ها (ویرایش)', timing_tag: back().timing_tag, due_at: '2030-05-03T23:00' });
  await put('2030-05-01T22:00'); d = await detail(id);
  assert.equal(back().due_at, '2030-05-02 01:00:00');

  const copy = (await admin.ok('duplicate_event', { event_id: id, title: 'کپی', start_date: '2030-07-01T08:00', end_date: '2030-07-02T08:00' })).id;
  const c = await detail(copy);
  const ct = c.tasks.find((t) => t.title.startsWith('کپی همه کارت‌ها'));
  assert.deepEqual([ct.event_service_id, ct.due_at], [c.services[0].id, '2030-07-02 11:00:00']);

  const n = d.tasks.length;
  const add = await admin.ok('add_event_service', { event_id: id, service_id: svc('کیک رویداد'), package_index: 0, qty: 3 });
  d = await detail(id);
  assert.equal(d.tasks.length, n + add.tasks);
  const first = d.tasks.find((t) => t.event_service_id === row);
  await admin.ok('update_task', { task_id: first.id, is_done: true });
  const count = d.tasks.filter((t) => t.event_service_id === row).length;
  assert.equal((await admin.ok('delete_finance_item', { service_id: row, delete_tasks: true })).tasks_deleted, count - 1, 'کار انجام‌شده می‌ماند');
  d = await detail(id);
  assert.equal(d.tasks.find((t) => t.id === first.id).event_service_id, null);
});

// آخرین تست: دیتابیس آزمایشی را خالی می‌کند
test('نصب از مرورگر', { skip }, async () => {
  const site = join(dir, 'fresh'), cfg = join(site, 'inc/config.php'), port = Number(TEST_PORT) + 1;
  cpSync('backend', site, { recursive: true, filter: (p) => !/inc[\\/](config\.php|sessions|logs)/.test(p) });
  const s2 = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', site], { stdio: 'ignore' });
  const send = async (action, body) => {
    const r = await fetch(`http://127.0.0.1:${port}/api.php?action=${action}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'X-Requested-With': 'EventMaster' } });
    return { status: r.status, data: await r.json() };
  };
  try {
    for (let i = 0; i < 50; i++) { try { await send('me'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    const me = (await send('me')).data;
    assert.ok(me.needs_install && me.checks.every((c) => c.ok), JSON.stringify(me));
    assert.equal((await send('get_events')).status, 503);
    const db = { db_host: TEST_DB_HOST, db_name: NAME, db_user: TEST_DB_USER, db_pass: TEST_DB_PASS };
    assert.equal((await send('install_check', { ...db, db_host: 'evil.example.com' })).status, 400);
    assert.match((await send('install_check', { ...db, db_pass: 'wrong' })).data.error, /رمز دیتابیس/);
    // دیتابیس دارای اطلاعات: فقط وصل می‌شود
    assert.equal((await send('install_check', db)).data.existing, true);
    assert.equal((await send('install', db)).data.existing, true);
    assert.equal((await send('login', { username: 'boss', password: PASS })).data.user.username, 'boss');
    assert.equal((await send('install', db)).status, 404, 'پس از نصب بسته می‌شود');
    // دیتابیس خالی: مدیر و فهرست خدمات
    rmSync(cfg); execFileSync('php', [join(dir, 'reset.php')]);
    const who = { full_name: 'مدیر تازه', username: 'first', password: PASS, with_catalog: true };
    assert.equal((await send('install', { ...db, ...who, password: '123456' })).status, 400);
    assert.ok(!existsSync(cfg), 'با رمز ضعیف چیزی نصب نمی‌شود');
    const r = await send('install', { ...db, ...who });
    assert.deepEqual([r.status, r.data.user?.is_admin, r.data.services], [200, true, 79], JSON.stringify(r.data));
    // دیتابیس برنامه دیگر
    rmSync(cfg); execFileSync('php', [join(dir, 'reset.php'), 'other']);
    assert.match((await send('install_check', db)).data.error, /برنامه دیگری/);
  } finally { s2.kill(); }
});

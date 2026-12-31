// تست سرور روی یک دیتابیس آزمایشی. همه جدول‌های آن دیتابیس پاک می‌شود، پس نامش باید به _test ختم شود:
//   TEST_DB_NAME=event_test TEST_DB_USER=root TEST_DB_PASS=... npm test
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

// ---------- نسخه ۹ ----------
const upload = async (action, fields, name, text, cookie = '') => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  fd.append('file', new Blob([text]), name);
  const r = await fetch(`${BASE}?action=${action}`, { method: 'POST', body: fd, headers: { 'X-Requested-With': 'EventMaster', Cookie: cookie } });
  return { status: r.status, data: await r.json() };
};
const staff = async (username, extra = {}) => {
  const { id } = await admin.ok('add_master_item', { type: 'staff', full_name: username, username, password: PASS, phone: '09120000001', ...extra });
  const c = new Client(); await c.ok('login', { username, password: PASS });
  if ((await c.ok('me')).user.must_change_password) await c.ok('change_password', { current_password: PASS, new_password: PASS + '2' });
  c.id = id; return c;
};
const cron = () => execFileSync('php', [join(dir, 'site/cron.php')], { encoding: 'utf8' });
const sms = async () => (await admin.ok('sms_log')).map((m) => m.message);
const msgs = async (c) => (await c.ok('get_notifications')).map((n) => n.message);
let ali, sara;

test('باز شدن کار، تغییر زمان و نپذیرفتن کار خبر می‌دهد', { skip }, async () => {
  [ali, sara] = [await staff('ali'), await staff('sara')];
  await admin.ok('save_settings', { sms_provider: 'log', sms_on_unlock: true, sms_on_change: true, sms_on_client: true });
  const id = await event();
  const svc = (await admin.ok('get_master_data')).services.find((x) => x.name === 'عکاسی رویداد');
  await admin.ok('add_event_service', { event_id: id, service_id: svc.id, package_index: 0 });
  const all = (await detail(id)).tasks, b = all.find((t) => t.depends_on_id && !all.find((x) => x.id === t.depends_on_id).depends_on_id), a = all.find((t) => t.id === b.depends_on_id);
  const bNow = async () => (await detail(id)).tasks.find((t) => t.id === b.id);
  await admin.ok('update_task', { task_id: a.id, assignee_id: ali.id });
  await admin.ok('update_task', { task_id: b.id, assignee_id: sara.id });
  // کار قفل هم گزارش مانع می‌پذیرد
  await sara.ok('update_task', { task_id: b.id, has_issue: true, issue_note: 'وسیله نداریم' });
  for (let i = 0; i < 2; i++) await ali.ok('update_task', { task_id: a.id, is_done: true });
  assert.equal((await msgs(sara)).filter((m) => m.includes('نوبت شماست')).length, 1, 'ارسال دوباره همان تیک خبر دوباره نمی‌سازد');
  assert.ok((await sms()).some((m) => m.includes('نوبت شماست')));
  const e = (await detail(id)).event;
  await admin.ok('update_event_details', { event_id: id, title: e.title, guest_count: 10, start_date: '2030-05-02T19:30', end_date: '2030-05-02T23:00' });
  const m = (await msgs(sara)).find((x) => x.includes('زمان تازه'));
  assert.match(m, /۱۲ اردیبهشت ۱۴۰۹ ساعت ۱۹:۳۰ تا ۲۳:۰۰/);
  await sara.ok('respond_task', { task_id: b.id, accept: false, note: 'مسافرتم' });
  assert.equal((await bNow()).accept_state, 'declined');
  assert.ok((await msgs(admin)).some((x) => x.includes('مسافرتم')));
  assert.equal((await ali.call('respond_task', { task_id: b.id, accept: true })).status, 403);
  await admin.ok('update_task', { task_id: b.id, assignee_id: ali.id });
  assert.equal((await bNow()).accept_state, null, 'پاسخ نفر قبلی به متصدی تازه نمی‌رسد');
  assert.equal((await ali.ok('respond_task', { event_id: id })).accepted, 1);
});

test('برنامه روز، حضور و تجهیزات', { skip }, async () => {
  const id = await event();
  const p1 = (await admin.ok('save_program', { event_id: id, title: 'ورود مهمانان', starts_at: '2030-05-01T17:30', duration_min: 30, client_visible: true })).id;
  await admin.ok('save_program', { event_id: id, title: 'سخنرانی', starts_at: '2030-05-01T18:10', owner_id: sara.id });
  assert.equal((await ali.call('program_done', { id: p1, done: true })).status, 403);
  const g = (await sara.ok('get_my_tasks')).find((x) => x.event.id === id);
  assert.deepEqual([g.tasks.length, g.program.length, g.program[1].starts_at], [0, 2, '2030-05-01 18:10:00']);
  assert.equal((await sara.call('program_done', { id: p1, done: true })).status, 403, 'بخش نفر دیگر');
  await sara.ok('program_done', { id: g.program[1].id, done: true });
  assert.equal((await admin.ok('shift_program', { id: p1, minutes: 15 })).moved, 1, 'بخش انجام‌شده جابجا نمی‌شود');
  await admin.ok('save_member', { event_id: id, user_id: sara.id, call_at: '2030-05-01T16:00' });
  // با جابجایی رویداد، برنامه و ساعت حضور هم جابجا می‌شوند
  await admin.ok('update_event_details', { event_id: id, title: 'رویداد آزمایشی', guest_count: 10, start_date: '2030-05-03T18:00', end_date: '2030-05-03T22:00' });
  const d = await detail(id);
  assert.deepEqual([d.program[0].starts_at, d.members[0].call_at], ['2030-05-03 17:45:00', '2030-05-03 16:00:00']);
  await sara.ok('member_arrive', { event_id: id });
  assert.equal((await sara.call('member_arrive', { event_id: id, user_id: ali.id })).status, 403);
  const q = (await admin.ok('save_equipment', { event_id: id, name: 'بی‌سیم', qty: 10 })).id;
  assert.equal((await sara.call('move_equipment', { id: q, step: 'back' })).status, 400);
  await sara.ok('move_equipment', { id: q, step: 'out' });
  await sara.ok('move_equipment', { id: q, step: 'back', qty: 8 });
  assert.ok((await msgs(admin)).some((m) => m.includes('کسری تجهیزات: 2')));
  const copy = await detail((await admin.ok('duplicate_event', { event_id: id, title: 'کپی', start_date: '2030-07-01T10:00' })).id);
  assert.deepEqual([copy.program[0].starts_at, copy.program[1].done_at, copy.equipment[0].out_at], ['2030-07-01 09:45:00', null, null]);
  await admin.ok('delete_event', { event_id: id, confirm_title: 'رویداد آزمایشی' });
});

test('روز نبودن در هشدار تداخل دیده می‌شود', { skip }, async () => {
  const id = await event({ start_date: '2030-08-10T18:00', end_date: '2030-08-10T22:00' });
  await admin.ok('add_quick_task', { event_id: id, title: 'صدا', timing: 'روز رویداد' });
  await admin.ok('update_task', { task_id: (await detail(id)).tasks[0].id, assignee_id: sara.id });
  const r = await sara.ok('save_busy', { from_date: '2030-08-09', to_date: '2030-08-11', reason: 'سفر' });
  assert.deepEqual(r.conflicts, ['رویداد آزمایشی']);
  const c = (await detail(id)).conflicts;
  assert.deepEqual([c.away[sara.id], c.staff[0].away], ['سفر', 'سفر']);
  const cal = await admin.ok('get_calendar', null, { from: '2030-08-01', to: '2030-08-30' });
  assert.ok(cal.find((e) => Number(e.id) === id).conflicts.some((x) => x.includes('در دسترس نیست')));
  const b = (await sara.ok('get_my_info')).busy[0];
  await ali.ok('delete_busy', { id: b.id });
  assert.equal((await sara.ok('get_my_info')).busy.length, 1, 'بازه دیگران حذف نمی‌شود');
});

test('هزینه و اقساط در سود و یادآوری', { skip }, async () => {
  const id = await event();
  await admin.ok('add_adhoc_service', { event_id: id, name: 'سالن', price: '1000' });
  assert.equal((await admin.ok('save_expense', { event_id: id, title: 'گل', vendor: 'گل‌سرا', amount: '300' })).fin.profit, 700);
  const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  await admin.ok('save_plan', { event_id: id, title: 'بیعانه', amount: '400', due_date: day(-5) });
  await admin.ok('save_plan', { event_id: id, title: 'قسط دوم', amount: '600', due_date: day(2) });
  await admin.ok('add_payment', { event_id: id, amount: '500', paid_at: day(-6) });
  assert.deepEqual((await detail(id)).plan.map((p) => [p.state, p.remaining]), [['paid', 0], ['partial', 500]]);
  const { token } = await admin.ok('portal_enable', { event_id: id });
  await admin.ok('portal_settings', { event_id: id, contact_phone: '09121112233' });
  await admin.ok('portal_send_link', { event_id: id });
  cron(); cron();
  const mine = async () => (await sms()).filter((m) => m.includes(token));
  assert.equal((await mine()).filter((m) => m.includes('سررسید')).length, 1);
  assert.equal((await mine()).filter((m) => m.includes('تغییر کرده')).length, 0);
  await admin.ok('add_adhoc_service', { event_id: id, name: 'نور', price: '50' });
  cron();
  assert.equal((await mine()).filter((m) => m.includes('تغییر کرده')).length, 0, 'تا ثابت شدن فاکتور صبر می‌کند');
  cron(); cron();
  assert.equal((await mine()).filter((m) => m.includes('تغییر کرده')).length, 1);
  assert.equal((await sara.call('save_expense', { event_id: id, title: 'x', amount: '1' })).status, 403);
});

test('پیام، فایل و مراحل در صفحه کارفرما', { skip }, async () => {
  const id = await event(), other = await event();
  const { token } = await admin.ok('portal_enable', { event_id: id });
  const { token: t2 } = await admin.ok('portal_enable', { event_id: other });
  const guest = new Client();
  await guest.ok('portal_message', { token, name: 'نوری', kind: 'change', body: 'رنگ دکور آبی شود' });
  assert.equal((await upload('portal_upload', { token, name: 'نوری', kind: 'receipt' }, 'r.pdf', '%PDF-1')).status, 200);
  assert.equal((await upload('portal_upload', { token, name: 'نوری' }, 'x.php', '<?php')).status, 400);
  const up = await upload('upload_attachment', { event_id: id }, 'contract.pdf', '%PDF-2', admin.cookie);
  let v = await guest.ok('portal_view', null, { token });
  assert.deepEqual([v.files.length, v.messages.length, v.milestones[0].state], [1, 2, 'now']);
  assert.equal((await guest.call('portal_file', null, { token, id: up.data.id })).status, 404, 'فایل داخلی تیم');
  await admin.ok('share_attachment', { id: up.data.id, visible: true });
  assert.equal((await fetch(`${BASE}?action=portal_file&token=${token}&id=${up.data.id}`)).status, 200);
  assert.equal((await fetch(`${BASE}?action=portal_file&token=${t2}&id=${up.data.id}`)).status, 404, 'لینک رویداد دیگر');
  assert.equal((await detail(id)).unread_messages, 2);
  await admin.ok('portal_thread', null, { event_id: id });
  assert.equal((await detail(id)).unread_messages, 0);
  await admin.ok('portal_reply', { event_id: id, body: 'انجام شد' });
  v = await guest.ok('portal_view', null, { token });
  assert.equal(v.messages.at(-1).body, 'انجام شد');
  assert.ok(!JSON.stringify(v).includes('0912'), 'شماره‌ای از تیم یا مهمان بیرون نمی‌رود');
});

test('دعوت، اعلام حضور و نظرسنجی مهمان', { skip }, async () => {
  const id = await event();
  await admin.ok('save_guest', { event_id: id, full_name: 'رضا', phone: '09123334455' });
  await admin.ok('save_guest', { event_id: id, full_name: 'بی‌شماره' });
  assert.deepEqual(await admin.ok('send_invites', { event_id: id }), { success: true, sent: 1, no_phone: 1 });
  assert.equal((await admin.ok('send_invites', { event_id: id })).sent, 0, 'دوباره فرستاده نمی‌شود');
  assert.equal((await admin.call('send_invites', { event_id: id, kind: 'survey' })).status, 400);
  const g = (await admin.ok('get_guests', null, { event_id: id })).guests.find((x) => x.full_name === 'رضا');
  const pub = new Client();
  await pub.ok('invite_rsvp', { token: g.qr_token, answer: 'yes' });
  assert.equal((await pub.call('invite_survey', { token: g.qr_token, score: 5 })).status, 409);
  await admin.ok('update_event_details', { event_id: id, title: 'x', guest_count: 10, start_date: '2020-01-01T10:00', end_date: '2020-01-01T12:00' });
  assert.equal((await pub.call('invite_rsvp', { token: g.qr_token, answer: 'no' })).status, 409);
  await pub.ok('invite_survey', { token: g.qr_token, score: 4, comment: 'عالی' });
  await admin.ok('guest_checkin', { event_id: id, guest_id: g.id, ago_sec: 3600 });
  const after = (await admin.ok('get_guests', null, { event_id: id })).guests.find((x) => x.id === g.id);
  assert.deepEqual([after.rsvp, Number(after.survey_score)], ['yes', 4]);
  assert.equal((await pub.call('invite_view', null, { token: 'a'.repeat(24) })).status, 404);
});

test('اعلان گوشی: رمزنگاری استاندارد و محدودیت نشانی', { skip }, async () => {
  const ua = createECDH('prime256v1'); ua.generateKeys(); const auth = randomBytes(16);
  const keys = { p256dh: ua.getPublicKey('base64url'), auth: auth.toString('base64url') };
  assert.equal((await ali.call('push_subscribe', { endpoint: 'https://169.254.169.254/x', ...keys })).status, 400);
  assert.equal((await ali.call('push_subscribe', { endpoint: 'https://fcm.googleapis.com.evil.com/x', ...keys })).status, 400);
  const { push_key } = await ali.ok('get_my_info');
  await ali.ok('push_subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', ...keys });
  await ali.ok('push_unsubscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' });
  // همان کاری که مرورگر می‌کند: رمزگشایی بدنه و بررسی امضا
  const src = readFileSync(join(dir, 'site/cron.php'), 'utf8').split('$out = fn')[0].replaceAll('__DIR__', php(join(dir, 'site')));
  writeFileSync(join(dir, 'push.php'), `${src}\necho base64_encode(push_encrypt('سلام گوشی', '${keys.p256dh}', '${keys.auth}')), "\\n", push_vapid('https://fcm.googleapis.com/x');`);
  const [b64, vapid] = execFileSync('php', [join(dir, 'push.php')], { encoding: 'utf8' }).split('\n');
  const buf = Buffer.from(b64, 'base64'), salt = buf.subarray(0, 16), as = buf.subarray(21, 86), ct = buf.subarray(86);
  const hk = (ikm, slt, info, n) => Buffer.from(hkdfSync('sha256', ikm, slt, info, n));
  const ikm = hk(ua.computeSecret(as), auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), as]), 32);
  const d = createDecipheriv('aes-128-gcm', hk(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), hk(ikm, salt, 'Content-Encoding: nonce\0', 12));
  d.setAuthTag(ct.subarray(-16));
  assert.equal(Buffer.concat([d.update(ct.subarray(0, -16)), d.final()]).toString(), 'سلام گوشی\x02');
  const [, jwt, k] = vapid.match(/^vapid t=(\S+), k=(\S+)$/); assert.equal(k, push_key);
  const raw = Buffer.from(k, 'base64url'), [h, c, s] = jwt.split('.');
  const pub = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } });
  assert.ok(verify('sha256', Buffer.from(`${h}.${c}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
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

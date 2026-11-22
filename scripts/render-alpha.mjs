// Renders a film with a transparent background into a QuickTime (PNG codec, alpha) .mov,
// plus a preview .mp4 over a grey "your footage here" plate.
//   node scripts/render-alpha.mjs <film> [--fps 30] [--workers 6]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { spawn } from 'node:child_process'; import { createRequire } from 'node:module';
const require = createRequire('/opt/node22/lib/node_modules/');
let chromium; try { ({ chromium } = require('playwright')); } catch { ({ chromium } = await import('playwright')); }
const ROOT = process.cwd(), FILM = process.argv[2], args = process.argv.slice(3);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const FPS = Number(opt('fps', 30)), WORKERS = Number(opt('workers', 6)), W = 1080, H = 1920;
const DUR = JSON.parse(fs.readFileSync(path.join(ROOT, FILM, 'film.json'))).duration;
const OUT = path.join(ROOT, 'out', FILM); fs.mkdirSync(OUT, { recursive: true });
const server = http.createServer((q, r) => { const p = path.join(ROOT, decodeURIComponent(new URL(q.url, 'http://x').pathname));
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) { r.writeHead(404); return r.end(); }
  const t = { '.js': 'text/javascript', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2' }[path.extname(p)] || 'application/octet-stream';
  r.writeHead(200, { 'Content-Type': t }); fs.createReadStream(p).pipe(r); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/${FILM}/index.html?render=1&blur=1&fps=${FPS}&format=9x16&w=${W}&h=${H}&alpha=1`;
const browser = await chromium.launch({ args: ['--font-render-hinting=none', '--disable-lcd-text'] });
const pages = await Promise.all(Array.from({ length: WORKERS }, async () => { const p = await browser.newPage({ viewport: { width: W, height: H } });
  p.on('pageerror', (e) => console.error(e.message)); await p.goto(url); await p.waitForFunction(() => window.filmReady === true); return p; }));
const mov = path.join(OUT, `${FILM}_alpha.mov`);
const ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-',
  '-c:v', 'png', '-pix_fmt', 'rgba', mov], { stdio: ['pipe', 'inherit', 'inherit'] });
const done = new Promise((r) => ff.on('close', r));
const N = Math.round(DUR * FPS), ready = new Map(); let next = 0, write = 0, t0 = Date.now();
await Promise.all(pages.map(async (p) => { while (next < N) { while (next - write > WORKERS * 4) await new Promise((r) => setTimeout(r, 5));
  const i = next++; await p.evaluate((t) => window.seek(t), i / FPS);
  ready.set(i, await p.screenshot({ type: 'png', omitBackground: true }));
  while (ready.has(write)) { const b = ready.get(write); ready.delete(write); write++; if (!ff.stdin.write(b)) await new Promise((r) => ff.stdin.once('drain', r));
    if (write % 150 === 0) process.stdout.write(`\r${write}/${N} ${(write / ((Date.now() - t0) / 1000)).toFixed(1)} fps`); } } }));
ff.stdin.end(); await done; await browser.close(); server.close();
console.log(`\n-> ${path.relative(ROOT, mov)}`);

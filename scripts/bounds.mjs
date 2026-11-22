// Scan a film every STEP s with no background and report frames whose drawn content leaves the frame/safe area.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const { chromium } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const ROOT = process.cwd(), FILM = process.argv[2], STEP = Number(process.argv[3] || 0.1);
const server = http.createServer((q, r) => { const p = path.join(ROOT, decodeURIComponent(new URL(q.url, 'http://x').pathname));
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': { '.js': 'text/javascript', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2' }[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(r); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 1080, height: 1920 } });
await pg.goto(`http://127.0.0.1:${server.address().port}/${FILM}/index.html?render=1&blur=0&format=9x16&w=1080&h=1920&alpha=1&nobg=1`);
await pg.waitForFunction(() => window.filmReady === true);
const dur = await pg.evaluate(() => window.DURATION);
const rows = [];
for (let t = 0; t < dur; t += STEP) {
  const bb = await pg.evaluate((t) => { window.seek(t); const c = document.getElementById('film'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1; const W = c.width;
    for (let y = 0; y < c.height; y += 2) for (let x = 0; x < W; x += 2) if (d[(y * W + x) * 4 + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return x1 < 0 ? null : [x0, y0, x1, y1]; }, t);
  rows.push([+t.toFixed(2), bb]);
}
const bad = rows.filter(([, bb]) => bb && (bb[0] < 40 || bb[2] > 1040 || bb[1] < 230 || bb[3] > 1500));
for (const [t, bb] of bad) console.log(t.toFixed(2), bb.join(','));
await b.close(); server.close();

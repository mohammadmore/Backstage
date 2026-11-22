// Find discontinuities: frames that differ from the mean of their neighbours (2nd difference).
// Smooth motion scores low; snaps, re-randomised art and cut-ins score high.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const { chromium } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const ROOT = process.cwd(), FILM = process.argv[2], FPS = Number(process.argv[3] || 30), A = Number(process.argv[4] || 0), B = Number(process.argv[5] || 1e9);
const server = http.createServer((q, r) => { const p = path.join(ROOT, decodeURIComponent(new URL(q.url, 'http://x').pathname));
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': { '.js': 'text/javascript', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2' }[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(r); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 1080, height: 1920 } });
await pg.goto(`http://127.0.0.1:${server.address().port}/${FILM}/index.html?render=1&blur=0&format=9x16&w=1080&h=1920&alpha=1&nobg=1`);
await pg.waitForFunction(() => window.filmReady === true);
const dur = Math.min(B, await pg.evaluate(() => window.DURATION));
await pg.evaluate(() => { const s = document.createElement('canvas'); s.width = 216; s.height = 384; window._s = s.getContext('2d', { willReadFrequently: true }); });
const frames = [];
for (let f = Math.round(A * FPS); f < dur * FPS; f++) {
  frames.push(await pg.evaluate((t) => { window.seek(t); const c = window._s; c.clearRect(0, 0, 216, 384); c.drawImage(document.getElementById('film'), 0, 0, 216, 384);
    return Array.from(c.getImageData(0, 0, 216, 384).data.filter((_, i) => i % 4 !== 3 || true)); }, f / FPS));
}
const out = [];
for (let i = 1; i < frames.length - 1; i++) {
  const a = frames[i - 1], m = frames[i], c = frames[i + 1]; let s = 0;
  for (let k = 0; k < m.length; k++) s += Math.abs(m[k] - (a[k] + c[k]) / 2);
  out.push([(Math.round(A * FPS) + i) / FPS, s / m.length]);
}
out.sort((x, y) => y[1] - x[1]);
for (const [t, s] of out.slice(0, Number(process.env.TOP || 40)).sort((x, y) => x[0] - y[0])) console.log(t.toFixed(2), s.toFixed(2));
await b.close(); server.close();

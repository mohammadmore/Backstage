// GTA Trend Motion: a pure function of time. window.seek(t) paints frame t.
// The grid is 1 beat = 1 second (beats.json), so u == seconds of the voice track (docs/voice.srt).
// Intro (0-15.3) and outro (53.5-end) are transparent overlays for the presenter's own footage;
// 15.3-53.5 is full-frame motion. docs/shotlist.md is the plan this file follows.
import * as M from './lib/motion.js';

const { W, H, E, prog, lerp, clamp, springU, springKeys, SPRING, wobble, ring, font, rrect, hash01, noise1, bump, mix, TAU } = M;

const C = {
  ink: '#12061F', night: '#1A0A30', plum: '#2E0F4A', violet: '#6B2FD6',
  pink: '#FF3EA5', orange: '#FF9A3C', white: '#FFFFFF', mute: '#B9A8D6',
};
const DISPLAY = 'Display', UI = 'UI';
// Model name on the Flow tag: the voice says «آمنی ۱.۲». Change here if the UI spells it differently.
const MODEL = 'Omni 1.2';

// Full-frame section (seconds)
const FF_IN = 15.18, FF_OUT = 53.32, WIPE = 0.36;

// ---------------------------------------------------------------- helpers
const xo = (u, t1, d = 0.3) => E.inCubic(prog(u, t1, t1 + d));      // exit progress 0..1
const sp = (u, t0, c = SPRING.bouncy) => springU(u, t0, c);

function T(ctx, str, x, y, size, o = {}) {
  const { f = DISPLAY, w = 400, color = C.white, align = 'center', stroke = 0, sc = C.ink, shadow = 0, shc = sc } = o;
  ctx.save();
  ctx.font = font(size, w, f); ctx.direction = 'rtl'; ctx.textAlign = align; ctx.lineJoin = 'round';
  if (shadow) { ctx.fillStyle = shc; ctx.fillText(str, x + shadow * 0.5, y + shadow); if (stroke) { ctx.lineWidth = stroke; ctx.strokeStyle = shc; ctx.strokeText(str, x + shadow * 0.5, y + shadow); } }
  if (stroke) { ctx.lineWidth = stroke; ctx.strokeStyle = sc; ctx.strokeText(str, x, y); }
  ctx.fillStyle = color; ctx.fillText(str, x, y);
  ctx.restore();
}
function tw(ctx, str, size, f = DISPLAY, w = 400) { ctx.save(); ctx.font = font(size, w, f); ctx.direction = 'rtl'; const m = ctx.measureText(str).width; ctx.restore(); return m; }

// Scale k about (x, y) with a little rotation, then draw.
function at(ctx, x, y, k, fn, rot = 0) {
  if (k <= 0.001) return;
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.scale(k, k); fn(); ctx.restore();
}

// A line of words that pop in one by one, right to left. times[i] = when word i lands.
function words(ctx, str, cx, y, size, times, o = {}, exitK = 0) {
  const ws = str.split(' '), space = size * 0.28;
  const widths = ws.map((s) => tw(ctx, s, size, o.f, o.w));
  const total = widths.reduce((a, b) => a + b, 0) + space * (ws.length - 1);
  let cur = cx + total / 2;
  ws.forEach((s, i) => {
    const wc = cur - widths[i] / 2; cur -= widths[i] + space;
    const t0 = times[Math.min(i, times.length - 1)];
    const kk = springU(o.u, t0 - 0.06, SPRING.bouncy);
    if (kk <= 0) return;
    const dy = (1 - kk) * size * 0.5 - exitK * 260;
    ctx.save(); ctx.globalAlpha *= clamp(kk * 3) * (1 - exitK);
    at(ctx, wc, y + dy, Math.max(0, kk), () => T(ctx, s, 0, 0, size, o), (1 - clamp(kk)) * -0.12);
    ctx.restore();
  });
  return total;
}

// ---------------------------------------------------------------- icons (all drawn, no emoji)
function star(ctx, x, y, r, fillc, strokec, lw = 8) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
  ctx.closePath(); ctx.lineJoin = 'round';
  if (strokec) { ctx.lineWidth = lw; ctx.strokeStyle = strokec; ctx.stroke(); }
  if (fillc) { ctx.fillStyle = fillc; ctx.fill(); }
}
function eye(ctx, x, y, s, c) {
  ctx.save(); ctx.translate(x, y); ctx.strokeStyle = c; ctx.fillStyle = c; ctx.lineWidth = s * 0.12;
  ctx.beginPath(); ctx.moveTo(-s, 0); ctx.quadraticCurveTo(0, -s * 0.9, s, 0); ctx.quadraticCurveTo(0, s * 0.9, -s, 0); ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, s * 0.32, 0, TAU); ctx.fill(); ctx.restore();
}
function clock(ctx, x, y, r, c, a) {
  ctx.save(); ctx.translate(x, y); ctx.strokeStyle = c; ctx.lineWidth = r * 0.18; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -r * 0.6); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * r * 0.5, Math.sin(a) * r * 0.5); ctx.stroke(); ctx.restore();
}
function pinShape(ctx, x, y, s, c, inner = C.white) {
  ctx.save(); ctx.translate(x, y);
  ctx.beginPath(); ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-s * 0.35, -s * 0.55, -s * 0.62, -s * 0.8, -s * 0.62, -s * 1.15);
  ctx.arc(0, -s * 1.15, s * 0.62, Math.PI, 0);
  ctx.bezierCurveTo(s * 0.62, -s * 0.8, s * 0.35, -s * 0.55, 0, 0);
  ctx.fillStyle = c; ctx.fill(); ctx.lineWidth = s * 0.08; ctx.strokeStyle = C.ink; ctx.stroke();
  ctx.beginPath(); ctx.arc(0, -s * 1.15, s * 0.26, 0, TAU); ctx.fillStyle = inner; ctx.fill(); ctx.restore();
}
function check(ctx, x, y, s, c, p = 1, lw = 0.22) {
  ctx.save(); ctx.translate(x, y); ctx.strokeStyle = c; ctx.lineWidth = s * lw; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const pts = [[-0.5, 0], [-0.15, 0.35], [0.55, -0.4]]; const L1 = 0.5, L2 = 1.06, L = L1 + L2, d = p * L;
  ctx.beginPath(); ctx.moveTo(pts[0][0] * s, pts[0][1] * s);
  if (d <= L1) { const q = d / L1; ctx.lineTo(lerp(pts[0][0], pts[1][0], q) * s, lerp(pts[0][1], pts[1][1], q) * s); }
  else { ctx.lineTo(pts[1][0] * s, pts[1][1] * s); const q = (d - L1) / L2; ctx.lineTo(lerp(pts[1][0], pts[2][0], q) * s, lerp(pts[1][1], pts[2][1], q) * s); }
  ctx.stroke(); ctx.restore();
}
function cross(ctx, x, y, s, c, p = 1) {
  ctx.save(); ctx.translate(x, y); ctx.strokeStyle = c; ctx.lineWidth = s * 0.22; ctx.lineCap = 'round';
  const a = clamp(p * 2), b = clamp(p * 2 - 1);
  ctx.beginPath(); ctx.moveTo(-s * 0.45, -s * 0.45); ctx.lineTo(lerp(-0.45, 0.45, a) * s, lerp(-0.45, 0.45, a) * s); ctx.stroke();
  if (b > 0) { ctx.beginPath(); ctx.moveTo(s * 0.45, -s * 0.45); ctx.lineTo(lerp(0.45, -0.45, b) * s, lerp(-0.45, 0.45, b) * s); ctx.stroke(); }
  ctx.restore();
}
function play(ctx, x, y, s, c) { ctx.beginPath(); ctx.moveTo(x - s * 0.4, y - s * 0.55); ctx.lineTo(x + s * 0.6, y); ctx.lineTo(x - s * 0.4, y + s * 0.55); ctx.closePath(); ctx.fillStyle = c; ctx.fill(); }
function warnIcon(ctx, x, y, s) {
  ctx.save(); ctx.translate(x, y); ctx.beginPath(); ctx.moveTo(0, -s); ctx.lineTo(s * 1.1, s * 0.85); ctx.lineTo(-s * 1.1, s * 0.85); ctx.closePath();
  ctx.lineJoin = 'round'; ctx.lineWidth = s * 0.25; ctx.strokeStyle = C.pink; ctx.fillStyle = C.pink; ctx.stroke(); ctx.fill();
  ctx.fillStyle = C.ink; rrect(ctx, -s * 0.1, -s * 0.45, s * 0.2, s * 0.75, s * 0.1); ctx.fill(); ctx.beginPath(); ctx.arc(0, s * 0.55, s * 0.12, 0, TAU); ctx.fill(); ctx.restore();
}
function bubble(ctx, x, y, w, h, c) {
  rrect(ctx, x - w / 2, y - h / 2, w, h, h * 0.45); ctx.fillStyle = c; ctx.fill();
  ctx.beginPath(); ctx.moveTo(x + w * 0.18, y + h / 2 - 2); ctx.lineTo(x + w * 0.32, y + h / 2 + h * 0.32); ctx.lineTo(x + w * 0.02, y + h / 2 - 2); ctx.fill();
}
function thumbtack(ctx, x, y, s, c, rot = 0.5) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.fillStyle = c; ctx.strokeStyle = c; ctx.lineCap = 'round';
  rrect(ctx, -s * 0.35, -s, s * 0.7, s * 0.55, s * 0.12); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-s * 0.6, -s * 0.42); ctx.lineTo(s * 0.6, -s * 0.42); ctx.lineWidth = s * 0.22; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, -s * 0.4); ctx.lineTo(0, s * 0.5); ctx.lineWidth = s * 0.12; ctx.stroke(); ctx.restore();
}
function filmIcon(ctx, x, y, s, c) {
  ctx.save(); ctx.translate(x, y); ctx.fillStyle = c; rrect(ctx, -s, -s * 0.7, s * 2, s * 1.4, s * 0.2); ctx.fill();
  ctx.fillStyle = C.ink; for (let i = 0; i < 4; i++) { rrect(ctx, -s * 0.85 + i * s * 0.47, -s * 0.6, s * 0.25, s * 0.2, 3); ctx.fill(); rrect(ctx, -s * 0.85 + i * s * 0.47, s * 0.4, s * 0.25, s * 0.2, 3); ctx.fill(); }
  play(ctx, 0, 0, s * 0.55, C.ink); ctx.restore();
}
function person(ctx, x, y, s, c, hair = 0) {
  ctx.save(); ctx.translate(x, y); ctx.fillStyle = c;
  if (hair) { ctx.beginPath(); ctx.ellipse(0, -s * 1.25, s * 0.5, s * 0.62, 0, 0, TAU); ctx.fill(); rrect(ctx, -s * 0.5, -s * 1.3, s, s * 0.9, s * 0.3); ctx.fill(); }
  ctx.beginPath(); ctx.arc(0, -s * 1.3, s * 0.38, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-s * 0.85, 0); ctx.quadraticCurveTo(-s * 0.85, -s * 0.75, 0, -s * 0.78); ctx.quadraticCurveTo(s * 0.85, -s * 0.75, s * 0.85, 0); ctx.closePath(); ctx.fill();
  ctx.restore();
}
function monitor(ctx, x, y, w, h, frameC = C.white) {
  ctx.fillStyle = frameC; rrect(ctx, x - w / 2 - 16, y - h / 2 - 16, w + 32, h + 32, 22); ctx.fill();
  rrect(ctx, x - w * 0.08, y + h / 2 + 10, w * 0.16, 70, 6); ctx.fill();
  rrect(ctx, x - w * 0.22, y + h / 2 + 72, w * 0.44, 18, 9); ctx.fill();
}
function plane(ctx, x, y, s, c) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(-0.35); ctx.fillStyle = c;
  ctx.beginPath(); ctx.moveTo(-s, -s * 0.1); ctx.lineTo(s, -s * 0.75); ctx.lineTo(s * 0.35, s * 0.8); ctx.lineTo(-s * 0.05, s * 0.15); ctx.closePath(); ctx.fill();
  ctx.fillStyle = C.ink; ctx.globalAlpha *= 0.35; ctx.beginPath(); ctx.moveTo(-s * 0.05, s * 0.15); ctx.lineTo(s, -s * 0.75); ctx.lineTo(s * 0.05, s * 0.55); ctx.closePath(); ctx.fill(); ctx.restore();
}
function store(ctx, x, y, s, c) {
  ctx.save(); ctx.translate(x, y); ctx.fillStyle = c;
  rrect(ctx, -s * 0.8, -s * 0.1, s * 1.6, s * 0.95, s * 0.08); ctx.fill();
  for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.moveTo(-s + i * s * 0.5, -s * 0.75); ctx.lineTo(-s + (i + 1) * s * 0.5, -s * 0.75); ctx.lineTo(-s + (i + 1) * s * 0.5, -s * 0.25); ctx.arc(-s + (i + 0.5) * s * 0.5, -s * 0.25, s * 0.25, 0, Math.PI); ctx.closePath(); ctx.fillStyle = i % 2 ? C.pink : c; ctx.fill(); }
  ctx.fillStyle = C.ink; rrect(ctx, -s * 0.2, s * 0.25, s * 0.4, s * 0.6, 4); ctx.fill(); ctx.restore();
}

// A dark chip with a pink edge, RTL: icon on the right, text left of it.
function chip(ctx, x, y, label, size, k, icon, o = {}) {
  if (k <= 0.001) return;
  const pad = size * 0.55, iw = icon ? size * 1.25 : 0;
  const w = tw(ctx, label, size, o.f || UI, o.w || 900) + pad * 2 + iw, h = size * 1.75;
  at(ctx, x, y, k, () => {
    ctx.fillStyle = o.bg || C.ink; rrect(ctx, -w / 2, -h / 2, w, h, h / 2); ctx.fill();
    ctx.lineWidth = 5; ctx.strokeStyle = o.edge || C.pink; ctx.stroke();
    if (icon) icon(w / 2 - pad - iw * 0.4, 0, size * 0.5);
    T(ctx, label, w / 2 - pad - iw, size * 0.36, size, { f: o.f || UI, w: o.w || 900, align: 'right', color: o.color || C.white });
  }, o.rot || 0);
  return w;
}

// ---------------------------------------------------------------- HITS (seconds)
const HITS = [
  [0.0, 'counter starts', 'tick+whoosh', { len: 0.4 }],
  [1.6, 'counter lands 7M', 'impact', { gain: 0.6 }],
  [1.95, 'under 20h chip', 'pop', { pitch: 'E5' }],
  [3.3, 'believe it? punch', 'thud', { gain: 0.6 }],
  [4.73, 'star 1', 'bell', { pitch: 'C6', gain: 0.6 }],
  [4.98, 'star 2', 'bell', { pitch: 'D6', gain: 0.6 }],
  [5.21, 'star 3', 'bell', { pitch: 'E6', gain: 0.6 }],
  [5.47, 'star 4', 'bell', { pitch: 'G6', gain: 0.6 }],
  [5.73, 'star 5', 'bell', { pitch: 'A6', gain: 0.6 }],
  [7.73, 'explore card in', 'whoosh', { len: 0.35 }],
  [8.0, 'store tile', 'pop', { pitch: 'A5' }],
  [9.49, 'top of explore', 'thud+coins'],
  [12.11, 'how?', 'pop', { pitch: 'D5' }],
  [13.61, 'trend', 'click'],
  [14.23, 'khafan', 'thud'],
  [15.36, 'wipe to full frame', 'whoosh', { len: 0.5, from: 500, to: 3000 }],
  [15.5, 'minimap lands', 'sub', { len: 0.5 }],
  [16.55, 'typing', 'type', { len: 1.2 }],
  [18.15, 'pin drops', 'boing', { pitch: 'G5', to: 'C5' }],
  [18.45, 'pin lands', 'thud'],
  [18.62, 'pin label', 'pop', { pitch: 'C6' }],
  [20.49, 'found it', 'impact', { gain: 0.55 }],
  [21.3, 'whip out map', 'whoosh', { len: 0.4 }],
  [22.83, 'STEP 01 stamp', 'impact', { gain: 0.65 }],
  [23.75, 'phone in', 'whoosh', { len: 0.3 }],
  [24.29, 'rec', 'blip', { pitch: 'A5' }],
  [25.95, 'warning', 'pop', { pitch: 'E5' }],
  [27.1, 'diagram figure', 'whoosh', { len: 0.35 }],
  [28.1, 'arm raises', 'boing', { pitch: 'C5', to: 'C6' }],
  [29.27, 'sight line', 'click'],
  [29.9, 'compare panel 1', 'whoosh', { len: 0.3 }],
  [30.4, 'cross', 'thud'],
  [31.79, 'compare panel 2', 'pop', { pitch: 'G5' }],
  [32.15, 'check', 'bell', { pitch: 'E6' }],
  [32.98, 'STEP 02 stamp', 'impact', { gain: 0.65 }],
  [33.55, 'card video', 'click'],
  [34.4, 'card prompt', 'click'],
  [35.6, 'pin wiggle', 'tok', { pitch: 'A5' }],
  [36.9, 'card character', 'click'],
  [38.2, 'jason', 'blip', { pitch: 'C6' }],
  [38.95, 'lucia', 'blip', { pitch: 'E6' }],
  [39.55, 'cards into flow', 'whoosh', { len: 0.45, from: 2800, to: 500 }],
  [40.2, 'flow box', 'thud'],
  [40.85, 'model tag', 'pop', { pitch: 'A5' }],
  [43.4, 'download start', 'riser', { len: 1.45 }],
  [44.9, 'downloaded', 'bell', { pitch: 'G6' }],
  [45.25, 'STEP 03 stamp', 'impact', { gain: 0.65 }],
  [46.05, 'tv in', 'whoosh', { len: 0.35 }],
  [48.1, 'play', 'pop', { pitch: 'C6' }],
  [48.95, 'tv up', 'whoosh', { len: 0.35 }],
  [50.43, 'real pin', 'thud'],
  [51.0, 'split screen', 'whoosh', { len: 0.35, from: 2400, to: 700 }],
  [52.13, 'rec self', 'blip', { pitch: 'A5' }],
  [52.95, 'mission passed', 'impact+bell', { pitch: 'C6' }],
  [53.42, 'wipe back to footage', 'whoosh', { len: 0.45, from: 3000, to: 500 }],
  [54.43, 'pc chip', 'pop', { pitch: 'D5' }],
  [55.6, '+1', 'blip', { pitch: 'C6' }],
  [55.9, '+1', 'blip', { pitch: 'D6' }],
  [56.2, '+1', 'blip', { pitch: 'E6' }],
  [56.5, '+1', 'blip', { pitch: 'G6' }],
  [56.8, '+1', 'blip', { pitch: 'A6' }],
  [59.0, 'no flow chip', 'pop', { pitch: 'G4' }],
  [61.9, 'DM button', 'thud+pop', { pitch: 'A5' }],
  [62.6, 'tap', 'click'],
  [63.05, 'we make it', 'bell', { pitch: 'E6' }],
];

// ---------------------------------------------------------------- INTRO overlay (0 - 15.3)
function intro(ctx, u) {
  // A) views counter + 20h chip (0 - 4.6)
  if (u < 5.0) {
    const k = sp(u - 0.0, -0.18, SPRING.snappy), out = xo(u, 4.45, 0.35);
    const n = Math.round(7e6 * E.outExpo(prog(u, 0.05, 1.6)));
    const punch = 1 + 0.12 * wobble(u - 1.6, 2.4, 6) + 0.1 * wobble(u - 3.3, 2.6, 6);
    const y = 430 - out * 500;
    at(ctx, W / 2, y, k * punch, () => {
      const label = n.toLocaleString('en-US');
      ctx.save(); ctx.font = font(120, 400, DISPLAY); ctx.direction = 'ltr';
      const full = ctx.measureText('7,000,000').width;
      const w = full + 220, h = 180;
      ctx.fillStyle = C.ink; rrect(ctx, -w / 2, -h / 2, w, h, 40); ctx.fill();
      ctx.lineWidth = 8; ctx.strokeStyle = C.pink; ctx.stroke();
      eye(ctx, w / 2 - 82, -4, 44, C.pink);
      ctx.textAlign = 'right'; ctx.fillStyle = C.white;
      ctx.fillText(label, w / 2 - 150, 44); ctx.restore();
    }, (1 - clamp(k)) * 0.2 + 0.03 * ring(u - 3.3, 3, 5));
    const k2 = sp(u, 1.92), shift = 175 - out * 500;
    chip(ctx, W / 2, 430 + shift, 'زیر ۲۰ ساعت!', 56, k2,
      (x, yy, s) => clock(ctx, x, yy, s * 0.8, C.pink, u * 9), { rot: -0.04 });
  }
  // B) wanted stars + «قدرت ترند GTA» (4.6 - 7.1)
  if (u > 4.5 && u < 7.4) {
    const out = xo(u, 6.85, 0.35), y = 400 - out * 450;
    const ts = [4.73, 4.98, 5.21, 5.47, 5.73];
    for (let i = 0; i < 5; i++) {
      const x = W / 2 + (2 - i) * 150;      // RTL: first star on the right
      const kin = sp(u, 4.66 + i * 0.03, SPRING.snappy);
      const lit = sp(u, ts[i], SPRING.bouncy);
      at(ctx, x, y, kin * (1 + 0.35 * clamp(lit) * Math.exp(-3 * Math.max(0, u - ts[i]))), () => {
        star(ctx, 0, 0, 62, C.ink, C.white, 9);
        if (lit > 0) at(ctx, 0, 0, lit, () => star(ctx, 0, 0, 62, C.pink, C.white, 9));
      }, (1 - clamp(kin)) * 0.6);
    }
    const kt = sp(u, 5.73, SPRING.bouncy);
    at(ctx, W / 2, y + 150, kt, () => T(ctx, 'قدرت ترند GTA', 0, 0, 96, { stroke: 14, shadow: 10, shc: C.pink }), -0.03);
  }
  // C) explore grid with your store at its heart (7.6 - 10.9)
  if (u > 7.55 && u < 11.0) {
    const k = sp(u, 7.73, SPRING.gentle), out = xo(u, 10.55, 0.35);
    const cx = W / 2, cy = 610 - out * 700;
    const g = 158, gap = 12;
    at(ctx, cx, cy, k * 1.25, () => {
      ctx.fillStyle = C.ink; rrect(ctx, -270, -270, 540, 540, 34); ctx.fill();
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
        if (r === 1 && c === 1) continue;
        const kk = sp(u, 7.8 + (r * 3 + c) * 0.035, SPRING.snappy);
        const x = (c - 1) * (g + gap), y = (r - 1) * (g + gap);
        at(ctx, x, y, kk, () => { ctx.fillStyle = mix(C.plum, C.violet, hash01(r * 3 + c, 4) * 0.6); rrect(ctx, -g / 2, -g / 2, g, g, 16); ctx.fill();
          ctx.globalAlpha = 0.35; play(ctx, 0, 0, 34, C.white); });
      }
      // center tile: the store
      const ks = sp(u, 8.0, SPRING.bouncy), big = sp(u, 9.49, SPRING.wobbly);
      const s = (1 + 0.5 * big) * ks;
      at(ctx, 0, 0, s, () => {
        ctx.fillStyle = big > 0.05 ? C.pink : C.violet; rrect(ctx, -g / 2, -g / 2, g, g, 18); ctx.fill();
        ctx.lineWidth = 7; ctx.strokeStyle = C.white; ctx.stroke();
        store(ctx, 0, -8, 46, C.white);
        T(ctx, 'فروشگاه تو', 0, 62, 28, { f: UI, w: 900 });
      }, 0.05 * ring(u - 9.49, 2, 4));
    });
    const kc = sp(u, 9.6, SPRING.bouncy);
    chip(ctx, cx, cy + 410 * k, 'کفِ اکسپلور!', 60, kc * (1 - out), null, { rot: 0.03 });
  }
  // D) lower third «چطوری بسازیم؟» + «ترند و خفن» (12 - 15.3)
  if (u > 11.9 && u < 15.6) {
    const wipeK = prog(u, FF_IN, FF_IN + WIPE);
    ctx.save(); ctx.globalAlpha = 1 - wipeK;
    words(ctx, 'چطوری بسازیم؟', W / 2, 1240, 104, [12.11, 14.59], { u, stroke: 16, shadow: 10, shc: C.ink });
    const kb = sp(u, 13.55, SPRING.bouncy);
    at(ctx, W / 2, 1370, kb, () => {
      const w = 600, h = 150;
      ctx.fillStyle = C.pink; rrect(ctx, -w / 2, -h / 2, w, h, 20); ctx.fill();
      ctx.lineWidth = 8; ctx.strokeStyle = C.ink; ctx.stroke();
    }, -0.04);
    ctx.save(); ctx.translate(W / 2, 1370); ctx.rotate(-0.04);
    words(ctx, 'ترند و خفن', 0, 38, 110, [13.61, 14.13, 14.23], { u, color: C.white, stroke: 12 });
    ctx.restore();
    ctx.restore();
  }
}

// ---------------------------------------------------------------- full-frame world
const NOBG = /[?&]nobg=1/.test(location.search);
function bg(ctx, u) {
  if (NOBG) return;
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, C.ink); g.addColorStop(0.55, C.plum); g.addColorStop(1, '#5B1250');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // striped sunset sun, drifting slowly
  const sy = 1560 + 18 * Math.sin(u * 0.4), sr = 470;
  ctx.save(); ctx.beginPath(); ctx.arc(W / 2, sy, sr, 0, TAU); ctx.clip();
  const sg = ctx.createLinearGradient(0, sy - sr, 0, sy + sr * 0.4); sg.addColorStop(0, C.orange); sg.addColorStop(1, C.pink);
  ctx.globalAlpha = 0.55; ctx.fillStyle = sg; ctx.fillRect(0, sy - sr, W, sr * 2);
  ctx.globalAlpha = 1; ctx.fillStyle = '#4A1250';
  for (let i = 0; i < 9; i++) { const yy = sy - sr * 0.15 + i * 46 + ((u * 22) % 46); ctx.fillRect(0, yy, W, 6 + i * 2.2); }
  ctx.restore();
  // perspective floor grid
  ctx.save(); ctx.globalAlpha = 0.35; ctx.strokeStyle = C.pink; ctx.lineWidth = 2;
  const hz = 1640;
  for (let i = -12; i <= 12; i++) { ctx.beginPath(); ctx.moveTo(W / 2 + i * 40, hz); ctx.lineTo(W / 2 + i * 300, H); ctx.stroke(); }
  for (let i = 0; i < 8; i++) { const p = ((i + (u * 0.8) % 1) / 8) ** 2; const yy = hz + p * (H - hz); ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(W, yy); ctx.stroke(); }
  ctx.restore();
  // a soft vignette
  const v = ctx.createRadialGradient(W / 2, H * 0.45, 300, W / 2, H * 0.45, 1200);
  v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.45)'); ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
}

// clip to the full-frame region during the wipes (diagonal edge with a pink leading band)
function ffRegion(ctx, u) {
  const sk = 380;
  if (u < FF_IN + WIPE) {      // wipe in from the right
    const p = E.inOutCubic(prog(u, FF_IN, FF_IN + WIPE));
    return { edge: lerp(W + sk, -sk - 10, p), side: 'right' };
  }
  if (u > FF_OUT) {             // wipe out to the left
    const p = E.inOutCubic(prog(u, FF_OUT, FF_OUT + WIPE));
    return { edge: lerp(W + sk, -sk - 10, p), side: 'left' };
  }
  return null;
}
function clipSide(ctx, edge, side, pad = 0) {
  const sk = 380; ctx.beginPath();
  if (side === 'right') { ctx.moveTo(edge + sk / 2 - pad, 0); ctx.lineTo(W + sk, 0); ctx.lineTo(W + sk, H); ctx.lineTo(edge - sk / 2 - pad, H); }
  else { ctx.moveTo(-sk, 0); ctx.lineTo(edge + sk / 2 + pad, 0); ctx.lineTo(edge - sk / 2 + pad, H); ctx.lineTo(-sk, H); }
  ctx.closePath();
}

// STEP stamp: big in the centre, then flies to a corner pill.
function stepStamp(ctx, u, n, title, t0, tEnd) {
  if (u < t0 - 0.05 || u > tEnd + 0.4) return;
  const k = sp(u, t0 - 0.05, SPRING.bouncy);
  const [x, y, s] = springKeys(u, [[t0, [W / 2, 880, 1]], [t0 + 0.62, [W - 150 - 150, 330, 0.36]]], SPRING.gentle);
  const out = xo(u, tEnd, 0.3);
  at(ctx, x, y - out * 400, k * s, () => {
    const w = 740, h = 400;
    ctx.fillStyle = C.ink; rrect(ctx, -w / 2, -h / 2, w, h, 40); ctx.fill();
    ctx.lineWidth = 12; ctx.strokeStyle = C.pink; ctx.stroke();
    ctx.save(); ctx.font = font(205, 400, DISPLAY); ctx.textAlign = 'center'; ctx.direction = 'ltr';
    ctx.fillStyle = C.pink; ctx.fillText(`STEP 0${n}`, 8, 52); ctx.fillStyle = C.white; ctx.fillText(`STEP 0${n}`, 0, 40); ctx.restore();
    T(ctx, title, 0, 160, 92, { color: C.white });
  }, (1 - clamp(k)) * 0.25 - 0.03);
}

// Caption under the stage: one strong line in the UI face on an ink band.
function caption(ctx, u, str, t0, t1, y = 1420, size = 74) {
  if (u < t0 - 0.1 || u > t1 + 0.4) return;
  const k = sp(u, t0, SPRING.snappy), out = xo(u, t1, 0.3);
  const w = tw(ctx, str, size, UI, 900) + 90, h = size * 1.7;
  at(ctx, W / 2 + out * -900, y, k, () => {
    ctx.fillStyle = C.ink; rrect(ctx, -w / 2, -h / 2, w, h, 24); ctx.fill();
    ctx.fillStyle = C.pink; rrect(ctx, w / 2 - 16, -h / 2, 16, h, 6); ctx.fill();
    T(ctx, str, 0, size * 0.36, size, { f: UI, w: 900 });
  });
}

// ---- S2 minimap (15.4 - 21.5)
function mapInside(ctx, u, R) {
  ctx.fillStyle = '#2A1740'; ctx.fillRect(-R, -R, R * 2, R * 2);
  ctx.save(); ctx.rotate(0.35 + u * 0.03); const z = 1.0 * (1.35 / 1.0) ** prog(u, 15.4, 21.4); ctx.scale(z, z);
  ctx.fillStyle = '#3B2366'; ctx.beginPath(); ctx.ellipse(-R * 0.7, R * 0.6, R * 0.6, R * 0.4, 0.4, 0, TAU); ctx.fill();   // water
  for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) {
    const h = hash01(i * 31 + j, 7); if (h < 0.18) continue;
    ctx.fillStyle = h > 0.85 ? '#4E2D7A' : '#3A2358';
    rrect(ctx, i * 80 + 8, j * 80 + 8, 64, 64, 6); ctx.fill();
  }
  ctx.strokeStyle = '#8D6CC4'; ctx.lineWidth = 10;
  ctx.beginPath(); ctx.moveTo(-R * 1.4, 40); ctx.bezierCurveTo(-100, -30, 100, 140, R * 1.4, 60); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-40, -R * 1.4); ctx.lineTo(0, R * 1.4); ctx.stroke();
  ctx.restore();
}
function sMap(ctx, u) {
  if (u < 15.3 || u > 21.75) return;
  const k = sp(u, 15.42, SPRING.gentle), out = E.inCubic(prog(u, 21.3, 21.6));
  const cx = W / 2 - out * 1100, cy = 900, R = 340;
  at(ctx, cx, cy, k, () => {
    ctx.beginPath(); ctx.arc(0, 0, R + 26, 0, TAU); ctx.fillStyle = C.pink; ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, R + 12, 0, TAU); ctx.fillStyle = C.ink; ctx.fill();
    ctx.save(); ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU); ctx.clip(); mapInside(ctx, u, R);
    // radar sweep
    ctx.rotate(u * 1.6); const sg = ctx.createConicGradient(0, 0, 0); sg.addColorStop(0, 'rgba(255,62,165,0.35)'); sg.addColorStop(0.12, 'rgba(255,62,165,0)'); sg.addColorStop(1, 'rgba(255,62,165,0)');
    ctx.fillStyle = sg; ctx.fillRect(-R, -R, R * 2, R * 2); ctx.restore();
    // player arrow at centre
    ctx.save(); ctx.rotate(-0.2); ctx.beginPath(); ctx.moveTo(0, -26); ctx.lineTo(18, 18); ctx.lineTo(0, 8); ctx.lineTo(-18, 18); ctx.closePath(); ctx.fillStyle = C.white; ctx.fill(); ctx.restore();
    // the pin: drops at 18.15
    const pk = sp(u, 18.15, SPRING.bouncy);
    if (pk > 0) {
      const px = 120, py = -70, drop = (1 - clamp(pk)) * -500;
      for (let i = 0; i < 2; i++) { const rp = prog(u, 18.45 + i * 0.35, 19.6 + i * 0.35); if (rp > 0 && rp < 1) { ctx.beginPath(); ctx.ellipse(px, py, 20 + rp * 120, (20 + rp * 120) * 0.45, 0, 0, TAU); ctx.lineWidth = 6 * (1 - rp); ctx.strokeStyle = C.pink; ctx.stroke(); } }
      ctx.save(); ctx.translate(px, py + drop); const sq = 0.18 * wobble(u - 18.45, 2.5, 5); ctx.scale(1 + sq, 1 - sq); pinShape(ctx, 0, 0, 74, C.pink); ctx.restore();
    }
  });
  // label above the pin, outside the map clip
  const kl = sp(u, 18.62, SPRING.bouncy);
  chip(ctx, cx + 120, cy - 270, 'محل کار یا زندگیِ تو', 50, kl * k, (x, y, s) => pinShape(ctx, x, y + s * 0.7, s * 0.9, C.pink), { rot: -0.03 });
  // typed line above
  const typed = 'یه روز، کاملاً اتفاقی...';
  const ch = [...typed]; const nT = Math.floor(ch.length * prog(u, 16.55, 17.9));
  if (nT > 0) {
    ctx.save(); ctx.globalAlpha = 1 - out;
    T(ctx, ch.slice(0, nT).join(''), W / 2, 420, 80, { f: UI, w: 900, stroke: 0 });
    if (Math.floor(u * 3) % 2 === 0 && nT < ch.length) { ctx.fillStyle = C.pink; ctx.fillRect(W / 2 - tw(ctx, ch.slice(0, nT).join(''), 80, UI, 900) / 2 - 18, 350, 8, 84); }
    ctx.restore();
  }
  // found it
  const kf2 = sp(u, 20.49, SPRING.bouncy);
  at(ctx, W / 2 - out * 1100, 1400, kf2, () => {
    T(ctx, 'توی GTA پیداش کردی!', 0, 0, 96, { color: C.white, stroke: 18, sc: C.ink, shadow: 14, shc: C.pink });
  }, -0.04 + 0.05 * ring(u - 20.49, 2, 4));
}

// ---- S3 STEP 01 (21.4 - 32.95)
function streetScene(ctx, x, y, w, h, u, gameLook = true) {
  ctx.save(); rrect(ctx, x, y, w, h, 0); ctx.clip();
  const sky = ctx.createLinearGradient(0, y, 0, y + h);
  if (gameLook) { sky.addColorStop(0, '#FF7BB6'); sky.addColorStop(0.55, C.orange); sky.addColorStop(1, '#3B1450'); }
  else { sky.addColorStop(0, '#AFC3D6'); sky.addColorStop(0.6, '#D9DEE3'); sky.addColorStop(1, '#5D6670'); }
  ctx.fillStyle = sky; ctx.fillRect(x, y, w, h);
  const off = u * 40, base = Math.floor(off / 110), frac = off - base * 110;
  for (let i = -1; i < Math.ceil(w / 110) + 2; i++) {
    const idx = base + i;
    const bh = h * (0.25 + 0.3 * hash01(idx, 3));
    const bx = x + i * 110 - frac;
    ctx.fillStyle = gameLook ? '#2A0E3E' : '#6E7883'; ctx.fillRect(bx, y + h * 0.72 - bh, 96, bh);
    ctx.fillStyle = gameLook ? 'rgba(255,200,120,0.8)' : 'rgba(255,255,255,0.5)';
    for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) if (hash01(idx * 13 + r * 3 + c, 9) > 0.45) ctx.fillRect(bx + 12 + c * 28, y + h * 0.72 - bh + 16 + r * 32, 14, 18);
  }
  ctx.fillStyle = gameLook ? '#1A0A26' : '#4A525B'; ctx.fillRect(x, y + h * 0.72, w, h * 0.28);
  ctx.strokeStyle = gameLook ? C.pink : '#E8E8E8'; ctx.lineWidth = 6; ctx.setLineDash([30, 26]); ctx.lineDashOffset = u * 120;
  ctx.beginPath(); ctx.moveTo(x, y + h * 0.86); ctx.lineTo(x + w, y + h * 0.86); ctx.stroke(); ctx.setLineDash([]);
  ctx.restore();
}
function phoneFrame(ctx, x, y, w, h, u, rec) {
  ctx.fillStyle = C.ink; rrect(ctx, x - 22, y - 22, w + 44, h + 44, 56); ctx.fill();
  ctx.lineWidth = 6; ctx.strokeStyle = C.white; ctx.stroke();
  ctx.save(); rrect(ctx, x, y, w, h, 38); ctx.clip(); streetScene(ctx, x, y, w, h, u, false);
  if (rec) {
    ctx.fillStyle = 'rgba(0,0,0,0.5)'; rrect(ctx, x + w / 2 - 110, y + 30, 220, 64, 32); ctx.fill();
    if (Math.floor(u * 2) % 2 === 0) { ctx.beginPath(); ctx.arc(x + w / 2 - 66, y + 62, 14, 0, TAU); ctx.fillStyle = '#FF3B3B'; ctx.fill(); }
    const s = Math.max(0, Math.floor((u - 24.29))); ctx.save(); ctx.font = font(40, 700, UI); ctx.direction = 'ltr'; ctx.fillStyle = C.white; ctx.textAlign = 'left'; ctx.fillText(`00:0${Math.min(9, s)}`, x + w / 2 - 40, y + 76); ctx.restore();
  }
  ctx.restore();
}
function sStep1(ctx, u) {
  if (u < 21.4 || u > 32.9) return;
  const wipeOut = E.inCubic(prog(u, 32.55, 32.85));
  ctx.save(); ctx.translate(-wipeOut * 1200, 0);
  // phone recording (23.7 - 27.1), then it flies into the figure's hand
  if (u < 29.95) {
    const k = sp(u, 23.75, SPRING.gentle);
    const toFig = prog(u, 26.95, 27.45);
    const hand = figHand(u);
    const px = lerp(W / 2, hand[0], E.inOutCubic(toFig)), py = lerp(880, hand[1], E.inOutCubic(toFig));
    const s = lerp(1, 0.2, E.inOutCubic(toFig));
    const land = prog(u, 27.3, 27.5);
    if (u > 23.6 && land < 1) { ctx.save(); ctx.globalAlpha *= 1 - land; at(ctx, px, py, k * s, () => phoneFrame(ctx, -210, -380, 420, 760, u, u > 24.29), (1 - clamp(k)) * 0.15 + toFig * -0.2); ctx.restore(); }
  }
  caption(ctx, u, 'از مکان خودت فیلم بگیر', 24.2, 25.45);
  // warning chip 25.95
  const kw = sp(u, 25.95, SPRING.bouncy), wo = xo(u, 27.0, 0.25);
  if (u > 25.9 && u < 27.3) chip(ctx, W / 2, 1420 - wo * 50, 'حواست باشه!', 70, kw * (1 - wo), (x, y, s) => warnIcon(ctx, x, y, s * 0.7), { rot: 0.03 });
  // diagram (27.0 - 29.95)
  if (u > 26.9 && u < 30.3) {
    const out = E.inCubic(prog(u, 29.75, 30.05));
    ctx.save(); ctx.translate(0, -out * 1300);
    figure(ctx, u);
    caption(ctx, u, 'بالاتر از سر، رو به پایین', 28.0, 29.6, 1420, 72);
    ctx.restore();
  }
  // comparison (29.85 - 32.9)
  if (u > 29.8) compare(ctx, u);
  ctx.restore();
}
// side-view figure: the phone in its raised hand
const FIG = { x: 330, y: 1260 };
const RAISE = (u) => E.inOutCubic(prog(u, 28.0, 28.85));
const TILT = (u) => E.inOutCubic(prog(u, 28.25, 29.1));
function figHand(u) {
  const a = lerp(-0.35, -1.95, RAISE(u));   // arm angle: forward -> up and behind the head
  const sx = FIG.x + 10, sy = FIG.y - 330;
  return [sx + Math.cos(a) * 200, sy + Math.sin(a) * 200];
}
function figure(ctx, u) {
  const k = sp(u, 27.05, SPRING.gentle);
  ctx.save(); ctx.globalAlpha *= clamp(k * 2);
  const { x, y } = FIG; const off = (1 - clamp(k)) * -300;
  ctx.translate(off, 0);
  ctx.strokeStyle = C.white; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = 26;
  ctx.beginPath(); ctx.moveTo(x - 40, y); ctx.lineTo(x, y - 210); ctx.lineTo(x + 40, y); ctx.stroke();       // legs
  ctx.beginPath(); ctx.moveTo(x, y - 210); ctx.lineTo(x + 10, y - 360); ctx.stroke();                         // torso
  ctx.beginPath(); ctx.arc(x + 16, y - 430, 52, 0, TAU); ctx.fillStyle = C.white; ctx.fill();                  // head
  const [hx, hy] = figHand(u);
  ctx.beginPath(); ctx.moveTo(x + 10, y - 330); ctx.lineTo(hx, hy); ctx.stroke();                              // arm
  // face direction (looking right), so "behind" reads
  ctx.beginPath(); ctx.moveTo(x + 64, y - 440); ctx.lineTo(x + 84, y - 424); ctx.lineTo(x + 62, y - 416); ctx.fillStyle = C.white; ctx.fill();
  // head-height guide
  ctx.setLineDash([14, 14]); ctx.lineWidth = 4; ctx.strokeStyle = C.mute;
  ctx.beginPath(); ctx.moveTo(x - 190, y - 430); ctx.lineTo(x + 470, y - 430); ctx.stroke(); ctx.setLineDash([]);
  T(ctx, 'سر', x + 500, y - 418, 44, { f: UI, w: 700, color: C.mute, align: 'left' });
  // arrow up from head line to the phone, behind the head
  const up = E.inOutCubic(prog(u, 28.3, 28.9));
  if (up > 0) { const ax = hx - 75, ay = lerp(y - 430, hy + 20, up);
    ctx.strokeStyle = C.pink; ctx.lineWidth = 10; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(ax, y - 430); ctx.lineTo(ax, ay); ctx.stroke();
    ctx.fillStyle = C.pink; ctx.beginPath(); ctx.moveTo(ax - 20, ay + 6); ctx.lineTo(ax, ay - 26); ctx.lineTo(ax + 20, ay + 6); ctx.fill(); }
  // the phone in side profile; lens on the face it looks out of. It tilts down as the arm goes up.
  const th = lerp(0, 0.6, TILT(u));
  // tilt arc: shows the head of the camera turning down
  const ta = prog(u, 28.25, 29.1);
  if (ta > 0 && u < 29.6) {
    ctx.save(); ctx.globalAlpha *= 1 - prog(u, 29.3, 29.6); ctx.strokeStyle = C.white; ctx.lineWidth = 6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(hx, hy, 95, -0.15, lerp(-0.15, 0.75, ta)); ctx.stroke();
    const ea = lerp(-0.15, 0.75, ta), ex = hx + Math.cos(ea) * 95, ey = hy + Math.sin(ea) * 95;
    ctx.translate(ex, ey); ctx.rotate(ea + Math.PI / 2); ctx.fillStyle = C.white; ctx.beginPath(); ctx.moveTo(-14, -12); ctx.lineTo(14, 0); ctx.lineTo(-14, 12); ctx.fill(); ctx.restore();
  }
  // sight cone along the lens direction: from behind and above, the head and the street ahead are in frame
  const cp = E.outCubic(prog(u, 29.15, 29.6));
  if (cp > 0) {
    const L = 640 * cp;
    ctx.fillStyle = 'rgba(255,62,165,0.22)'; ctx.beginPath(); ctx.moveTo(hx, hy);
    ctx.lineTo(hx + Math.cos(th - 0.32) * L, hy + Math.sin(th - 0.32) * L); ctx.lineTo(hx + Math.cos(th + 0.32) * L, hy + Math.sin(th + 0.32) * L); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = C.pink; ctx.lineWidth = 5; ctx.setLineDash([16, 12]); ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx + Math.cos(th) * L * 0.9, hy + Math.sin(th) * L * 0.9); ctx.stroke(); ctx.setLineDash([]);
  }
  ctx.save(); ctx.globalAlpha *= prog(u, 27.3, 27.5); ctx.translate(hx, hy); ctx.rotate(th);
  ctx.fillStyle = C.pink; rrect(ctx, -13, -56, 26, 112, 8); ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = C.ink; ctx.stroke();
  ctx.beginPath(); ctx.arc(13, -36, 8, 0, TAU); ctx.fillStyle = C.ink; ctx.fill();
  ctx.restore();
  ctx.strokeStyle = C.mute; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(x - 180, y + 14); ctx.lineTo(x + 600, y + 14); ctx.stroke();  // ground
  ctx.restore();
}
function compare(ctx, u) {
  const panels = [
    { t: 29.9, x: W / 2 + 225, label: 'زاویه‌ی چشم', good: false, mark: 30.4 },
    { t: 31.79, x: W / 2 - 225, label: 'زاویه‌ی بازی', good: true, mark: 32.15 },
  ];
  const pw = 370, ph = 600, cy = 860;
  for (const p of panels) {
    const k = sp(u, p.t, SPRING.snappy);
    at(ctx, p.x, cy, k, () => {
      ctx.fillStyle = C.ink; rrect(ctx, -pw / 2 - 12, -ph / 2 - 12, pw + 24, ph + 24, 34); ctx.fill();
      ctx.lineWidth = 8; ctx.strokeStyle = p.good ? C.pink : C.mute; ctx.stroke();
      ctx.save(); rrect(ctx, -pw / 2, -ph / 2, pw, ph, 24); ctx.clip();
      // eye level: horizon in the middle, nobody in frame. game: horizon high, character's back in frame.
      const hzY = p.good ? -ph * 0.22 : 0;
      ctx.fillStyle = p.good ? '#FF8FC4' : '#AFC3D6'; ctx.fillRect(-pw / 2, -ph / 2, pw, ph / 2 + hzY);
      ctx.fillStyle = p.good ? '#3B1450' : '#5D6670'; ctx.fillRect(-pw / 2, hzY, pw, ph);
      ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(-40, hzY); ctx.lineTo(-180, ph / 2); ctx.moveTo(40, hzY); ctx.lineTo(180, ph / 2); ctx.stroke();
      if (p.good) person(ctx, 0, ph / 2 + 30, 150, C.ink, 0);
      ctx.restore();
      T(ctx, p.label, 0, ph / 2 + 110, 64, { f: UI, w: 900, color: p.good ? C.white : C.mute });
      const mk = prog(u, p.mark, p.mark + 0.3);
      if (mk > 0) {
        const ks = sp(u, p.mark, SPRING.bouncy);
        at(ctx, 0, -ph / 2 - 10, ks, () => {
          ctx.beginPath(); ctx.arc(0, 0, 64, 0, TAU); ctx.fillStyle = p.good ? C.pink : C.mute; ctx.fill(); ctx.lineWidth = 8; ctx.strokeStyle = C.ink; ctx.stroke();
          p.good ? check(ctx, 0, 4, 70, C.white, mk) : cross(ctx, 0, 0, 60, C.ink, mk);
        });
      }
    }, (1 - clamp(k)) * (p.good ? -0.2 : 0.2));
  }
}

// ---- S4 STEP 02 (32.95 - 45.3)
function card(ctx, x, y, k, title, sub, iconFn, o = {}) {
  const w = 820, h = 210;
  at(ctx, x, y, k, () => {
    ctx.fillStyle = C.ink; rrect(ctx, -w / 2, -h / 2, w, h, 30); ctx.fill();
    ctx.lineWidth = 6; ctx.strokeStyle = o.hot ? C.pink : 'rgba(255,255,255,0.25)'; ctx.stroke();
    ctx.fillStyle = C.plum; rrect(ctx, w / 2 - 190, -h / 2 + 25, 160, 160, 24); ctx.fill();
    iconFn(w / 2 - 110, 0);
    T(ctx, title, w / 2 - 230, -12, 70, { align: 'right' });
    T(ctx, sub, w / 2 - 230, 64, 46, { f: UI, w: 700, color: C.mute, align: 'right' });
  }, o.rot || 0);
}
function sStep2(ctx, u) {
  if (u < 33.3 || u > 45.6) return;
  const toFlow = E.inOutCubic(prog(u, 39.45, 40.05));
  const boxK = sp(u, 39.75, SPRING.bouncy);
  const exitAll = E.inCubic(prog(u, 45.05, 45.35));
  ctx.save(); ctx.translate(-exitAll * 1200, 0);
  const rows = [
    { t: 33.55, y: 720, title: 'ویدیوی خودت', sub: 'همونی که الان گرفتی', icon: (x, y) => filmIcon(ctx, x, y, 52, C.white) },
    { t: 34.4, y: 970, title: 'پرامپت', sub: 'از کامنت اولِ پین‌شده', icon: (x, y) => { bubble(ctx, x, y, 110, 74, C.white); thumbtack(ctx, x + 50, y - 46, 36, C.pink, 0.5 + 0.35 * ring(u - 35.6, 3, 3)); } },
    { t: 36.9, y: 1220, title: 'کاراکتر شیت', sub: '', icon: (x, y) => {
      const lu = sp(u, 38.95, SPRING.snappy);
      person(ctx, x, y + 60, 62, mix(C.white, C.mute, clamp(lu)), 0);
      ctx.save(); ctx.globalAlpha *= clamp(lu); person(ctx, x, y + 60, 62, C.pink, 1); ctx.restore();
    } },
  ];
  if (u < 40.2) rows.forEach((r, i) => {
    const k = sp(u, r.t, SPRING.snappy);
    if (k <= 0) return;
    const tx = lerp(W / 2, W / 2, toFlow), ty = lerp(r.y, 1180, toFlow), ts = lerp(1, 0.15, toFlow);
    let sub = r.sub;
    if (i === 2) sub = u < 38.93 ? 'جیسون' : 'لوسیا';
    if (i === 2) sub = (u < 38.1 ? 'جیسون یا لوسیا' : u < 38.93 ? 'جیسون' : 'لوسیا');
    ctx.save(); ctx.globalAlpha *= 1 - clamp((toFlow - 0.7) / 0.3);
    card(ctx, tx + (1 - clamp(k)) * -900, ty, ts, r.title, sub, r.icon, { hot: (i === 1 && u > 35.6 && u < 36.6) || (i === 2 && u > 38.1) });
    ctx.restore();
  });
  // Flow box: arrives at the bottom, then rises to the centre
  if (u > 39.6) {
    const [by, bs] = springKeys(u, [[39.6, [1180, 0.85]], [40.75, [860, 1]]], SPRING.gentle);
    const pulse = 1 + 0.08 * wobble(u - 40.2, 2.4, 5);
    at(ctx, W / 2, by, boxK * bs * pulse, () => {
      const w = 760, h = 560;
      const gg = ctx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2); gg.addColorStop(0, C.pink); gg.addColorStop(1, C.violet);
      ctx.fillStyle = gg; rrect(ctx, -w / 2 - 12, -h / 2 - 12, w + 24, h + 24, 52); ctx.fill();
      ctx.fillStyle = C.ink; rrect(ctx, -w / 2, -h / 2, w, h, 42); ctx.fill();
      ctx.save(); ctx.font = font(190, 400, DISPLAY); ctx.textAlign = 'center'; ctx.direction = 'ltr'; ctx.fillStyle = C.white; ctx.fillText('Flow', 0, lerp(70, 10, sp(u, 40.85, SPRING.gentle))); ctx.restore();
      // generating shimmer (41.5 - 43.3), then the download bar
      if (u > 40.85) {
        const g = sp(u, 40.85, SPRING.gentle), tk = sp(u, 40.9, SPRING.snappy);
        at(ctx, 0, lerp(-120, -190, g), tk, () => {
          ctx.save(); ctx.font = font(52, 900, UI); ctx.direction = 'ltr'; const tw2 = ctx.measureText(MODEL).width + 70;
          ctx.fillStyle = C.pink; rrect(ctx, -tw2 / 2, -42, tw2, 84, 42); ctx.fill(); ctx.fillStyle = C.ink; ctx.textAlign = 'center'; ctx.fillText(MODEL, 0, 18); ctx.restore();
        });
        const bw = 560 * clamp(g), bh = 44, byy = 140;
        ctx.save(); ctx.globalAlpha *= clamp(g * 1.4);
        ctx.fillStyle = 'rgba(255,255,255,0.12)'; rrect(ctx, -bw / 2, byy, bw, bh, 22); ctx.fill();
        if (u < 43.35) {
          const sh = ((u * 0.9) % 1);
          ctx.save(); rrect(ctx, -bw / 2, byy, bw, bh, 22); ctx.clip();
          const sg = ctx.createLinearGradient(-bw / 2 + (sh * 2 - 0.5) * bw, 0, -bw / 2 + (sh * 2) * bw, 0);
          sg.addColorStop(0, 'rgba(255,62,165,0)'); sg.addColorStop(0.5, 'rgba(255,62,165,0.9)'); sg.addColorStop(1, 'rgba(255,62,165,0)');
          ctx.fillStyle = sg; ctx.fillRect(-bw / 2, byy, bw, bh); ctx.restore();
          T(ctx, 'در حال ساخت...', 0, byy + 120, 50, { f: UI, w: 700, color: C.mute });
        } else {
          const dp = E.inOutCubic(prog(u, 43.4, 44.85));
          ctx.fillStyle = C.pink; rrect(ctx, bw / 2 - bw * dp, byy, Math.max(bh, bw * dp), bh, 22); ctx.fill();
          const pct = Math.round(dp * 100);
          T(ctx, u < 44.9 ? `دانلود... ${pct.toLocaleString('fa-IR')}٪` : 'دانلود شد!', 0, byy + 120, 54, { f: UI, w: 900, color: u < 44.9 ? C.white : C.pink });
        }
        ctx.restore();
      }
    });
    // a big download badge pops on completion
    const dk = sp(u, 44.9, SPRING.bouncy);
    at(ctx, W / 2 + 330, by - 280, dk * boxK, () => {
      ctx.beginPath(); ctx.arc(0, 0, 80, 0, TAU); ctx.fillStyle = C.pink; ctx.fill(); ctx.lineWidth = 10; ctx.strokeStyle = C.ink; ctx.stroke();
      check(ctx, 0, 6, 86, C.white, prog(u, 44.95, 45.2));
    });
  }
  ctx.restore();
}

// ---- S5 STEP 03 (45.2 - 53.5)
function sStep3(ctx, u) {
  if (u < 45.6) return;
  // TV (46.0 - 49.0), then it rises and shrinks to make room for the path
  const k = sp(u, 46.05, SPRING.gentle);
  const [ty, ts] = springKeys(u, [[46, [820, 1]], [48.95, [640, 0.58]]], SPRING.gentle);
  const splitIn = E.inOutCubic(prog(u, 50.95, 51.35));
  if (u < 51.4) {
    ctx.save(); ctx.globalAlpha *= 1 - splitIn;
    at(ctx, W / 2, ty, k * ts, () => {
      const w = 860, h = 520;
      monitor(ctx, 0, 0, w, h, C.white);
      ctx.save(); rrect(ctx, -w / 2, -h / 2, w, h, 10); ctx.clip();
      streetScene(ctx, -w / 2, -h / 2, w, h, u, true);
      person(ctx, 0, h / 2 + 10 + 6 * Math.abs(Math.sin(u * 7)), 120, C.ink, 1);
      const pk = sp(u, 48.1, SPRING.bouncy), po = prog(u, 48.6, 48.85);
      if (pk > 0 && po < 1) { ctx.globalAlpha *= 1 - po; ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(-w / 2, -h / 2, w, h); at(ctx, 0, 0, pk * (1 + po * 0.6), () => { ctx.beginPath(); ctx.arc(0, 0, 90, 0, TAU); ctx.fillStyle = C.pink; ctx.fill(); play(ctx, 8, 0, 80, C.white); }); }
      ctx.restore();
    });
    caption(ctx, u, 'روی تی‌وی یا PC پخشش کن', 46.4, 48.85);
    // path from the TV to the real place, a walker along it
    if (u > 48.95) {
      const pp = E.inOutCubic(prog(u, 49.1, 50.4));
      const P0 = [W / 2, 880], P1 = [W / 2 - 420, 1050], P2 = [W / 2 + 320, 1150], P3 = [W / 2 + 120, 1400];
      const bz = (t) => [0, 1].map((j) => (1 - t) ** 3 * P0[j] + 3 * (1 - t) ** 2 * t * P1[j] + 3 * (1 - t) * t * t * P2[j] + t ** 3 * P3[j]);
      ctx.save(); ctx.strokeStyle = C.white; ctx.lineWidth = 12; ctx.lineCap = 'round'; ctx.setLineDash([2, 30]);
      ctx.beginPath(); for (let i = 0; i <= 40; i++) { const q = (i / 40) * pp; const [x, y] = bz(q); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.stroke(); ctx.restore();
      if (pp > 0.02 && pp < 0.99) { const [wx, wy] = bz(pp); person(ctx, wx, wy - 10 - 8 * Math.abs(Math.sin(u * 9)), 50, C.pink, 1); }
      const rk = sp(u, 50.43, SPRING.bouncy);
      if (rk > 0) { ctx.save(); const sq = 0.15 * wobble(u - 50.43, 2.5, 5); ctx.translate(P3[0], P3[1]); ctx.scale(rk * (1 + sq), rk * (1 - sq)); pinShape(ctx, 0, 0, 80, C.pink); ctx.restore(); }
      chip(ctx, P3[0] - 300, P3[1] - 60, 'مکان واقعی', 54, sp(u, 50.6, SPRING.bouncy), null, { rot: 0.03 });
    }
    ctx.restore();
  }
  // split screen: GTA | real, inside one phone (51.0 - 53.4)
  if (u > 50.95) {
    const k2 = sp(u, 50.98, SPRING.snappy);
    const out = E.inOutCubic(prog(u, 52.55, 52.95));
    if (u < 52.95) at(ctx, W / 2, 900 + out * 120, k2 * (1 - out), () => {
      const w = 600, h = 920;
      ctx.fillStyle = C.ink; rrect(ctx, -w / 2 - 22, -h / 2 - 22, w + 44, h + 44, 60); ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.white; ctx.stroke();
      ctx.save(); rrect(ctx, -w / 2, -h / 2, w, h, 40); ctx.clip();
      const sx = lerp(0.62, 0.38, E.inOutSine(prog(u, 51.3, 52.8))) * w - w / 2;
      streetScene(ctx, -w / 2, -h / 2, w, h, u, false);
      ctx.save(); ctx.beginPath(); ctx.rect(sx, -h / 2, w, h); ctx.clip(); streetScene(ctx, -w / 2, -h / 2, w, h, u, true); ctx.restore();
      ctx.fillStyle = C.white; ctx.fillRect(sx - 5, -h / 2, 10, h);
      ctx.beginPath(); ctx.arc(sx, 0, 34, 0, TAU); ctx.fill(); ctx.fillStyle = C.ink; play(ctx, sx + 10, 0, 22, C.ink); ctx.save(); ctx.translate(sx - 10, 0); ctx.scale(-1, 1); play(ctx, 0, 0, 22, C.ink); ctx.restore();
      // REC from 52.13
      if (u > 52.13) { ctx.fillStyle = 'rgba(0,0,0,0.55)'; rrect(ctx, -90, -h / 2 + 30, 180, 60, 30); ctx.fill(); if (Math.floor(u * 2.5) % 2 === 0) { ctx.beginPath(); ctx.arc(-52, -h / 2 + 60, 13, 0, TAU); ctx.fillStyle = '#FF3B3B'; ctx.fill(); }
        ctx.save(); ctx.font = font(40, 900, UI); ctx.direction = 'ltr'; ctx.fillStyle = C.white; ctx.textAlign = 'left'; ctx.fillText('REC', -28, -h / 2 + 74); ctx.restore(); }
      ctx.restore();
      T(ctx, 'واقعی', -w / 2 + 120, h / 2 + 95, 64, { f: UI, w: 900, color: C.mute });
      T(ctx, 'GTA', w / 2 - 120, h / 2 + 95, 72, { color: C.pink });
    });
  }
}

// ---- mission banner (52.95 - 54.5), straddles the wipe back to footage
function mission(ctx, u) {
  if (u < 52.85 || u > 54.7) return;
  const band = E.outExpo(prog(u, 52.9, 53.15)), out = E.inCubic(prog(u, 54.2, 54.5));
  const hgt = 300 * band * (1 - out);
  ctx.fillStyle = '#0A0312'; ctx.fillRect(0, 900 - hgt / 2, W, hgt);
  const k = sp(u, 52.95, SPRING.bouncy);
  ctx.save(); ctx.globalAlpha *= 1 - out;
  at(ctx, W / 2, 900, k, () => {
    T(ctx, 'مأموریت انجام شد!', 0, 10, 118, { color: C.pink, stroke: 14, sc: C.ink });
    T(ctx, 'حالا آپلودش کن', 0, 100, 56, { f: UI, w: 900, color: C.white });
  });
  ctx.restore();
}

// ---------------------------------------------------------------- OUTRO overlay (53.5 - end)
function outro(ctx, u) {
  // PC chip + comment pops (54.4 - 57.7)
  if (u > 54.3 && u < 57.9) {
    const k = sp(u, 54.43, SPRING.bouncy), out = xo(u, 57.45, 0.3);
    const y = 400 - out * 500;
    chip(ctx, W / 2, y, 'با PC بساز', 64, k, (x, yy, s) => { ctx.save(); ctx.translate(x, yy); monitor(ctx, 0, -s * 0.15, s * 1.3, s * 0.85, C.pink); ctx.fillStyle = C.ink; ctx.fillRect(-s * 0.65, -s * 0.57, s * 1.3, s * 0.85); ctx.restore(); }, { rot: -0.03 });
    const ts = [55.6, 55.9, 56.2, 56.5, 56.8];
    ts.forEach((t0, i) => {
      const kb = sp(u, t0, SPRING.bouncy); if (kb <= 0) return;
      const rise = E.outCubic(prog(u, t0, t0 + 1.6));
      const PX = [[-250, 0], [190, 40], [-40, 170], [280, 220], [-290, 260]];
      const x = W / 2 + PX[i][0], yy = y + 230 + PX[i][1] - rise * 60;
      ctx.save(); const shrink = 1 - E.inCubic(prog(u, t0 + 1.2, t0 + 1.5));
      at(ctx, x, yy, kb * 1.35 * shrink, () => { bubble(ctx, 0, 0, 170, 100, C.white); ctx.save(); ctx.font = font(64, 400, DISPLAY); ctx.textAlign = 'center'; ctx.direction = 'ltr'; ctx.fillStyle = C.pink; ctx.fillText('+1', 0, 24); ctx.restore(); }, (hash01(i, 8) - 0.5) * 0.3);
      ctx.restore();
    });
  }
  // «اشتراک Flow نداری؟» (59.0 - 61.1)
  if (u > 58.9 && u < 61.4) {
    const k = sp(u, 59.0, SPRING.bouncy), out = xo(u, 60.95, 0.3);
    chip(ctx, W / 2, 400 - out * 400, 'اشتراک Flow یا حوصله نداری؟', 54, k, null, { rot: 0.025 });
  }
  // DM button (61.85 - end)
  if (u > 61.75) {
    const k = sp(u, 61.9, SPRING.bouncy);
    const press = 1 - 0.08 * bump(u, 62.62, 0.12);
    const y = 1320;
    at(ctx, W / 2, y, k * press, () => {
      const w = 720, h = 170;
      ctx.fillStyle = C.ink; rrect(ctx, -w / 2 + 10, -h / 2 + 14, w, h, h / 2); ctx.fill();
      const gg = ctx.createLinearGradient(-w / 2, 0, w / 2, 0); gg.addColorStop(0, C.violet); gg.addColorStop(1, C.pink);
      ctx.fillStyle = gg; rrect(ctx, -w / 2, -h / 2, w, h, h / 2); ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.white; ctx.stroke();
      plane(ctx, w / 2 - 105, 0, 46, C.white);
      T(ctx, 'دایرکت بده', -40, 36, 104, { color: C.white });
    }, (1 - clamp(k)) * 0.15);
    // tap ripple
    const rp = prog(u, 62.6, 63.2);
    if (rp > 0 && rp < 1) { ctx.beginPath(); ctx.arc(W / 2 + 120, y + 10, 30 + rp * 160, 0, TAU); ctx.lineWidth = 10 * (1 - rp); ctx.strokeStyle = C.white; ctx.stroke(); }
    const k2 = sp(u, 63.05, SPRING.bouncy);
    at(ctx, W / 2, y - 175, k2, () => T(ctx, 'ما برات می‌سازیم', 0, 0, 84, { color: C.white, stroke: 14, sc: C.ink, shadow: 10, shc: C.pink }), -0.03);
  }
}

// ---------------------------------------------------------------- film
function fullFrame(ctx, u) {
  bg(ctx, u);
  sMap(ctx, u);
  stepStamp(ctx, u, 1, 'ضبط از مکان', 22.83, 32.55);
  sStep1(ctx, u);
  stepStamp(ctx, u, 2, 'ساخت با Flow', 32.98, 45.05);
  sStep2(ctx, u);
  stepStamp(ctx, u, 3, 'شات نهایی', 45.25, 53.1);
  sStep3(ctx, u);
}

M.film({
  fonts: [font(100, 400, DISPLAY), font(40, 700, UI), font(40, 900, UI)],
  hits: HITS,
  samples: 8,
  draw(ctx, u) {
    // overlays live outside the full-frame window (and under the wipes' uncovered side)
    if (u < FF_IN + WIPE + 0.1) intro(ctx, u);
    if (u > FF_OUT - 0.1) outro(ctx, u);
    if (u >= FF_IN && u <= FF_OUT + WIPE) {
      const r = ffRegion(ctx, u);
      ctx.save();
      if (r) { clipSide(ctx, r.edge, r.side, 0); ctx.clip(); }
      fullFrame(ctx, u);
      ctx.restore();
      if (r) {   // pink leading band on the moving edge
        const sk = 380, e = r.edge, b = 70, d = r.side === 'right' ? -b : b;
        ctx.beginPath(); ctx.moveTo(e + sk / 2, 0); ctx.lineTo(e + sk / 2 + d, 0); ctx.lineTo(e - sk / 2 + d, H); ctx.lineTo(e - sk / 2, H); ctx.closePath();
        ctx.fillStyle = C.pink; ctx.fill();
      }
    }
    mission(ctx, u);
  },
});

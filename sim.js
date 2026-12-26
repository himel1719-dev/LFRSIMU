/* Robot auto-build + physics + bug finder. Units: mm, seconds (code clock in microseconds). */
(function (root) {
'use strict';
const E = root.ArduinoEngine;
const rng = s => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

/* ================= track ================= */
class Track {
  constructor(W, H, res, px, o) { Object.assign(this, { W, H, res, px, invert: false, line: 20, name: '', start: null }, o); this.prep(); }
  dark(x, y) { // darkness 0..1 at mm position
    const i = Math.round(x / this.res), j = Math.round(y / this.res);
    const v = i < 0 || j < 0 || i >= this.W || j >= this.H ? 0 : this.px[j * this.W + i] / 255;
    return this.invert ? 1 - v : v;
  }
  spot(x, y) { const r = 3; return (this.dark(x, y) * 2 + this.dark(x + r, y) + this.dark(x - r, y) + this.dark(x, y + r) + this.dark(x, y - r)) / 6; }
  inLine(x, y) { const i = Math.round(x / this.res), j = Math.round(y / this.res); return i >= 0 && j >= 0 && i < this.W && j < this.H && (this.mask || this.px)[j * this.W + i] > 127; }
  prep() {
    const M = this.mask || this.px;
    const g = 10, { W, H, res } = this, w = this.gw = Math.ceil(W * res / g) + 1, h = this.gh = Math.ceil(H * res / g) + 1;
    const cnt = new Float32Array(w * h), tot = new Float32Array(w * h);
    for (let j = 0; j < H; j++) { const cj = (j * res / g) | 0; for (let i = 0; i < W; i++) { const c = cj * w + ((i * res / g) | 0); tot[c]++; if (M[j * W + i] > 127) cnt[c]++; } }
    const d = this.dist = new Float32Array(w * h).fill(1e6), on = this.on = new Uint8Array(w * h); let n = 0;
    for (let c = 0; c < d.length; c++) if (cnt[c] > tot[c] * .3) { d[c] = 0; on[c] = 1; n++; }
    this.cells = n; const D = g, Q = g * 1.414;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const c = j * w + i; let v = d[c]; if (i) v = Math.min(v, d[c - 1] + D); if (j) { v = Math.min(v, d[c - w] + D); if (i) v = Math.min(v, d[c - w - 1] + Q); if (i < w - 1) v = Math.min(v, d[c - w + 1] + Q); } d[c] = v; }
    for (let j = h - 1; j >= 0; j--) for (let i = w - 1; i >= 0; i--) { const c = j * w + i; let v = d[c]; if (i < w - 1) v = Math.min(v, d[c + 1] + D); if (j < h - 1) { v = Math.min(v, d[c + w] + D); if (i) v = Math.min(v, d[c + w - 1] + Q); if (i < w - 1) v = Math.min(v, d[c + w + 1] + Q); } d[c] = v; }
  }
  far(x, y) { const i = (x / 10) | 0, j = (y / 10) | 0; if (x < 0 || y < 0 || i >= this.gw || j >= this.gh) return 1e6; return this.dist[j * this.gw + i]; }
  pca(x, y, r) { // line direction around a point
    const { W, H, res } = this, px = this.mask || this.px; let n = 0, sx = 0, sy = 0, xx = 0, yy = 0, xy = 0; const st = Math.max(1, Math.round(4 / res));
    for (let j = Math.max(0, ((y - r) / res) | 0); j < Math.min(H, (y + r) / res); j += st) for (let i = Math.max(0, ((x - r) / res) | 0); i < Math.min(W, (x + r) / res); i += st) if (px[j * W + i] > 127) { const a = i * res - x, b = j * res - y; if (a * a + b * b > r * r) continue; n++; sx += a; sy += b; xx += a * a; yy += b * b; xy += a * b; }
    if (n < 4) return null; sx /= n; sy /= n; xx = xx / n - sx * sx; yy = yy / n - sy * sy; xy = xy / n - sx * sy;
    const t = .5 * Math.atan2(2 * xy, xx - yy), l1 = xx * Math.cos(t) ** 2 + yy * Math.sin(t) ** 2 + 2 * xy * Math.sin(t) * Math.cos(t), l2 = xx + yy - l1;
    return { x: x + sx, y: y + sy, th: t, ratio: l1 / (l2 + 1), n };
  }
  snap(x, y, th) { // nearest line point
    const { W, H, res } = this, px = this.mask || this.px; let best = 1e9, bx = x, by = y; const R = 250;
    for (let j = Math.max(0, ((y - R) / res) | 0); j < Math.min(H, (y + R) / res); j += 2) for (let i = Math.max(0, ((x - R) / res) | 0); i < Math.min(W, (x + R) / res); i += 2) if (px[j * W + i] > 127) { const d = (i * res - x) ** 2 + (j * res - y) ** 2; if (d < best) { best = d; bx = i * res; by = j * res; } }
    if (best > 1e8) return { x, y, th: th || 0 };
    const p = this.pca(bx, by, 60) || { x: bx, y: by, th: 0 }; let a = p.th; if (th !== undefined && Math.cos(a - th) < 0) a += Math.PI; return { x: p.x, y: p.y, th: a };
  }
  trace(s) { // follows the line from the start; returns [x, y] points in driving order
    const P = [[s.x, s.y]]; let x = s.x, y = s.y, h = s.th, run = 0; const E = this.end;
    for (let k = 0; k < 1500; k++) {
      let q = null; for (const d of [30, 60, 95, 130]) { for (let a = 0; a <= (d > 60 ? 20 : 130) && !q; a += 10) for (const g of a ? [1, -1] : [1]) { const t = h + g * a * Math.PI / 180, u = x + d * Math.cos(t), v = y + d * Math.sin(t); if (this.inLine(u, v)) { q = [u, v]; break; } } if (q) break; }
      if (!q) break; const c = this.pca(q[0], q[1], Math.max(18, this.line * .8)); if (c && Math.hypot(c.x - q[0], c.y - q[1]) < this.line) q = [c.x, c.y];
      const dx = q[0] - x, dy = q[1] - y, l = Math.hypot(dx, dy); if (l < 6) break; h = Math.atan2(dy, dx); x = q[0]; y = q[1]; run += l; P.push(q); if (E && Math.hypot(x - E.x, y - E.y) < E.r) break; if (run > 600 && Math.hypot(x - s.x, y - s.y) < 40) { P.push(P[0].slice()); break; }
    } return P;
  }
  auto() {
    const { W, H, res } = this, px = this.mask || this.px, E = this.end, r = rng(7); let best = null, bs = -1;
    for (let k = 0; k < 6000 && !(k > 3000 && best); k++) { const i = (r() * W) | 0, j = (r() * H) | 0; if (px[j * W + i] <= 127) continue; const x = i * res, y = j * res, p = this.pca(x, y, 110); if (!p) continue; const edge = Math.min(x, y, W * res - x, H * res - y), s = Math.min(p.ratio, 60) * (edge > 130 ? 1 : .3) * (E ? .2 + Math.hypot(x - E.x, y - E.y) / (W * res) : 1); if (E && Math.hypot(x - E.x, y - E.y) < E.r * 2) continue; if (s > bs) { bs = s; best = p; } }
    if (E) { let far = 0, ep = null; // open track with a finish box: start at the line end farthest from it
      for (let j = 0; j < H; j += 2) for (let i = 0; i < W; i += 2) { if (px[j * W + i] <= 127) continue; const x = i * res, y = j * res, D = Math.hypot(x - E.x, y - E.y); if (D < E.r * 2 || D < far + 4 || Math.min(x, y, W * res - x, H * res - y) < 15) continue; const p = this.pca(x, y, 80); if (!p || Math.hypot(p.x - x, p.y - y) < 32 || p.n * (Math.max(1, Math.round(4 / res)) * res) ** 2 > 80 * this.line * 1.4) continue; { const t = Math.atan2(p.y - y, p.x - x); let hit = false; for (const d of [35, 60, 90, 120]) for (const o of [-25, 0, 25]) if (this.dark(x - d * Math.cos(t) - o * Math.sin(t), y - d * Math.sin(t) + o * Math.cos(t)) > .5 !== this.invert) hit = true; if (hit) continue; } far = D; ep = { x, y, th: Math.atan2(p.y - y, p.x - x) }; }
      if (ep) { const q = this.pca(ep.x + 45 * Math.cos(ep.th), ep.y + 45 * Math.sin(ep.th), 60); return { x: q ? q.x : ep.x, y: q ? q.y : ep.y, th: ep.th }; } }
    return best ? { x: best.x, y: best.y, th: Math.cos(best.th) < 0 ? best.th + Math.PI : best.th } : { x: W * res / 2, y: H * res / 2, th: 0 };
  }
}
function rasterPath(paths, wMM, hMM, line, res, boxes) {
  const W = Math.round(wMM / res), H = Math.round(hMM / res), px = new Uint8Array(W * H), R = line / 2;
  for (const P of paths) for (let k = 0; k < P.length - 1 || k === 0; k++) {
    const [x0, y0] = P[k], [x1, y1] = P[k + 1] || P[k], dx = x1 - x0, dy = y1 - y0, L = dx * dx + dy * dy || 1;
    const i0 = Math.max(0, ((Math.min(x0, x1) - R) / res - 1) | 0), i1 = Math.min(W - 1, ((Math.max(x0, x1) + R) / res + 1) | 0), j0 = Math.max(0, ((Math.min(y0, y1) - R) / res - 1) | 0), j1 = Math.min(H - 1, ((Math.max(y0, y1) + R) / res + 1) | 0);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const x = i * res, y = j * res, t = clamp(((x - x0) * dx + (y - y0) * dy) / L, 0, 1), d = Math.hypot(x - x0 - t * dx, y - y0 - t * dy), v = clamp((R - d) / res + .5, 0, 1) * 255; const c = j * W + i; if (v > px[c]) px[c] = v; }
  }
  if (!boxes || !boxes.length) return new Track(W, H, res, px, { line, paths });
  const mask = Uint8Array.from(px); let end = null;
  const each = (b, f) => { for (let j = Math.max(0, Math.round(b.y / res)); j < Math.min(H, (b.y + b.h) / res); j++) for (let i = Math.max(0, Math.round(b.x / res)); i < Math.min(W, (b.x + b.w) / res); i++) f(j * W + i); };
  for (const b of boxes) if (b.t === 'inv') each(b, c => { px[c] = 255 - mask[c]; });
  for (const b of boxes) if (b.t === 'end') { each(b, c => { px[c] = 255; mask[c] = 255; }); end = { x: b.x + b.w / 2, y: b.y + b.h / 2, r: Math.max(b.w, b.h) / 2 }; }
  return new Track(W, H, res, px, { line, paths, boxes, mask, end });
}
const arc = (cx, cy, r, a0, a1, n = 24) => Array.from({ length: n + 1 }, (_, i) => { const a = (a0 + (a1 - a0) * i / n) * Math.PI / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
const PRESETS = {
  full: { n: 'Inverse + finish box', w: 2600, h: 1700, p: () => [[[250, 1450], [250, 800], [650, 800], [650, 450], ...arc(850, 450, 200, 180, 270, 14), [1500, 250], ...arc(1500, 450, 200, -90, 90, 16), [1250, 650], ...arc(1250, 800, 150, 270, 90, 14), [2300, 950], ...arc(2300, 1150, 200, -90, 90, 14), [900, 1350]], [[1700, 880], [1700, 1020]]], b: [{ t: 'inv', x: 1000, y: 130, w: 420, h: 240 }, { t: 'end', x: 700, y: 1240, w: 220, h: 220 }], s: [250, 1400, -Math.PI / 2] },
  oval: { n: 'Oval (easy)', w: 2000, h: 1300, p: () => [[...arc(650, 650, 400, 90, 270), ...arc(1350, 650, 400, -90, 90), [650, 1050]]], s: [900, 250, 0] },
  curve: { n: 'S-curve', w: 2150, h: 1350, p: () => [[...arc(450, 450, 250, 180, 270, 12), ...arc(900, 400, 200, -90, 0, 12), ...arc(1300, 600, 200, 180, 0, 24), ...arc(1720, 480, 220, 180, 360, 24), ...arc(1690, 900, 250, 0, 90, 16), ...arc(450, 900, 250, 90, 180, 16), [200, 450]]], s: [1200, 1150, Math.PI] },
  square: { n: '90° turn', w: 2200, h: 1500, p: () => [[[250, 250], [1000, 250], [1000, 650], [1450, 650], [1450, 250], [1950, 250], [1950, 1250], [1250, 1250], [1250, 950], [700, 950], [700, 1250], [250, 1250], [250, 250]]], s: [500, 250, 0] },
  zigzag: { n: 'Zigzag / sharp', w: 2400, h: 1400, p: () => [[[250, 1150], [250, 350], [600, 350], [800, 750], [1050, 350], [1300, 750], [1550, 350], [1800, 750], [2100, 400], [2100, 1150], [250, 1150]]], s: [1400, 1150, Math.PI] },
  cross: { n: 'Cross (figure 8)', w: 2200, h: 1300, p: () => { const P = []; for (let i = 0; i <= 160; i++) { const t = i / 160 * 2 * Math.PI, q = 1 + Math.sin(t) ** 2; P.push([1100 + 850 * Math.cos(t) / q, 650 + 1100 * Math.sin(t) * Math.cos(t) / q]); } return [P]; }, s: null },
  gap: { n: 'Broken line', w: 2200, h: 1300, p: () => { const seg = [[500, 250], [800, 250], [870, 250], [1150, 250], [1220, 250], [1550, 250]]; return [[[1550, 250], ...arc(1550, 650, 400, -90, 90), [1300, 1050]], [[1230, 1050], [980, 1050]], [[910, 1050], [650, 1050], ...arc(650, 650, 400, 90, 270), [800, 250]], [seg[2], seg[3]], [seg[4], seg[5]]]; }, s: [660, 250, 0] },
  mix: { n: 'Competition mix', w: 2600, h: 1700, p: () => [[[250, 1450], [250, 900], [600, 900], [600, 500], [250, 500], [250, 220], [1000, 220], ...arc(1000, 420, 200, -90, 90, 16), [900, 620], [900, 1000], [1250, 700], [1500, 1050], [1700, 620], ...arc(1950, 470, 250, 180, 360, 24), [2200, 900], [2350, 900], [2350, 1250], [1900, 1250], [1900, 1450], [250, 1450]], [[1250, 1350], [1250, 1550]]], s: [1700, 1450, Math.PI] }
};
function preset(id, line) { const p = PRESETS[id], t = rasterPath(p.p(), p.w, p.h, line || 20, 2.5, p.b); t.name = p.n; t.id = id; t.start = p.s ? { x: p.s[0], y: p.s[1], th: p.s[2] } : t.snap(700, 470); return t; }

function fromGray(g, W, H, line, inv) { // photo/scan -> track
  const N = W * H, I = new Float64Array((W + 1) * (H + 1)), hist = new Array(256).fill(0);
  for (let j = 0; j < H; j++) { let r = 0; for (let i = 0; i < W; i++) { const v = g[j * W + i]; hist[v | 0]++; r += v; I[(j + 1) * (W + 1) + i + 1] = I[j * (W + 1) + i + 1] + r; } }
  let sum = 0; hist.forEach((c, i) => sum += c * i); const mean = sum / N; let wB = 0, sB = 0, bst = 0, thr = 128, vt = 0; hist.forEach((c, i) => vt += c * (i - mean) ** 2);
  for (let i = 0; i < 256; i++) { wB += hist[i]; if (!wB || wB === N) continue; sB += i * hist[i]; const a = sB / wB, b = (sum - sB) / (N - wB), v = wB * (N - wB) / N * (a - b) ** 2; if (v > bst) { bst = v; thr = i; } }
  const clean = bst / (vt || 1) > .86, dk = new Uint8Array(N); let nd = 0;
  const minorityDark = inv === undefined ? hist.slice(0, thr + 1).reduce((a, b) => a + b, 0) < N / 2 : !inv;
  const R = Math.max(12, Math.round(Math.max(W, H) / 14));
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const c = j * W + i, v = g[c]; let on;
    if (clean) on = minorityDark ? v <= thr : v > thr;
    else { const x0 = Math.max(0, i - R), x1 = Math.min(W, i + R + 1), y0 = Math.max(0, j - R), y1 = Math.min(H, j + R + 1), m = (I[y1 * (W + 1) + x1] - I[y0 * (W + 1) + x1] - I[y1 * (W + 1) + x0] + I[y0 * (W + 1) + x0]) / ((x1 - x0) * (y1 - y0)); on = minorityDark ? v < m * .8 - 4 && v < mean * 1.05 : v > m * 1.2 + 8 && v > mean * .95; }
    if (on) { dk[c] = 255; nd++; }
  }
  // drop specks
  const lab = new Int32Array(N), st = new Int32Array(N); let L = 0; const minA = Math.max(30, nd * .01);
  for (let s = 0; s < N; s++) if (dk[s] && !lab[s]) { L++; let p = 0, q = 0; st[q++] = s; lab[s] = L; while (p < q) { const c = st[p++], x = c % W; for (const n of [x ? c - 1 : -1, x < W - 1 ? c + 1 : -1, c - W, c + W]) if (n >= 0 && n < N && dk[n] && !lab[n]) { lab[n] = L; st[q++] = n; } } if (q < minA) for (let k = 0; k < q; k++) { dk[st[k]] = 0; nd--; } }
  if (nd < 50) return null;
  // line width in px = 2 x ridge of distance transform
  const d = new Float32Array(N); for (let c = 0; c < N; c++) d[c] = dk[c] ? 1e4 : 0;
  for (let j = 1; j < H - 1; j++) for (let i = 1; i < W - 1; i++) { const c = j * W + i; d[c] = Math.min(d[c], d[c - 1] + 1, d[c - W] + 1, d[c - W - 1] + 1.41, d[c - W + 1] + 1.41); }
  for (let j = H - 2; j > 0; j--) for (let i = W - 2; i > 0; i--) { const c = j * W + i; d[c] = Math.min(d[c], d[c + 1] + 1, d[c + W] + 1, d[c + W + 1] + 1.41, d[c + W - 1] + 1.41); }
  const rd = []; for (let j = 1; j < H - 1; j++) for (let i = 1; i < W - 1; i++) { const c = j * W + i, v = d[c]; if (v > .5 && v < 1e3 && v >= d[c - 1] && v >= d[c + 1] && v >= d[c - W] && v >= d[c + W]) rd.push(v); }
  rd.sort((a, b) => a - b); const wpx = Math.max(1.5, 2 * (rd[rd.length >> 1] || 2) - 1), res = (line || 20) / wpx;
  const ch = (seed) => { const q = new Float32Array(N); for (let c = 0; c < N; c++) q[c] = seed(c) ? 0 : 1e4; for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const c = j * W + i; let v = q[c]; if (i) v = Math.min(v, q[c - 1] + 1); if (j) { v = Math.min(v, q[c - W] + 1); if (i) v = Math.min(v, q[c - W - 1] + 1.41); if (i < W - 1) v = Math.min(v, q[c - W + 1] + 1.41); } q[c] = v; } for (let j = H - 1; j >= 0; j--) for (let i = W - 1; i >= 0; i--) { const c = j * W + i; let v = q[c]; if (i < W - 1) v = Math.min(v, q[c + 1] + 1); if (j < H - 1) { v = Math.min(v, q[c + W] + 1); if (i < W - 1) v = Math.min(v, q[c + W + 1] + 1.41); if (i) v = Math.min(v, q[c + W - 1] + 1.41); } q[c] = v; } return q; };
  let mask = null, end = null;
  const rO = wpx * 1.1, core = ch(c => d[c] > rO && dk[c]); let any = 0; for (let c = 0; c < N; c++) if (d[c] > rO && dk[c]) any++;
  if (any > wpx * wpx * .5) { // solid black areas: inverse patch (white line inside) or finish box
    const rC = wpx * .75, thick = c => core[c] <= rO, fat = c => core[c] <= rO + rC, back = ch(c => !fat(c)); mask = Uint8Array.from(dk); const cl = new Int32Array(N), stk = []; let id = 0;
    for (let s = 0; s < N; s++) if (!cl[s] && back[s] > rC) { id++; stk.length = 0; stk.push(s); cl[s] = id; let area = 0, wh = 0, sx = 0, sy = 0; const cells = []; while (stk.length) { const c = stk.pop(), x = c % W; cells.push(c); area++; sx += x; sy += (c / W) | 0; if (!dk[c]) wh++; for (const n of [x ? c - 1 : -1, x < W - 1 ? c + 1 : -1, c - W, c + W]) if (n >= 0 && n < N && !cl[n] && back[n] > rC) { cl[n] = id; stk.push(n); } } if (area < wpx * wpx * 6) continue; const solid = wh < area * .04; for (const c of cells) mask[c] = solid ? 255 : dk[c] ? 0 : 255; if (solid) end = { x: sx / area * res, y: sy / area * res, r: Math.sqrt(area) * res / 2 }; }
  }
  const t = new Track(W, H, res, dk, { line, invert: !minorityDark, name: 'Your track', mask, end }); t.start = t.auto(); return t;
}

/* ================= pin names -> meaning ================= */
const words = s => s.replace(/([a-z])([A-Z])/g, '$1_$2').replace(/([A-Za-z])(\d)/g, '$1_$2').replace(/(\d)([A-Za-z])/g, '$1_$2').toLowerCase().split(/_+/).filter(Boolean);
const RX = { btn: /btn|button|butt|switch|push|start_?pin|^sw\d*$|^start|calib.*(pin|b)|^key/i, led: /led|buzz|lamp|light(?!s)|indicator/i, us: /echo|trig|sonar|ultra|dist/i, enc: /enco|enc_?[ablr]/i, pot: /pot|knob|batt|volt/i, stby: /stby|standby|stnby|slp|sleep|nslp/i, sel: /^s_?[0-3]$|sel|mux|addr|^m?s[0-3]_?pin$/i };
const sideOf = n => {
  const l = n.toLowerCase(), w = words(n);
  if (/left/.test(l) || w.includes('l') || w.includes('lm') || w.includes('ml') || /^l(m|f|b|s|p|in|en|pwm|dir|motor)/.test(l) || /lft/.test(l)) return -1;
  if (/right/.test(l) || w.includes('r') || w.includes('rm') || w.includes('mr') || /^r(m|f|b|s|p|in|en|pwm|dir|motor)/.test(l) || /rgt/.test(l)) return 1;
  return 0;
};
const abOf = n => {
  const l = n.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (/^(ena|pwma|en1|pwm1|ea|speeda|in1|in2|in1a|in2a|input1|input2)(pin)?$/.test(l) || /^ain[12]/.test(l) || /ena(ble)?a|motora|^ma|m1|motor1|enablea|^a(1|2|in|pwm|en|dir)/.test(l)) return -1;
  if (/^(enb|pwmb|en2|pwm2|eb|speedb|in3|in4|in1b|in2b|input3|input4)(pin)?$/.test(l) || /^bin[12]/.test(l) || /motorb|^mb|m2|motor2|enableb|^b(1|2|in|pwm|en|dir)/.test(l)) return 1;
  return 0;
};
const isPwmName = n => /^en|ena|enb|pwm|speed|spd|en_|_en/i.test(n) && !/center/i.test(n);
const fwdOf = n => { const l = n.toLowerCase(), w = words(n); if (/forw|fwd|pos|plus/.test(l) || w.includes('f') || /[lr]f$/.test(l)) return 1; if (/back|bwd|rev|neg|minus/.test(l) || w.includes('b') && !/motor/.test(l) || /[lr]b$/.test(l)) return -1; return 0; };

function boardOf(src, sel) {
  if (sel && sel !== 'auto') return sel;
  if (/\bP[ABC]\d{1,2}\b|STM32|BluePill|HAL_FLASH/i.test(src)) return 'bluepill';
  if (/\bledc\w+|ESP32|GPIO_NUM|<WiFi\.h>|BluetoothSerial|analogReadResolution/.test(src)) return 'esp32';
  const nums = [...src.matchAll(/(?:#define\s+\w+\s+|int\s+\w+\s*=\s*|(?:Read|Write|Mode)\s*\(\s*)(\d{2})\b/g)].map(m => +m[1]);
  if (/\bA(8|9|1[0-5])\b|Serial[123]\b/.test(src)) return 'mega';
  const big = nums.filter(n => n >= 22 && n <= 53);
  if (big.length >= 3) return big.some(n => n > 39) ? 'mega' : /(32|33|34|35|36|39)\b/.test(big.join(' ')) && /analogRead|digitalRead/.test(src) ? 'esp32' : 'mega';
  return /\bA[67]\b/.test(src) ? 'nano' : 'uno';
}
const PWM = { uno: [3, 5, 6, 9, 10, 11], nano: [3, 5, 6, 9, 10, 11], mega: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 44, 45, 46], esp32: null, bluepill: null };
const pinLabel = (p, b) => b === 'bluepill' ? 'P' + 'ABCD'[p >> 4] + (p & 15) : b === 'esp32' ? 'GPIO' + p : b === 'mega' ? (p >= 54 ? 'A' + (p - 54) : 'D' + p) : p >= 14 ? 'A' + (p - 14) : 'D' + p;

const DEFAULTS = { rpm: 200, vrate: 6, wheel: 65, base: 140, ahead: 90, gap: 15, vbat: 7.8, driver: 'L298N', tau: 80, mu: .7, white: 80, black: 850, digBlack: 1, noise: 6, arc: 0, mis: 0, light: 0, tune: 0 };
const DROP = { L298N: 1.9, L293D: 2.0, TB6612: .4, DRV8833: .4, BTS7960: .2 };

/* ================= the machine the sketch runs on ================= */
const E0 = E.Stop;
class Bot {
  constructor(src, board, w, prm, track, start, o) {
    Object.assign(this, { board, w, prm, track, o: o || {}, probe: !w, fast: board === 'esp32' || board === 'bluepill' });
    this.rand = rng((this.o.seed || 1) * 7919); this.g0 = Math.floor((this.rand() - .5) * 900);
    this.adcBits = board === 'esp32' ? 12 : 10; this.awBits = 8; this.flash = null; this.pins = []; this.singles = {}; this.objs = []; this.rep = new Map(); this.eep = {};
    this.text = []; this.baud = 9600; this.txFree = 0; this.txBlock = 0; this.ledc = {}; this.ledcP = {}; this.regs = {};
    this.x = start ? start.x : 0; this.y = start ? start.y : 0; this.th = start ? start.th : 0; this.start = start; this.vl = 0; this.vr = 0; this.ul = 0; this.ur = 0; this.sweep = 0;
    this.phase = 'setup'; this.roots = new Set(); this.mline = [0]; this.btn = { until: 0, idle: 0, pin: -1, k: 0, done: false }; this.moved = 0;
    this.P = E.compile(src, this, { esp: board === 'esp32', stm: board === 'bluepill' }); this.X = this.P.X;
    this.X.next = 1000; this.X.step = () => this.step();
    if (w) { const n = w.sensors.length; this.n = n; this.sx = w.sensors.map((_, i) => ((n - 1) / 2 - i) * prm.gap); this.sa = this.sx.map(x => prm.ahead - (prm.arc || 0) * (x / ((n - 1) / 2 * prm.gap || 1)) ** 2); this.byPin = new Map(); w.sensors.forEach((s, i) => { if (s.ch === undefined) this.byPin.set(s.pin, i); }); this.sel = w.mux; this.bmap = new Map(w.buttons.map(b => [b.pin, b])); this.sv = new Float32Array(n); this.sct = new Float64Array(n).fill(-1); this.scv = new Float32Array(n); this.wt = w.weights; }
    if (track) { this.seen = new Uint8Array(track.on.length); this.cov = 0; }
    this.fr = []; this.nf = 0; this.ev = []; this.offT = -1; this.prog = 0; this.reads = { last: -1, gaps: new Map(), delays: new Map() }; this.loops = { n: 0, sum: 0, max: 0 }; this.pats = new Map(); this.lb = this.lr = this.lm = 0;
    this.lastSide = 0; this.osc = { z: 0, s: 0, n: 0, sq: 0 }; this.dead = [0, 0, 0]; this.clip = 0; this.inv = {}; this.delayLine = 0;
  }
  pin(p) { return this.pins[p] || (this.pins[p] = { p, mode: -1, duty: 0, hi: 0, dr: 0, ar: 0, dw: 0, aw: 0, names: {}, line: 0, ord: this.pins.reduce(a => a + 1, 0), tog: 0 }); }
  nm(q, n) { if (n) q.names[n] = (q.names[n] || 0) + 1; }
  report(id, line, a, b) { const k = id + ':' + line; let r = this.rep.get(k); if (!r) this.rep.set(k, r = { id, line, a, b, n: 0, t: this.X ? this.X.t / 1e6 : 0, min: Infinity, max: -Infinity, ph: this.phase }); r.n++; if (typeof a === 'number') { if (a < r.min) r.min = a; if (a > r.max) r.max = a; } }
  garbage(t) { return t.b === 1 ? this.g0 & 1 : t.k === 'f' ? this.g0 * 1.37 : t.k === 'i' ? t.b === 8 ? this.g0 & 127 : this.g0 : 0; }
  rnd() { return this.rand(); }
  apin(n) { return this.board === 'bluepill' ? n : this.board === 'mega' ? 54 + n : this.board === 'esp32' ? [36, 37, 38, 39, 32, 33, 34, 35][n] ?? 36 : 14 + n; }
  single(n) { return this.singles[n] || (this.singles[n] = { cls: n }); }
  norm(p) { return p; }
  chain() { const X = this.X, c = X.cs.slice(1, X.depth + 1); c.push(X.line); return c; }
  /* --- gpio --- */
  pinMode(p, m, n, line) { const q = this.pin(p); q.mode = m; this.nm(q, n); if (!q.line) q.line = line; if (m !== 1) { q.duty = 0; q.hi = m === 2 ? 1 : 0; } }
  mw() { const X = this.X; if (X.line !== this.ml || X.depth !== this.md || X.cs[1] !== this.mc) { this.ml = X.line; this.md = X.depth; this.mc = X.cs[1]; this.mline = this.chain(); } this.lm++; if (this.phase === 'loop' && X.depth) this.roots.add(X.cs[1]); this.calc(); }
  digitalWrite(p, v, n, line) {
    p = this.norm(p); const q = this.pin(p); this.nm(q, n); if (!q.line) q.line = line; q.dw++; if (q.hi !== v) q.tog++;
    if (q.mode !== 1) { if (!this.probe && this.w.out.has(p)) this.report('nomode', line, p, n); q.hi = v; return; }
    q.hi = v; const d = v ? 1 : 0; if (q.duty !== d || this.w && this.w.out.has(p)) { q.duty = d; if (this.w && this.w.out.has(p)) this.mw(); }
  }
  analogWrite(p, v, n, line) {
    p = this.norm(p); const q = this.pin(p); this.nm(q, n); if (!q.line) q.line = line; q.aw++; q.mode = 1;
    if (this.awBits !== 8 && this.fast) { const M = 2 ** this.awBits - 1; q.duty = clamp(v, 0, M) / M; q.hi = v > 0 ? 1 : 0; if (v < 0 || v > M) this.report('pwm', line, v, n); if (this.w && this.w.out.has(p)) this.mw(); return; }
    const ok = PWM[this.board]; const mot = this.w && this.w.out.has(p);
    if (v < 0 || v > 255) { if (this.probe || mot) this.report('pwm', line, v, n); v = v & 255; }
    if (ok && (!ok.includes(p) || (this.servo && (p === 9 || p === 10) && this.board !== 'mega'))) { if (v > 0 && v < 255) this.report(this.servo && (p === 9 || p === 10) ? 'servopwm' : 'nopwm', line, p, n); v = v < 128 ? 0 : 255; }
    q.duty = v / 255; q.hi = v ? 1 : 0; if (mot) this.mw(); else if (this.probe) this.calc();
  }
  tone(p) { this.toneOn = true; }
  ledcSetup(c, b) { this.ledc[c] = b; } ledcAttach(p, c, n, line) { const q = this.pin(p); this.nm(q, n); q.mode = 1; q.aw++; if (!q.line) q.line = line; (this.ledcP[c] = this.ledcP[c] || []).push(p); }
  ledcAttachNew(p, b, n, line) { this.newLedc = true; this.ledc['p' + p] = b; const q = this.pin(p); this.nm(q, n); q.mode = 1; q.aw++; if (!q.line) q.line = line; }
  ledcWrite(c, v, line) { const mx = b => 2 ** (b || 8) - 1, L = this.newLedc ? [c] : this.ledcP[c] || []; const M = mx(this.ledc[this.newLedc ? 'p' + c : c]); if (v < 0 || v > M) this.report('pwm', line, v, 'ledc'); for (const p of L) { const q = this.pin(p); q.aw++; q.duty = clamp(v < 0 ? (v >>> 0) : v, 0, M) / M; if (this.w && this.w.out.has(p)) this.mw(); } }
  regPins(n) { return { B: 8, C: 14, D: 0 }[n]; }
  regRead(n) { const m = /^(PIN|PORT|DDR)([BCD])$/.exec(n); if (!m || this.board === 'mega' || this.fast) return this.regs[n] || 0; const b = this.regPins(m[2]); let v = 0; for (let i = 0; i < 8; i++) { const p = b + i; if (m[1] === 'PIN') { const q = this.pins[p]; if (q && q.mode === 1 ? q.hi : this.isIn(p) && this.digitalRead(p, '', 0)) v |= 1 << i; } else if (this.pins[p] && (m[1] === 'DDR' ? this.pins[p].mode === 1 : this.pins[p].hi)) v |= 1 << i; } return v; }
  isIn(p) { return this.probe ? this.pins[p] && this.pins[p].mode !== 1 : this.byPin.has(p) || this.bmap.has(p); }
  regWrite(n, v, line) { const m = /^(PORT|DDR)([BCD])$/.exec(n); if (!m || this.board === 'mega' || this.fast) { if (/^OCR/.test(n)) this.report('ocr', line, n); this.regs[n] = v; return; } const b = this.regPins(m[2]); for (let i = 0; i < (m[2] === 'D' ? 8 : 6); i++) { const p = b + i, q = this.pins[p], h = v >> i & 1; if (m[1] === 'DDR') { if (h) this.pinMode(p, 1, '', line); else if (q && q.mode === 1) q.mode = 0; } else if (q && q.mode === 1 && q.hi !== h) this.digitalWrite(p, h, '', line); } }
  /* --- sensing --- */
  sense(i) { // darkness 0..1 under sensor i, cached for one physics step
    if (this.sct[i] === this.X.next) return this.scv[i];
    this.sct[i] = this.X.next; return this.scv[i] = this.look(i);
  }
  look(i) {
    const s = this.sx[i] + this.sweep, A = this.sa[i], c = Math.cos(this.th), n = Math.sin(this.th); this.lx = this.x + A * c + s * n; this.ly = this.y + A * n - s * c;
    return this.track.spot(this.lx, this.ly);
  }
  adc(i) { const p = this.prm, L = p.light * 300; let d = this.sense(i), a = p.white + Math.max(0, L), b = p.black + Math.min(0, L); if (!p.digBlack) { a = 1023 - a; b = 1023 - b; } let v = a + (b - a) * d + (this.rand() + this.rand() - 1) * p.noise * 2 + (this.wt ? this.wt[i] : 0); v = clamp(v, 0, 1023); return Math.round(v / 1023 * (2 ** this.adcBits - 1)); }
  mark() { const t = this.X.t, R = this.reads; if (R.last >= 0 && this.phase === 'loop') { const g = t - R.last; if (g > 12000) { const sp = Math.abs(this.vl + this.vr) / 2 + Math.abs(this.vl - this.vr) / 2 * .6; const d = sp * g / 1e6; if (d > 8) { const k = this.delayLine || this.X.line; let r = R.gaps.get(k); if (!r) R.gaps.set(k, r = { line: k, n: 0, ms: 0, mm: 0, isDelay: !!this.delayLine }); r.n++; if (d > r.mm) { r.mm = d; r.ms = g / 1000; } this.lastBlind = { t: t / 1e6, ms: g / 1000, mm: d, line: k }; } } } R.last = t; this.delayLine = 0; }
  digitalRead(p, n, line) {
    const q = this.pin(p); this.nm(q, n); if (!q.line) q.line = line; q.dr++;
    if (this.probe) { if (q.mode === 1) return q.hi; if (q.mode === 2 && RX.btn.test(n || '')) return this.button(p, q, n); return ((p * 2654435761 + Math.floor(this.X.t / 60000) * 40503) >>> 7) % 5 < 2 ? 1 : 0; }
    const i = this.byPin.get(p);
    if (i !== undefined) { this.mark(); const lim = .5 + this.prm.light * .33, d = this.sense(i) + (this.rand() - .5) * .08; const b = d > lim ? this.prm.digBlack : 1 - this.prm.digBlack; if (d > lim) this.lb |= 1 << i; this.lr |= 1 << i; return b; }
    if (this.bmap.has(p)) return this.button(p, q, n);
    return q.mode === 1 ? q.hi : q.mode === 2 ? 1 : this.w.idleHi && this.w.idleHi.has(p) ? 1 : 0;
  }
  replace(t) { // a person puts the robot back on the start before pressing a button
    const s = this.start; this.x = s.x; this.y = s.y; this.th = s.th; this.vl = this.vr = 0; this.moved = 0; this.tMove = undefined; this.roots.clear(); this.t0 = t; this.tZ = 0; this.offT = -1; this.cov = 0; this.acc = 0; this.ps = null; this.bk = this.bkL = this.inEnd = this.tE = undefined; if (this.seen) this.seen.fill(0);
  }
  button(p, q, n) { // presses waiting buttons like a person: START/ENTER by default, or the sequence the user gave
    const B = this.btn, t = this.X.t / 1000, idle = q.mode === 2 || q.mode !== 9 && this.w && this.w.idleHi.has(p) ? 1 : 0; if (n && !q.bn) q.bn = n;
    const moving = Math.abs(this.ul) + Math.abs(this.ur) > .05; if (!moving) this.X.t += 25;
    if (this.o.noButton) return idle;
    if (B.pin === p && t < B.until) return 1 - idle;
    if (moving) { if (!B.run) B.run = t; if (t - B.run > 400 && this.phase === 'loop' && !(this.prm.seq && B.k < this.prm.seq.length)) B.done = true; B.idle = t; return idle; } B.run = 0;
    if (B.done) return idle;
    if (B.lp === undefined || t - B.lp > 120) B.idle = t; B.lp = t; (B.set = B.set || new Map()).set(p, t);
    if (t - B.idle > 350 && t > B.until + 450) {
      const S = this.prm.seq; let want;
      if (S && S.length) { if (B.k >= S.length) return idle; want = S[B.k]; if (!B.set.has(want)) { B.set.forEach((v, k) => { if (t - v > 300) B.set.delete(k); }); if (t - B.idle > 4000) { B.k++; B.idle = t; } return idle; } }
      else { let bs = -9; for (const [k, v] of B.set) { if (t - v > 300) continue; const nm = this.pins[k].bn || '', s = /start|go$|run/i.test(nm) ? 3 : /enter|ok|select|sel$|set/i.test(nm) ? 2 : /back|stop|exit|cancel|down|dn|prev|next|up$|plus|minus|inc|dec/i.test(nm) ? -5 : 1; const z = s - ((B.hits || {})[k] || 0) * (B.set.size > 1 && s === 1 ? .5 : 0); if (z > bs) { bs = z; want = k; } } }
      if (want !== p) return idle; B.k++; (B.hits = B.hits || {})[p] = ((B.hits || {})[p] || 0) + 1; B.pin = p; B.until = t + 140; B.idle = t; this.ev.push({ t: t / 1000, k: 'button', p }); if (!this.probe && this.phase === 'loop') this.replace(t / 1000); return 1 - idle;
    }
    return idle;
  }
  analogRead(p, n, line) {
    if (p < 8 && !this.fast) p = this.apin(p); // analogRead(0) == A0
    const q = this.pin(p); this.nm(q, n); if (!q.line) q.line = line; q.ar++;
    if (this.probe) { (this.arState = this.arState || new Set()).add(p + ':' + this.pins.filter(z => z.mode === 1 && z.dw).map(z => z.p + '=' + z.hi).join()); const r = ((p * 2654435761 + Math.floor(this.X.t / 60000) * 40503) >>> 7) % 5 < 2; return Math.round((r ? 850 : 90) * (2 ** this.adcBits - 1) / 1023); }
    if (this.sel && this.sel.sig.includes(p)) { let c = 0; this.sel.pins.forEach((s, k) => { if (this.pins[s] && this.pins[s].hi) c |= 1 << k; }); const i = this.w.sensors.findIndex(s => s.pin === p && s.ch === c); if (i < 0) return 0; this.mark(); return this.adc(i); }
    const i = this.byPin.get(p); if (i !== undefined) { this.mark(); return this.adc(i); }
    return Math.floor(this.rand() * 300 + 200);
  }
  delay(us, line) { if (this.phase === 'loop' && us >= 3000) { this.delayLine = line; const D = this.reads.delays; const r = D.get(line) || { n: 0, ms: us / 1000 }; r.n++; r.ms = Math.max(r.ms, us / 1000); D.set(line, r); } }
  pulseIn() { return this.probe ? 1200 : 17400; }
  /* --- serial with a real 64-byte buffer --- */
  serial(o, s, line) {
    if (o.cls === 'Serial' && this.text.length < 4000) this.text.push([this.X.t / 1e6, s]);
    if (this.fast) return; const us = 1e7 / (o.baud || (o.cls === 'Serial' ? this.baud : 9600)); const t = this.X.t; let f = Math.max(this.txFree, t) + s.length * us; const room = 64 * us;
    if (f - t > room) { const b = f - t - room; this.P.tick(b); if (this.phase === 'loop') { this.txBlock += b; this.txLine = line; } } this.txFree = f;
  }
  /* --- libraries --- */
  make(cls, a, names, line) { const o = { cls, a: a || [], names: names || [], v: 0, sp: 255, dir: 0, line }; this.objs.push(o); o.id = this.objs.length;
    if (/^QTRSensors(Analog|RC)$/.test(cls) && a.length) this.qset(o, a[0], a[1]); if (cls === 'Motor' && a.length > 4) { this.pinMode(a[4], 1, 'STBY'); this.digitalWrite(a[4], 1, 'STBY', line); } return o; }
  prop(o, n) { return 0; }
  qset(o, p, n) { if (p && p.a) { o.pins = p.a.slice(p.o, p.o + n).map(x => /Analog/.test(o.cls) && x < 8 && !this.fast ? this.apin(x) : x); for (const x of o.pins) { const q = this.pin(x); q.qtr = o.id; q.ar++; } } }
  method(o, m, a, names, line, on) {
    const X = this.X; if (on && !o.nm) o.nm = on;
    if (/^Serial|SoftwareSerial|Bluetooth/.test(o.cls)) { if (m === 'begin') { o.baud = a[0]; if (o.cls === 'Serial') this.baud = a[0] || 9600; } return m === 'available' || m === 'peek' ? 0 : m === 'read' ? -1 : 0; }
    if (o.cls === 'EEPROM') { if (m === 'read') return this.eep[a[0]] ?? 255; if (m === 'write' || m === 'update') this.eep[a[0]] = a[1] & 255; if (m === 'put') this.eep[a[0]] = a[1]; return 0; }
    if (/^QTR/.test(o.cls)) return this.qtr(o, m, a, line);
    if (/^(AF_DCMotor|L298N|Motor)$/.test(o.cls)) {
      if (m === 'setSpeed') { let v = a[0]; if (v < 0 || v > 255) { this.report('pwm', line, v, o.nm); v &= 255; } o.sp = v; }
      else if (m === 'run') { o.dir = a[0] === 1 ? 1 : a[0] === 2 ? -1 : 0; } else if (m === 'forward') o.dir = 1; else if (m === 'backward') o.dir = -1; else if (m === 'stop' || m === 'brake') o.dir = 0; else if (m === 'drive') { o.dir = Math.sign(a[0]); o.sp = Math.min(255, Math.abs(a[0])); }
      o.v = o.dir * o.sp / 255; o.used = 1; if (this.w) this.mw(); return 0;
    }
    if (o.cls === 'Servo') { if (m === 'attach') { this.servo = true; const q = this.pin(a[0]); q.servo = 1; } return 90; }
    if (o.cls === 'NewPing' || o.cls === 'Ultrasonic') { X.t += 24000; return 0; }
    if (o.cls === 'PID') { const g = p => p.a[p.o]; if (m === 'SetOutputLimits') { o.lo = a[0]; o.hi = a[1]; } else if (m === 'SetSampleTime') o.st = a[0]; else if (m === 'SetTunings') { o.a[3] = a[0]; o.a[4] = a[1]; o.a[5] = a[2]; } else if (m === 'SetMode') o.on = a[0]; else if (m === 'Compute' && o.on) { const st = o.st || 100, t = X.t / 1000; if (o.lt !== undefined && t - o.lt < st) return 0; const [In, Out, Set, kp, ki, kd, dir] = o.a, inp = g(In), e = g(Set) - inp, s = dir ? -1 : 1, lo = o.lo ?? 0, hi = o.hi ?? 255; o.I = clamp((o.I || 0) + s * ki * st / 1000 * e, lo, hi); const dI = inp - (o.li ?? inp); Out.a[Out.o] = clamp(s * kp * e + o.I - s * kd / (st / 1000) * dI, lo, hi); o.li = inp; o.lt = t; this.P.tick(400); return 1; } return 0; }
    if (o.cls === 'ezButton' || o.cls === 'Button') return 0;
    if (!o.warned && !/Wire|SPI|LiquidCrystal|SSD1306|U8G2|EEPROM|U8G2/.test(o.cls)) { o.warned = 1; this.report('lib', line, o.cls); } if (o.cls === 'U8G2') { if (m === 'sendBuffer') this.P.tick(26000); else if (/^draw|^print/.test(m)) this.P.tick(150); if (m === 'drawStr' && this.phase !== 'x' && typeof a[2] === 'string') o.last = a[2]; return 0; }
    if (/print|display|clear/.test(m) && /Liquid|SSD/.test(o.cls)) this.P.tick(m === 'display' ? 25000 : m === 'clear' ? 2000 : 500);
    return 0;
  }
  qtr(o, m, a, line) {
    const RC = /RC/.test(o.cls) || o.rc, n = (o.pins || []).length, cost = RC ? 2500 : n * 4 * 112;
    if (m === 'setTypeRC') o.rc = true; else if (m === 'setSensorPins') this.qset(o, a[0], a[1]);
    if (/^set|emitters|reset/.test(m)) return 0;
    if (!n) { this.report('qtrpins', line); return 0; }
    const raw = k => { if (this.probe) return this.analogRead(o.pins[k], '', line); const i = this.byPin.get(o.pins[k]); if (i === undefined) return 0; this.mark(); const v = this.adc(i) / (2 ** this.adcBits - 1) * 1023; return RC ? v * 2.4 : v; };
    if (m === 'calibrate') { this.P.tick(cost * 10); o.min = o.min || new Array(n).fill(4000); o.max = o.max || new Array(n).fill(0); for (let r = 0; r < 4; r++) for (let k = 0; k < n; k++) { const v = raw(k); o.min[k] = Math.min(o.min[k], v); o.max[k] = Math.max(o.max[k], v); } return 0; }
    this.P.tick(cost); const put = (v, k) => { const p = a[0]; if (p && p.a) { if (p.o + k < p.a.length) p.a[p.o + k] = v; else this.report('oob', line, k, 'sensorValues'); } };
    if (m === 'read') { for (let k = 0; k < n; k++) put(Math.round(raw(k)), k); return 0; }
    if (!o.min) this.report('nocal', line);
    let s = 0, w = 0, on = false; const white = m === 'readLineWhite' || (m === 'readLine' && a[2]);
    for (let k = 0; k < n; k++) { let v = raw(k), lo = o.min ? o.min[k] : 0, hi = o.max ? o.max[k] : 1023; v = hi > lo ? clamp(Math.round((v - lo) * 1000 / (hi - lo)), 0, 1000) : 0; put(v, k); if (white) v = 1000 - v; if (v > 200) on = true; if (v > 50) { s += v * k * 1000; w += v; } }
    if (m === 'readCalibrated') return 0;
    if (!on) return o.lp < (n - 1) * 500 ? 0 : (n - 1) * 1000;
    return o.lp = Math.floor(s / w);
  }
  /* --- motors --- */
  duty(p) { const q = this.pins[p]; return q && q.mode === 1 ? q.duty : 0; }
  chan(m) {
    if (!m) return 0; let v;
    if (m.type === 'obj') { const o = this.objs.find(z => z.id === m.id); v = o ? o.v : 0; }
    else if (m.type === 'pwmdir') v = this.duty(m.en) * (this.duty(m.a) > .5 ? 1 : -1);
    else if (m.type === 'one') v = this.duty(m.en);
    else { v = this.duty(m.a) - (m.b === undefined ? 0 : this.duty(m.b)); if (m.en !== undefined) v *= this.duty(m.en); }
    return m.inv ? -v : v;
  }
  calc() { if (this.probe) { this.ul = this.ur = 0; for (const q of this.pins) if (q && q.aw && q.duty > .15) this.ul = 1; return; } let l = this.chan(this.w.L), r = this.chan(this.w.R); if (this.w.stby.length && !this.w.stby.some(p => this.duty(p) > .5)) { l = r = 0; this.stbyOff = true; } else this.stbyOff = false; if (this.w.swap) { const t = l; l = r; r = t; } this.ul = l; this.ur = r; }
  wheel(u) { const p = this.prm, V = Math.max(0, p.vbat - (DROP[p.driver] ?? 1)) * Math.abs(u), vs = p.vrate * .14; if (V <= vs) return 0; return Math.sign(u) * p.rpm / 60 * Math.PI * p.wheel * .85 * (V - vs) / (p.vrate - vs); }
  step() {
    const X = this.X;
    while (X.next <= X.t) {
      X.next += 1000; if (this.probe) { if (X.t > this.o.tmax * 1e6) throw new E.Stop('time'); continue; }
      const p = this.prm, dt = .001; let tl = this.wheel(this.ul) * (1 + p.mis), tr = this.wheel(this.ur) * (1 - p.mis);
      const k = dt * 1000 / p.tau, kl = tl * this.vl <= 0 && Math.abs(tl) < Math.abs(this.vl) ? k * 1.8 : k, kr = tr * this.vr <= 0 && Math.abs(tr) < Math.abs(this.vr) ? k * 1.8 : k;
      this.vl += (tl - this.vl) * kl; this.vr += (tr - this.vr) * kr;
      const v = (this.vl + this.vr) / 2; let om = (this.vl - this.vr) / p.base; const lat = Math.abs(v * om), g = p.mu * 9810; if (lat > g) om *= g / lat;
      this.th += om * dt; this.x += v * Math.cos(this.th) * dt; this.y += v * Math.sin(this.th) * dt; this.moved += Math.abs(v) * dt + Math.abs(om) * dt * 40;
      const ms = X.next / 1000 | 0;
      if (this.phase === 'setup' && !this.o.noSweep && this.ul === 0 && this.ur === 0) { this.sweep = 75 * Math.sin(ms / 1000 * 2 * Math.PI / .9); } else this.sweep = 0;
      if (ms % 10 === 0) this.watchdog(ms / 1000);
      if (this.o.rec && ms % 20 === 0) this.frame(ms / 1000);
      if (ms > this.o.tmax * 1000) throw new E.Stop('time');
    }
  }
  frame(t) {
    for (let i = 0; i < this.n; i++) this.sv[i] = this.sense(i);
    const F = this.fr, w = this.P.watch; F.push({ t, x: this.x, y: this.y, th: this.th, l: this.ul, r: this.ur, vl: this.vl, vr: this.vr, s: Array.from(this.sv, v => Math.round(v * 100) / 100), m: this.mline, c: this.X.line, w: w.map(q => { const v = q.get(); return typeof v === 'number' && isFinite(v) ? Math.round(v * 1000) / 1000 : null; }) });
  }
  watchdog(t) {
    const T = this.track, c = Math.cos(this.th), s = Math.sin(this.th), hx = this.x + this.prm.ahead * c, hy = this.y + this.prm.ahead * s;
    if (this.phase === 'setup') { this.t0 = t; return; }
    const v = (Math.abs(this.vl) + Math.abs(this.vr)) / 2;
    if (this.prm.seq && this.btn.k < this.prm.seq.length) { this.t0 = t; return; }
    if (this.tMove === undefined) { if (this.moved > 12) { this.tMove = t; this.prog = t; } else if (t - (this.t0 || 0) > (this.o.wait || 14)) throw new E.Stop('nostart'); return; }
    // coverage
    const R = 4, gi = (this.x / 10) | 0, gj = (this.y / 10) | 0, hi = (hx / 10) | 0, hj = (hy / 10) | 0; let add = 0;
    for (const [a, b] of [[gi, gj], [hi, hj]]) for (let j = b - R; j <= b + R; j++) for (let i = a - R; i <= a + R; i++) { if (i < 0 || j < 0 || i >= T.gw || j >= T.gh) continue; const k = j * T.gw + i; if (T.on[k] && !this.seen[k]) { this.seen[k] = 1; add++; } }
    this.cov += add; if (add) { this.acc = (this.acc || 0) + add; if (this.acc > 6) { this.acc = 0; this.prog = t; this.ps = null; } }
    if (!this.ps && t - this.prog > .35) this.ps = { t: this.prog, l: this.ul, r: this.ur, m: this.mline, seen: t - (this.tSeen || 0) < .2, x: hx, y: hy };
    const C = this.cov / Math.max(1, T.cells);
    // line position in front of the sensors
    let sm = 0, sw = 0, mx = 0; for (let i = 0; i < this.n; i++) { this.look(i); const d = T.mask ? (T.inLine(this.lx, this.ly) ? 1 : 0) : T.invert ? 1 - this.sense(i) : this.sense(i); if (d > .4) { sm += this.sx[i]; sw++; } if (d > mx) mx = d; }
    if (sw && sw < this.n) { const e = sm / sw; this.lastSide = Math.abs(e) < this.prm.gap * .3 ? 0 : e > 0 ? -1 : 1; this.lastErr = e; this.tSeen = t; this.osc.n++; this.osc.sq += e * e; const g = e > this.prm.gap * .7 ? 1 : e < -this.prm.gap * .7 ? -1 : 0; if (g && g !== this.osc.s) { if (this.osc.s) this.osc.z++; this.osc.s = g; } }
    // all sensors black at once: cross line or finish box
    let nb = 0; for (let i = 0; i < this.n; i++) if (this.sense(i) > .5) nb++; if (nb >= this.n * .85 && !this.tZ) { if (this.bk === undefined || t - this.bkL > .03) this.bk = t; this.bkL = t; }
    const Z = T.end, inE = Z && (Math.hypot(this.x - Z.x, this.y - Z.y) < Z.r * 1.45 + 20 || Math.hypot(hx - Z.x, hy - Z.y) < Z.r * 1.45 + 20); if (inE) { this.inEnd = t; if (this.tE === undefined) this.tE = t; } if (this.tE !== undefined && t - this.tE > 2.5 && Math.abs(this.ul) + Math.abs(this.ur) > .02) throw new E0('overran');
    if (Math.abs(this.ul) + Math.abs(this.ur) < .02 && v < 12) { if (!this.tZ) this.tZ = t; if (t - this.tZ > (inE ? .5 : 1.6)) { if (inE) { this.cov = T.cells; this.lapT = t - this.tMove; throw new E0('finish'); } throw new E0('stopped'); } } else this.tZ = 0;
    // commanded but not turning
    for (const [u, w] of [[this.ul, this.vl], [this.ur, this.vr]]) { if (Math.abs(u) > .02 && this.wheel(u) === 0) { this.dead[0]++; this.dead[1] = Math.max(this.dead[1], Math.abs(u)); } } this.dead[2] += 2;
    const lim = Math.max(35, (this.n - 1) / 2 * this.prm.gap) + 35, far = Math.min(T.far(hx, hy), T.far(this.x, this.y) + 20), out = hx < -80 || hy < -80 || hx > T.W * T.res + 80 || hy > T.H * T.res + 80;
    if (far > lim) {
      if (this.offT < 0) { this.offT = t; this.lost = { box: this.inEnd !== undefined && t - this.inEnd < .8, t: this.tSeen || t, toff: t, side: this.lastSide, x: hx, y: hy, m: this.mline, l: this.ul, r: this.ur, v, blind: this.lastBlind && this.tSeen - this.lastBlind.t < .35 && this.lastBlind.t - (this.tSeen || t) < .35 ? this.lastBlind : null }; }
      else if (t - this.offT > .25 && !this.lost.l2) { this.lost.l2 = [this.ul, this.ur]; this.lost.m2 = this.mline; }
      if (t - this.offT > 2.2 || out) { this.ev.push({ k: 'lost', ...this.lost }); throw new E.Stop('lost'); }
    } else if (this.offT >= 0) { if (t - this.offT > .3) this.ev.push({ k: 'recover', ...this.lost, dur: t - this.offT }); this.offT = -1; }
    const back = Math.hypot(this.x - this.start.x, this.y - this.start.y) < 90 && Math.cos(this.th - this.start.th) > .3;
    if (!T.end && !this.lapT && t - this.tMove > 1.5 && ((back && C > .8) || (C > .965 && (this.full = (this.full || t)) < t - 1.5))) { this.lapT = t - this.tMove; throw new E.Stop('finish'); }
    if (t - this.prog > 7) throw new E.Stop(v < 15 && Math.abs(this.ul) + Math.abs(this.ur) < .02 ? 'stopped' : v < 15 ? 'weak' : 'noprog');
  }
  go() {
    let why = 'time', err = null;
    try {
      this.P.init(); this.P.run('setup'); this.phase = 'loop'; this.sweep = 0; this.reads.last = -1; if (this.w) this.calc();
      const full = this.w && this.n ? 2 ** this.n - 1 : 0;
      for (;;) {
        const t0 = this.X.t; this.lb = this.lr = this.lm = 0; this.P.run('loop'); this.P.tick(this.fast ? .5 : 1);
        const d = this.X.t - t0, L = this.loops; L.n++; L.sum += d; if (d > L.max) L.max = d;
        if (full && this.lr === full) { const k = this.lb; let p = this.pats.get(k); if (!p) this.pats.set(k, p = { n: 0, m: 0, t: this.X.t / 1e6 }); p.n++; if (this.lm) p.m++; }
      }
    } catch (e) { if (e instanceof E.Stop) why = e.why; else if (e instanceof RangeError) { why = 'stackoverflow'; } else { err = e; why = 'crash'; } }
    return { why, err };
  }
}

/* ================= auto build ================= */
function build(src, sel) {
  const board = boardOf(src, sel), b = new Bot(src, board, null, DEFAULTS, null, null, { tmax: 14, seed: 3 }); const pr = b.go(); if (pr.err) throw pr.err;
  const notes = [], pins = b.pins.filter(q => q && q.p < (board === 'uno' ? 20 : board === 'nano' ? 22 : 70)), name = q => Object.keys(q.names).sort((a, c) => q.names[c] - q.names[a])[0] || pinLabel(q.p, board);
  const allN = q => Object.keys(q.names).join(' ') || '', has = (q, r) => Object.keys(q.names).some(n => r.test(n));
  const outs = pins.filter(q => (q.mode === 1 || q.aw || q.dw) && !q.qtr && !q.servo), ins = pins.filter(q => (q.ar || q.dr || ((q.mode === 0 || q.mode === 2) && !q.dw)) && q.mode !== 1);
  const w = { sensors: [], buttons: [], L: null, R: null, stby: [], swap: false, mux: null, other: [], out: new Set(), idleHi: new Set() };
  // multiplexer
  const sig = ins.filter(q => q.ar && !has(q, RX.pot)); let selP = outs.filter(q => q.dw && !q.aw && has(q, RX.sel) && !has(q, /stby|^en/i));
  if (sig.length && sig.length <= 2 && selP.length >= 2) {
    selP.sort((a, c) => (+(/(\d)/.exec(name(a)) || [0, 9])[1]) - (+(/(\d)/.exec(name(c)) || [0, 9])[1]) || a.ord - c.ord); selP = selP.slice(0, 4);
    const sp = selP.map(q => q.p), chs = new Set(); for (const s of b.arState || []) { const [p, st] = s.split(/:(.*)/); let c = 0; const m = new Map((st || '').split(',').map(z => z.split('=').map(Number))); sp.forEach((z, k) => { if (m.get(z)) c |= 1 << k; }); chs.add(p + ':' + c); }
    w.mux = { sig: sig.map(q => q.p), pins: sp }; w.sensors = [...chs].map(s => s.split(':').map(Number)).sort((a, c) => a[0] - c[0] || a[1] - c[1]).map(([p, c]) => ({ pin: p, ch: c, name: 'CH' + c, an: true }));
    notes.push('Multiplexer found: ' + w.sensors.length + ' sensors are read through one analog pin.');
  } else {
    const qp = b.objs.find(o => o.pins); let S;
    if (qp) S = qp.pins.map(p => b.pin(p)); else {
      S = ins.filter(q => !(q.mode === 2 && !q.ar) && !has(q, RX.btn) && !has(q, RX.us) && !has(q, RX.enc) && !has(q, RX.pot) && (q.ar || q.dr)); if (S.length < 2) { const alt = ins.filter(q => (q.ar || q.dr) && !has(q, RX.btn) && !has(q, RX.us) && !has(q, RX.pot)); if (alt.length > S.length) S = alt; }
      if (S.some(q => q.ar) && S.filter(q => q.ar).length >= 2) { const A = S.filter(q => q.ar); if (A.length !== S.length && S.length - A.length < 2) S = A; }
      const nm = S.map(name), sd = nm.map(sideOf), nums = nm.map(n => { const m = /(\d+)(?!.*\d)/.exec(n); return m ? +m[1] : NaN; });
      const uniq = new Set(nm).size === nm.length;
      if (uniq && sd.includes(-1) && sd.includes(1)) { const ext = n => /far|ext|out|most|corner|edge|ll|rr|2/i.test(n) ? 2 : 1; S = S.map((q, i) => ({ q, k: sd[i] * ext(nm[i]) + (sd[i] ? 0 : 0), i })).sort((a, c) => a.k - c.k || a.i - c.i).map(z => z.q); }
      else if (uniq && nums.every(n => n === n) && new Set(nums).size === nums.length) S = S.map((q, i) => [q, nums[i]]).sort((a, c) => a[1] - c[1]).map(z => z[0]);
      else S.sort((a, c) => a.ord - c.ord);
    }
    const dup = new Map(); S.forEach(q => { const n = name(q); dup.set(n, (dup.get(n) || 0) + 1); }); const ix = {};
    w.sensors = S.map(q => { let n = name(q); if (dup.get(n) > 1) { ix[n] = (ix[n] ?? -1) + 1; n += '[' + ix[n] + ']'; } return { pin: q.p, name: n, an: !!q.ar }; });
  }
  const sp = new Set(w.sensors.map(s => s.pin)); if (w.mux) w.mux.pins.forEach(p => sp.add(p));
  for (const q of ins) if (!sp.has(q.p)) { if (has(q, RX.us) || has(q, RX.enc) || has(q, RX.pot) || !q.dr) w.other.push({ pin: q.p, name: name(q) }); else w.buttons.push({ pin: q.p, name: name(q) }); }
  // motors
  const mo = b.objs.filter(o => /^(AF_DCMotor|L298N|Motor)$/.test(o.cls) && o.used);
  if (mo.length) {
    const s = mo.map(o => sideOf(o.nm || '') || 0); let li = s.indexOf(-1), ri = s.indexOf(1); if (li < 0 || ri < 0) { li = 0; ri = mo.length > 2 ? mo.findIndex((o, i) => i && o.a[0] >= 3) : 1; if (ri < 0) ri = 1; }
    w.L = { type: 'obj', id: mo[li].id, name: mo[li].nm }; if (mo[ri]) w.R = { type: 'obj', id: mo[ri].id, name: mo[ri].nm }; if (mo.length > 2) notes.push(mo.length + ' motors found; simulating one per side.');
  } else {
    let M = outs.filter(q => !sp.has(q.p)); for (const q of [...M]) { if (has(q, RX.stby)) { w.stby.push(q.p); M = M.filter(z => z !== q); } else if (has(q, RX.led) || has(q, RX.us) || (q.p === 13 && !Object.keys(q.names).some(n => sideOf(n) || abOf(n)) && !q.aw)) { w.other.push({ pin: q.p, name: name(q) }); M = M.filter(z => z !== q); } }
    const sc = M.map(q => { const n = Object.keys(q.names); return n.map(sideOf).find(Boolean) || n.map(abOf).find(Boolean) || 0; }); let A = M.filter((_, i) => sc[i] < 0), B = M.filter((_, i) => sc[i] > 0), U = M.filter((_, i) => !sc[i]);
    if (!A.length || !B.length || Math.abs(A.length - B.length) > 1 || U.length > 1) { const all = [...M].sort((a, c) => a.ord - c.ord); const pw = all.filter(q => q.aw && has(q, /en|pwm|sp/i)), di = all.filter(q => !pw.includes(q)); if (pw.length === 2 && di.length >= 2) { A = [pw[0], ...di.slice(0, di.length >> 1)]; B = [pw[1], ...di.slice(di.length >> 1)]; } else { const h = all.length >> 1; A = all.slice(0, h); B = all.slice(h, h * 2); } if (M.length) notes.push('The motor pin names do not show which side is which. Check them below.'); }
    const mk = S => {
      if (!S.length) return null; const f = q => fwdOf(name(q));
      let en = S.length >= 3 ? S.find(q => has(q, /^en|pwm|speed|spd|^e[ab]$/i) && q.aw) || S.find(q => has(q, /^en|pwm|speed|spd/i)) || S.find(q => q.aw && S.filter(z => z.aw).length === 1) : null; const rest = S.filter(q => q !== en).sort((a, c) => f(c) - f(a) || (+(/(\d)(?!.*\d)/.exec(name(a)) || [0, 0])[1]) - (+(/(\d)(?!.*\d)/.exec(name(c)) || [0, 0])[1]) || a.ord - c.ord);
      if (en) return { type: 'en2', en: en.p, a: rest[0].p, b: rest[1] && rest[1].p, name: S.map(name).join(' ') };
      if (S.length === 2) { const d = S.find(q => has(q, /dir/i)) || (S.some(q => has(q, /^en|pwm|speed/i)) && S.find(q => !q.aw)); if (d) return { type: 'pwmdir', en: S.find(q => q !== d).p, a: d.p, name: S.map(name).join(' ') }; return { type: 'in2', a: rest[0].p, b: rest[1].p, name: S.map(name).join(' ') }; }
      if (S.length === 1) return { type: 'one', en: S[0].p, name: name(S[0]) };
      return { type: 'in2', a: rest[0].p, b: rest[1] && rest[1].p, name: S.map(name).join(' ') };
    };
    w.L = mk(A); w.R = mk(B); const used = new Set([w.L, w.R].filter(Boolean).flatMap(m => [m.en, m.a, m.b])); M.filter(q => !used.has(q.p)).forEach(q => w.other.push({ pin: q.p, name: name(q) }));
  }
  fixOut(w);
  const an = w.sensors.some(s => s.an); let drv = 'L298N'; if (/TB6612|stby|pwma|ain1/i.test(src)) drv = 'TB6612'; else if (/AFMotor|L293/i.test(src)) drv = 'L293D'; else if (/BTS7960|\bR_?PWM|\bL_?PWM/i.test(src)) drv = 'BTS7960'; else if (/DRV8833/i.test(src) || (w.L && w.L.type === 'in2' && /H-?Bridge/i.test(src))) drv = 'DRV8833';
  return { board, w, notes, driver: drv, analog: an, arc: /arc[- _]?sensor/i.test(src), watch: b.P.watch.map(x => ({ n: x.n, line: x.line, local: x.local })), lints: b.P.info.lints, includes: b.P.info.includes, rep: [...b.rep.values()], pins: pins.map(q => ({ p: q.p, l: pinLabel(q.p, board), n: allN(q) })), probeWhy: pr.why, thr: guessThr(src) };
}
const fixOut = w => { w.out = new Set([w.L, w.R].filter(Boolean).flatMap(m => [m.en, m.a, m.b]).filter(p => p !== undefined).concat(w.stby)); if (!(w.idleHi instanceof Set)) w.idleHi = new Set(); return w; };
const guessThr = s => { const m = /\b(?:thr\w*|threshold\w*|limit|cutoff)\b[^=\d\n]*[= ]\s*(\d{2,4})/i.exec(s); return m ? +m[1] : 0; };

let fitTrack = null;
function run(src, board, w, prm, track, start, o) {
  const b = new Bot(src, board, fixOut(w), { ...DEFAULTS, ...prm }, track, start, { tmax: 60, seed: 1, ...o }); const r = b.go(); if (r.err) throw r.err;
  if (b.roots.size === 1) { // loop() only calls one function (menu -> run): show lines inside that function
    const root = [...b.roots][0], c = new Map(), cut = m => { if (!m || m.length < 2 || m[0] !== root) return m; let z = c.get(m); if (!z) c.set(m, z = m.slice(1)); return z; };
    for (const f of b.fr) f.m = cut(f.m); b.mline = cut(b.mline); if (b.ps) b.ps.m = cut(b.ps.m); for (const e of b.ev) { e.m = cut(e.m); e.m2 = cut(e.m2); }
  }
  const t = b.X.t / 1e6, C = b.cov / Math.max(1, track.cells);
  return { why: r.why, ok: r.why === 'finish', t, lap: b.lapT || 0, cov: Math.min(1, C), tMove: b.tMove, dist: b.moved, bot: b };
}
// tries wiring variants on an easy track: black=HIGH/LOW, motor swap, motor direction
function autofit(src, B, prm) {
  fitTrack = fitTrack || preset('curve', 20); const T = fitTrack, w = B.w, out = [];
  if (!w.L || !w.R || w.sensors.length < 1) return null;
  const V = []; for (const pol of [1, 0]) for (const sw of [false, true]) for (const [li, ri] of [[false, false], [true, true], [true, false], [false, true]]) V.push({ pol, sw, li, ri, c: (pol ? 0 : .5) + (sw ? 1 : 0) + (li ? 1 : 0) + (ri ? 1 : 0) - (li && ri ? .5 : 0) });
  V.sort((a, b) => a.c - b.c); let best = null;
  for (const v of V) {
    const W = { ...w, L: { ...w.L, inv: v.li }, R: { ...w.R, inv: v.ri }, swap: v.sw }; let s = 0;
    try { const r = run(src, B.board, W, { ...prm, digBlack: v.pol, noise: 2 }, T, T.start, { tmax: 26, wait: 9, seed: 2 }); s = r.ok || (r.why === 'time' && r.cov > .4) ? 1.2 : r.cov; if (r.why === 'nostart' || r.cov < .06) s = 0; } catch (e) { s = 0; }
    v.s = s - v.c * .06; out.push(v); if (!best || v.s > best.s) best = v; if (s >= .9) break;
  }
  if (best.s < .12) return { ok: false, v: V[0] };
  return { ok: best.s > .7, v: best, tried: out.length };
}

/* ================= report ================= */
const ms = v => v >= 100 ? Math.round(v) + ' ms' : v.toFixed(v < 10 ? 1 : 0) + ' ms';
function findings(B, r) {
  const b = r.bot, F = [], prm = b.prm, add = (sev, id, line, title, why, fix) => F.push({ sev, id, line, title, why, fix: fix || '' });
  const srcL = l => l; const t1 = t => t.toFixed(1) + ' s';
  // 1. what happened at the moment of failure
  const L = b.ev.filter(e => e.k === 'lost').pop() || b.ev.filter(e => e.k === 'recover').sort((a, c) => c.dur - a.dur)[0];
  if (L) {
    const [l, rr] = L.l2 || [L.l, L.r], turn = l - rr, m = L.m2 || L.m, ln = m[m.length - 1], from = m.length > 1 ? ', called from line ' + m[0] : '', side = L.side < 0 ? 'left' : L.side > 0 ? 'right' : 'center', at = ' at ' + t1(L.t), sp = Math.round(L.v) + ' mm/s', rec = L.k === 'recover';
    const cmd = 'Motor command was left ' + Math.round(l * 255) + ', right ' + Math.round(rr * 255) + ' (line ' + ln + from + ').';
    if (L.box) add('bad', 'overran', ln, 'Drove through the finish box' + at, cmd + ' Speed ' + sp + '.', 'Stop sooner once every sensor is black, or enter the box more slowly.');
    else if (L.blind && L.blind.mm > 18) add('bad', 'blind', L.blind.line, 'Lost the line' + at + ': the robot was blind for ' + Math.round(L.blind.ms) + ' ms', 'Line ' + L.blind.line + ' stopped sensor reading for ' + ms(L.blind.ms) + '. In that time the robot moved ' + Math.round(L.blind.mm) + ' mm, and the line is ' + b.track.line + ' mm wide. ' + cmd, 'Remove delay() or keep it to 1-2 ms. End a turn by checking the sensors, not by time.');
    else if (Math.abs(l) < .02 && Math.abs(rr) < .02) add('bad', 'loststop', ln, 'Lost the line' + at + ' and switched the motors off', 'The code stops the motors when every sensor is white. ' + cmd, 'Do not stop. Turn toward the side where the line was last seen:\nif (allWhite) {\n  if (lastError > 0) turnRight();\n  else turnLeft();\n}');
    else if (L.side && Math.abs(turn) < .08) add('bad', 'loststraight', ln, 'Lost the line' + at + ' but kept driving straight', 'The line was last seen on the ' + side + ', but no turn command followed. ' + cmd + ' The code does not handle "all sensors white" properly.', 'Save lastError while the line is visible. When all sensors are white, turn toward lastError instead of using error = 0:\nif (allWhite) error = (lastError > 0) ? 5 : -5;\nelse lastError = error;');
    else if (L.side && Math.sign(turn) !== L.side) add('bad', 'wrongturn', ln, 'Turned the wrong way' + at, 'The line was on the ' + side + ', but the motors turned ' + (turn > 0 ? 'right' : 'left') + '. ' + cmd, 'Check whether the if/else condition or the left and right speeds are swapped. With PID, try swapping the signs in leftSpeed = base + pid and rightSpeed = base - pid.');
    else if (L.side) add('bad', 'tooslow', ln, 'Turned too weakly' + at, 'The robot turned the correct way (' + side + '), but not hard enough at ' + sp + '. ' + cmd, Math.min(l, rr) >= 0 ? 'On sharp turns run the inner wheel backward (negative speed), or lower the base speed before the turn.' : 'Lower the base speed, or raise Kp or the turn speed.');
    else add('bad', 'lost', ln, 'Lost the line' + at, cmd + ' Speed ' + sp + '. The line was in the center just before, so the robot was too fast for a sharp corner or gap.', 'Use the outer sensors to detect corners (for example, all right sensors black = 90° right turn).');
    F[F.length - 1].t = L.t; F[F.length - 1].minor = rec; if (rec) { F[F.length - 1].sev = 'warn'; F[F.length - 1].title += ' (it recovered)'; }
  }
  const off0 = r.why === 'nostart' && b.phase === 'loop' && !b.stbyOff && Math.abs(b.ul) + Math.abs(b.ur) < .02 && b.sx.every((_, i) => { const d = b.look(i); return (b.track.invert ? 1 - d : d) < .4; });
  if (off0) add('bad', 'nostart', b.mline[b.mline.length - 1], 'All sensors are off the line at the start, so the robot never moved', 'Every sensor sees white, and the code has no action for that. A slightly crooked start does the same on the real robot: sometimes it runs, sometimes it does not.', 'When all sensors are white, turn to search for the line:\nelse {\n  if (lastTurn < 0) turnLeft();\n  else turnRight();\n}');
  else if (r.why === 'nostart') { const anyM = [...b.pins].some(q => q && b.w.out.has(q.p) && (q.dw || q.aw)); const stuck = b.phase === 'setup'; add('bad', 'nostart', b.X.line, 'The robot never moved', stuck ? 'The code is stuck inside setup() at line ' + b.X.line + '.' : b.stbyOff ? 'The driver STBY pin was never set HIGH, so the motors are off.' : Math.abs(b.ul) + Math.abs(b.ur) > .02 ? 'The motors get a command (left ' + Math.round(b.ul * 255) + ', right ' + Math.round(b.ur * 255) + '), but that PWM is too low to turn the wheels.' : anyM ? 'The code writes to the motor pins, but never in a way that turns them. Check both the enable/PWM pin and the IN pins.' : 'The code never writes to the motor pins.', b.stbyOff ? 'Add digitalWrite(STBY, HIGH); in setup().' : 'Check the motor pins in the Robot tab.'); }
  if (r.why === 'overran') { add('bad', 'overran', b.mline[b.mline.length - 1], 'Reached the finish box but did not stop', 'The robot finished the track, but the code did not switch the motors off on the box.', 'Stop when every sensor stays black for a short time.'); F[F.length - 1].t = b.tE; }
  if (r.why === 'stopped' && b.bk !== undefined && b.bkL > b.tZ - .7) { const len = Math.round((b.bkL - b.bk) * 1000), ln = b.mline; add('bad', 'falsestop', ln[0], 'Stopped mid-track at ' + t1(b.bk) + ', mistaking it for the finish box', 'Almost all sensors were black together for ' + len + ' ms. A cross line, a T-joint, or the sensor bar turning parallel to the line looks the same. A weaker battery makes the robot slower, so the black lasts longer. That is why it stops only sometimes.', 'Raise the finish time (finish timeout / T-Stop) so that crossing a line does not trigger it. A cross line is 20-30 mm; a finish box is usually over 150 mm.'); F[F.length - 1].t = b.bk; }
  else if (r.why === 'stopped') add('bad', 'stopped', b.mline[b.mline.length - 1], 'The robot stopped mid-track', 'Line ' + b.mline.join(' → ') + ' switched the motors off and they never came back on.', 'Check whether stop() is called when all sensors are black or all are white. A cross line also makes every sensor black.');
  if (r.why === 'weak') add('bad', 'weak', b.mline[b.mline.length - 1], 'PWM is sent but the wheels do not turn', 'PWM left ' + Math.round(b.ul * 255) + ', right ' + Math.round(b.ur * 255) + ' is not enough at this battery voltage.', 'Set a minimum PWM, for example speed = max(speed, 70).');
  if (r.why === 'noprog') { const q = b.ps || { t: r.t, l: b.ul, r: b.ur, m: b.mline }, ln = q.m[q.m.length - 1]; add('bad', 'noprog', ln, 'No progress after ' + t1(q.t), (q.seen ? 'At a sharp corner or joint the robot turned the wrong way and went back along the same path.' : 'The robot could not see the line (gap or sharp corner), kept turning, then picked up the old line and went backward.') + ' Motors were left ' + Math.round(q.l * 255) + ', right ' + Math.round(q.r * 255) + ' (line ' + q.m.join(' → ') + ').', q.seen ? 'Slow down at corners, and remember which outer sensor saw the next line.' : 'When all sensors are white, drive straight for 100-150 ms first (to cross a gap), then turn toward lastError.'); F[F.length - 1].t = q.t; }
  if (r.why === 'stackoverflow') add('bad', 'so', b.X.line, 'A function keeps calling itself', 'The board will run out of memory and reset.', 'Do not call loop() or any function from inside itself.');
  // 2. values that go wrong while running
  for (const x of b.rep.values()) {
    const N = x.n > 1 ? ' (' + x.n + ' times)' : '';
    switch (x.id) {
      case 'pwm': add('bad', 'pwm', x.line, 'PWM outside 0-255: ' + (x.min < 0 ? x.min : x.max) + N, (x.min < 0 ? 'Sending ' + x.min + ' gives the board ' + (x.min & 255) : 'Sending ' + x.max + ' gives the board ' + (x.max & 255)) + ', so the motor suddenly runs at a wrong speed. It only happens when the error is large, which is why it seems to work sometimes.', 'Just before analogWrite:\nleftSpeed = constrain(leftSpeed, 0, 255);\nrightSpeed = constrain(rightSpeed, 0, 255);'); break;
      case 'overflow': add('bad', 'overflow', x.line, x.b + ' overflow: ' + Math.round(x.max > 32767 ? x.max : x.min) + N, 'An int holds at most 32767. Above that the value jumps to negative and the robot swings the wrong way.', 'Make the variable long, or limit the integral:\nI = constrain(I, -5000, 5000);'); break;
      case 'narrow': add('bad', 'narrow', x.line, (x.min < 0 ? Math.round(x.min) : Math.round(x.max)) + ' does not fit in ' + x.b + N, 'The value is outside the range of ' + x.b + ', so it is cut and becomes a different number.', 'Use int or long.'); break;
      case 'nan': add('bad', 'nan', x.line, 'The result is NaN' + N, 'It comes from dividing by zero. The motor speed becomes 0 or wrong.', 'Check before dividing: if (sum > 0)'); break;
      case 'oob': add('bad', 'oob', x.line, 'Reading outside the array: ' + (x.b || 'array') + '[' + x.a + ']' + N, 'You have no data at that index. A random number comes from memory, so the robot behaves differently each time.', 'Loop while i < size, not i <= size.'); break;
      case 'uninit': add('bad', 'uninit', x.line, "'" + x.a + "' has no starting value" + N, 'A local variable without a value holds whatever was in memory, so each power-on can give a different result. This is a common reason for "sometimes works, sometimes does not".', 'Add = 0 where it is declared.'); break;
      case 'divzero': add(x.a === 'map()' ? 'warn' : 'bad', 'divzero', x.line, 'Division by zero' + N, 'When all sensors are white the sum is 0, so the position comes out wrong.', 'if (sum == 0) position = lastPosition;\nelse position = weighted / sum;'); break;
      case 'nomode': add('bad', 'nomode', x.line, 'Missing pinMode: pin ' + pinLabel(x.a, b.board) + (x.b ? ' (' + x.b + ')' : ''), 'The pin is not an OUTPUT, so the driver does not get a proper signal.', 'In setup(): pinMode(' + (x.b || x.a) + ', OUTPUT);'); break;
      case 'nopwm': add('bad', 'nopwm', x.line, 'Pin ' + pinLabel(x.a, b.board) + ' has no PWM' + N, 'analogWrite on this pin only gives full on (128 or more) or off. Speed control will not work.', 'Use a PWM pin: ' + (PWM[b.board] || []).slice(0, 8).join(', ') + '.'); break;
      case 'servopwm': add('bad', 'servopwm', x.line, 'The Servo library disables PWM on pins 9 and 10', 'Motor speed control no longer works on this pin.', 'Move the motor PWM to pin 3, 5, 6 or 11.'); break;
      case 'nocal': add('bad', 'nocal', x.line, 'The QTR sensors were never calibrated', 'Without calibrate(), readLine gives wrong values.', 'In setup():\nfor (int i = 0; i < 200; i++) { qtr.calibrate(); delay(5); }'); break;
      case 'qtrpins': add('bad', 'qtrpins', x.line, 'The QTR sensor pins are not set', '', 'Add qtr.setSensorPins(...).'); break;
      case 'noret': add('bad', 'noret', x.line, x.a + '() does not always return a value', 'Some paths have no return, so a random number comes back.', 'Add a default return at the end of the function.'); break;
      case 'lib': add('info', 'lib', x.line, 'The ' + x.a + ' library is not simulated', 'Its calls are skipped.'); break;
      case 'interrupt': add('info', 'interrupt', x.line, 'Interrupts and encoders are not simulated', 'Encoder counts stay at 0.'); break;
      case 'ocr': add('info', 'ocr', x.line, 'PWM through the ' + x.a + ' register is not simulated', 'Use analogWrite so the simulator can read the speed.'); break;
    }
  }
  // 3. timing
  if (b.txBlock > 2e4 && b.tMove !== undefined) { const pct = 100 * b.txBlock / b.X.t; if (pct > 5) add(pct > 25 ? 'bad' : 'warn', 'serial', b.txLine, 'Serial.print blocks the robot ' + Math.round(pct) + '% of the time', 'Sending text at ' + b.baud + ' baud takes time, and sensors are not read meanwhile. Each loop takes about ' + ms(b.loops.sum / Math.max(1, b.loops.n) / 1000) + '.', 'Turn Serial.print off while running, or use Serial.begin(115200).'); }
  for (const g of [...b.reads.gaps.values()].sort((a, c) => c.mm - a.mm).slice(0, 3)) if (g.isDelay && g.mm > 12 && !F.some(f => f.id === 'blind' && f.line === g.line)) add(g.mm > 25 ? 'bad' : 'warn', 'delay', g.line, 'delay makes the robot drive ' + Math.round(g.mm) + ' mm blind', 'This line stops sensor reading for ' + ms(g.ms) + ' (' + g.n + ' times). The line is ' + b.track.line + ' mm wide.', 'Shorten or remove the delay.');
  // 4. sensor patterns that no branch handles
  const all = [...b.pats].filter(([, p]) => p.n > 1), hm = all.filter(([, p]) => p.m).length; const un = all.filter(([, p]) => p.m === 0 && p.n > 2).sort((a, c) => c[1].n - a[1].n);
  if (hm >= 2 && un.length) { const show = un.slice(0, 5).map(([k]) => Array.from({ length: b.n }, (_, i) => k >> i & 1 ? '■' : '□').join('')).join('   '); add(r.ok ? 'warn' : 'bad', 'pattern', 0, 'No if handles ' + un.length + ' of the sensor patterns seen', show + '\n(■ = black, left to right). On these patterns the motors keep the previous command.', 'Add these patterns, or put an else at the end.'); }
  // 5. behaviour
  const o = b.osc, dur = Math.max(1, r.t - (b.tMove || 0)), hz = o.z / 2 / dur, rms = Math.sqrt(o.sq / Math.max(1, o.n)); if (hz > 1.2 && rms > prm.gap * .75 && b.tMove !== undefined) add('warn', 'osc', 0, 'The robot swings left and right (' + hz.toFixed(1) + ' times per second)', 'It moves about ' + Math.round(rms) + ' mm off the line. With a full battery or more speed, this swing is what loses the line.', 'Raise Kd or lower Kp a little. In if-else code, reduce the speed difference in turns.');
  if (b.dead[0] > b.dead[2] * .08 && b.tMove !== undefined) add('warn', 'dead', 0, 'Low PWM leaves a wheel stopped (' + Math.round(100 * b.dead[0] / b.dead[2]) + '% of the time)', 'The code asks for speed (up to ' + Math.round(b.dead[1] * 255) + '), but the wheel does not turn with this battery and motor. A lower battery makes it worse.', 'Set a minimum PWM, for example if (speed > 0 && speed < 60) speed = 60;');
  // 6. static checks
  for (const l of B.lints) switch (l.id) {
    case 'asgcond': add('bad', 'asgcond', l.line, 'The ' + l.a + ' uses = instead of ==', 'This sets the value instead of checking it, so the condition always gives the same result.', 'if (x == 1)'); break;
    case 'ifsemi': add('bad', 'ifsemi', l.line, 'There is a ; right after if (...)', 'Because of it, the code below always runs, whatever the condition is.', 'Remove the ;'); break;
    case 'forsemi': add('warn', 'forsemi', l.line, 'There is a ; right after for (...)', 'The loop runs empty and the code below runs only once.', 'Remove the ;'); break;
    case 'chaincmp': add('bad', 'chaincmp', l.line, 'a < b < c does not work in C++', '', 'Write if (a < b && b < c).'); break;
    case 'eqstmt': add('bad', 'eqstmt', l.line, '== does not set a value', '', 'Use =.'); break;
    case 'nocall': add('bad', 'nocall', l.line, l.a + ' is missing ()', 'The function is not being called.', l.a + '();'); break;
    case 'intdiv': add('warn', 'intdiv', l.line, l.a + ' gives 0', 'Dividing two whole numbers drops the decimals.', l.a.replace('/', '.0/')); break;
    case 'defsemi': add('warn', 'defsemi', l.line, '#define ' + l.a + ' ends with ;', 'This often causes compile errors.', 'Remove the ;'); break;
    case 'defeq': add('bad', 'defeq', l.line, '#define ' + l.a + ' does not need =', 'The Arduino IDE will give an error.', '#define ' + l.a + ' 5'); break;
  }
  if (F.length && ['falsestop', 'wrongturn', 'loststraight', 'tooslow', 'lost', 'noprog', 'loststop'].includes(F[0].id)) { const q = F.find(f => ['pwm', 'uninit', 'oob', 'overflow', 'divzero', 'nomode', 'nopwm', 'narrow', 'asgcond', 'ifsemi'].includes(f.id)); if (q) F[0].fix = 'Fix the errors below first (start with line ' + q.line + '). They may be the cause of this.'; }
  F.forEach((f, i) => { if (f.t !== undefined && !f.minor && i < 2) f.ev = 1; });
  const rank = { bad: 0, warn: 1, info: 2 }, key = new Set();
  return F.filter(f => { const k = f.id + f.line; if (key.has(k)) return false; key.add(k); return true; }).sort((a, c) => (c.ev || 0) - (a.ev || 0) || rank[a.sev] - rank[c.sev]);
}
const FACT = {
  bat: { n: 'Battery', v: [6.4, 6.8, 7.2, 7.6, 8.0, 8.4], f: (p, s, v) => { p.vbat = v; }, l: v => v + 'V' },
  spd: { n: 'Stronger motor', v: [-.15, -.09, -.04, .04, .09, .15], f: (p, s, v) => { p.mis = v; }, l: v => (v > 0 ? 'L ' : 'R ') + Math.round(Math.abs(v) * 200) + '%' },
  light: { n: 'Light', v: [-1, -.6, -.2, .2, .6, 1], f: (p, s, v) => { p.light = v; }, l: v => (v > 0 ? '+' : '−') + Math.round(Math.abs(v) * 5) },
  off: { n: 'Start offset (mm)', v: [-25, -15, -6, 6, 15, 25], f: (p, s, v) => { s.x += Math.sin(s.th) * -v; s.y += Math.cos(s.th) * v; }, l: v => (v > 0 ? 'R ' : 'L ') + Math.abs(v) },
  ang: { n: 'Start angle', v: [-20, -12, -5, 5, 12, 20], f: (p, s, v) => { s.th += v * Math.PI / 180; }, l: v => v + '°' },
  grip: { n: 'Wheel grip', v: [.2, .3, .4, .55, .75, 1], f: (p, s, v) => { p.mu = v; }, l: v => String(v) }
};
FACT.mix = { n: 'All mixed', v: [1, 2, 3, 4, 5, 6], l: v => '#' + v, f: (p, s, v) => { const r = rng(v * 97), u = a => (r() * 2 - 1) * a, hi = p.vrate > 9 ? 1.5 : 1; p.vbat = +((6.6 + r() * 1.8) * hi).toFixed(2); p.mis = u(.1); p.light = u(.7); p.mu = .3 + r() * .6; p.noise = 6 + r() * 20; p.tau = 70 + r() * 70; const o = u(18); s.x -= Math.sin(s.th) * o; s.y += Math.cos(s.th) * o; s.th += u(.25); } };
function vary(prm, start, k, i) { const p = { ...prm }, s = { ...start }; const F = FACT[k]; let v = F.v[i]; if (k === 'bat' && prm.vrate > 9) v = +(v * 1.5).toFixed(1); F.f(p, s, v); return { p, s, label: F.l(v), seed: 11 + i * 7 + Object.keys(FACT).indexOf(k) * 101 }; }
root.LFR = { Track, preset, PRESETS, fromGray, rasterPath, build, run, autofit, findings, vary, FACT, DEFAULTS, DROP, pinLabel, boardOf, fixOut, rng };
})(typeof self !== 'undefined' ? self : globalThis);
if (typeof module !== 'undefined') module.exports = (typeof self !== 'undefined' ? self : globalThis).LFR;

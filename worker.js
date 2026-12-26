/* Runs builds and simulations off the page thread. The same handler is used directly when workers are unavailable. */
if (typeof importScripts === 'function') importScripts('engine.js', 'sim.js');
(function (root) {
'use strict';
const L = root.LFR, tracks = new Map();
const pass = w => ({ ...w, out: undefined, idleHi: undefined });
function handle(m) {
  try {
    if (m.cmd === 'track') { const t = m.t, T = new L.Track(t.W, t.H, t.res, t.px, { line: t.line, invert: t.invert, mask: t.mask, end: t.end }); tracks.clear(); tracks.set(m.key, T); return { ok: 1 }; }
    if (m.cmd === 'build') { const B = L.build(m.src, m.board); return { B: { ...B, w: pass(B.w), rep: [], thr: B.thr } }; }
    if (m.cmd === 'fit') return { fit: L.autofit(m.src, { ...m.B, w: { ...m.B.w } }, m.prm) };
    if (m.cmd === 'image') { const t = L.fromGray(m.g, m.W, m.H, m.line, m.inv); return { t: t && { W: t.W, H: t.H, res: t.res, px: t.px, line: t.line, invert: t.invert, start: t.start, mask: t.mask, end: t.end } }; }
    if (m.cmd === 'run') {
      const T = tracks.get(m.key), r = L.run(m.src, m.B.board, { ...m.B.w }, m.prm, T, m.start, { tmax: m.tmax || 60, seed: m.seed || 1, rec: !m.lite, noSweep: m.noSweep }), b = r.bot;
      const o = { why: r.why, ok: r.ok, t: r.t, lap: r.lap, cov: r.cov, tMove: r.tMove || 0 };
      if (m.lite) return { r: o };
      return { r: { ...o, frames: b.fr, F: L.findings(m.B, r), watch: b.P.watch.map(w => ({ n: w.n, local: w.local })), serial: b.text, loop: b.loops.sum / Math.max(1, b.loops.n) / 1000, setup: b.t0 || 0, ev: b.ev.map(e => ({ k: e.k, t: e.t, x: e.x, y: e.y })) } };
    }
  } catch (e) { return { err: { msg: e.message, line: e.line || 0, hint: e.hint || '', code: e.line !== undefined } }; }
}
root.lfrHandle = handle;
if (typeof importScripts === 'function') root.onmessage = e => { const r = handle(e.data); r.id = e.data.id; root.postMessage(r); };
})(typeof self !== 'undefined' ? self : globalThis);

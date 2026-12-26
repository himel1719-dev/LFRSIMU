{
const $ = i => document.getElementById(i), L = window.LFR, esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const KEY = 'lfr-sim-1';

/* ---------- workers ---------- */
const N = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)); let pool = [], seq = 0; const wait = new Map();
let useW = true;
const mkW = () => { const w = new Worker('worker.js'); w.busy = 0; w.onmessage = e => { w.busy--; w.alive = true; const p = wait.get(e.data.id); wait.delete(e.data.id); if (p) p.ok(e.data); }; w.onerror = () => fallback(); return w; };
function fallback() { if (!useW) return; useW = false; pool.forEach(w => w.terminate()); pool = []; for (const [id, p] of wait) { wait.delete(id); setTimeout(() => p.ok(local(p.m)), 0); } }
let curTrackMsg = null;
function local(m) { if (m.cmd === 'run' && curTrackMsg) window.lfrHandle(curTrackMsg); return window.lfrHandle(m); }
const post = (w, m) => new Promise(ok => { const id = ++seq; m.id = id; wait.set(id, { ok, m }); w.busy++; w.postMessage(m); });
function ask(m) { if (!useW) return new Promise(r => setTimeout(() => r(local(m)), 0)); return post(pool.reduce((a, b) => b.busy < a.busy ? b : a), m); }
try { pool = [mkW()]; post(pool[0], { cmd: 'build', src: 'void setup(){pinMode(2,INPUT);}void loop(){digitalRead(2);}' }); setTimeout(() => { if (useW && !pool[0].alive) fallback(); }, 6000); } catch (e) { useW = false; }
function sendTrack() { const T = S.T; curTrackMsg = { cmd: 'track', key: S.tk, t: { W: T.W, H: T.H, res: T.res, px: T.px, line: T.line, invert: T.invert, mask: T.mask, end: T.end } }; if (useW) pool.forEach(w => post(w, { ...curTrackMsg })); }

/* ---------- state ---------- */
const S = { src: '', prm: { ...L.DEFAULTS }, touched: {}, ov: {}, board: 'auto', trk: { id: 'curve' }, paths: null, T: null, tk: 0, start: null, B: null, sig: '', fit: null, res: null, t: 0, play: true, rate: 1, zoom: false, tab: 'manual', boxes: [], home: null, cps: [], cpsAuto: true, at: 0, drag: null, vars: ['L motor', 'R motor'], cell: null };
function saved() { return { v: 2, home: S.trk.img ? null : S.home, cps: S.cpsAuto || S.trk.img ? null : S.cps, at: S.trk.img ? 0 : S.at, boxes: S.boxes, src: S.src, prm: S.prm, touched: S.touched, ov: S.ov, sig: S.sig, fit: S.fit, board: S.board, trk: S.trk, paths: S.paths, start: S.trk.img ? null : S.start, tab: S.tab, vars: S.vars }; }
let saveT = 0; const save = () => { clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(saved())); } catch (e) { } window.claude?.hot?.snapshot?.(saved); }, 300); };
const state = (s, c) => { $('state').textContent = s; };

/* ---------- tabs ---------- */
function tab(t) { S.tab = t; for (const b of $('tabs').children) b.setAttribute('aria-selected', b.dataset.t === t); for (const p of $('panes').children) if (p.tagName === 'SECTION') p.hidden = p.id !== t; if (t === 'graph') drawGraph(); if (t !== 'track') setMode(null); save(); }
$('manual').onclick = e => { const b = e.target.closest('[data-go]'); if (b) tab(b.dataset.go); };
$('tabs').onclick = e => { const b = e.target.closest('button'); if (b) tab(b.dataset.t); };

/* ---------- editor ---------- */
const src = $('src'), lh = () => parseFloat(getComputedStyle($('ed')).lineHeight);
let marks = new Map();
function editor() {
  const n = src.value.split('\n'), h = lh(); src.style.height = n.length * h + 16 + 'px'; src.style.width = Math.max(...n.map(l => l.replace(/\t/g, '  ').length)) + 4 + 'ch';
  $('cinfo').textContent = src.value.trim() ? n.length + ' lines loaded' : ''; $('gut').innerHTML = n.map((_, i) => '<b class="' + (marks.get(i + 1) || '') + '">' + (i + 1) + '</b>').join('');
}
let hlLine = 0;
function hilite(l) { if (l === hlLine) return; hlLine = l; const h = $('hl'); if (!l) { h.style.display = 'none'; return; } const k = lh(); h.style.cssText = 'display:block;height:' + k + 'px;top:' + (8 + (l - 1) * k) + 'px'; }
function gotoLine(l) { tab('code'); hilite(0); hilite(l); $('ed').scrollTo({ top: Math.max(0, (l - 4) * lh()), left: 0 }); $('ed').scrollIntoView({ block: 'nearest' }); }
const setSrc = (s, run) => { src.value = s; S.src = s; marks = new Map(); editor(); tuner(); save(); if (run) go(true); };
let edT = 0;
src.oninput = () => { S.src = src.value; marks = new Map(); hilite(0); editor(); save(); clearTimeout(edT); edT = setTimeout(() => { tuner(); go(true); }, 900); };
src.onpaste = () => setTimeout(() => src.blur(), 60);
src.onfocus = () => document.body.classList.add('typing'); src.onblur = () => { document.body.classList.remove('typing'); size(); };
src.onkeydown = e => { if (e.key === 'Tab') { e.preventDefault(); src.setRangeText('  ', src.selectionStart, src.selectionEnd, 'end'); src.oninput(); } };
$('paste').onclick = () => { S.prev = src.value; setSrc(''); $('cerr').hidden = false; $('cerr').innerHTML = '<b>Paste your full code here</b>The robot is built as soon as you paste. <button id="back">Bring back the old code</button>'; $('back').onclick = () => { $('cerr').hidden = true; setSrc(S.prev, true); }; src.focus(); };
$('ino').onchange = async e => { const f = e.target.files[0]; if (f) setSrc(await f.text(), true); e.target.value = ''; };
$('sample').innerHTML += window.SAMPLES.map(s => '<option value="' + s.id + '">' + esc(s.n) + '</option>').join('');
$('sample').onchange = e => { const s = window.SAMPLES.find(x => x.id === e.target.value); if (s) pickSample(s); else if (e.target.value === 'old') setSrc(S.old, true); e.target.value = ''; };
function pickSample(s) { S.touched = {}; S.prm = { ...L.DEFAULTS }; S.ov = {}; S.fit = null; S.sig = ''; $('lw').value = s.lw || 20; S.trk = { id: 'x' }; loadPreset(s.trk || 'curve'); setSrc(s.c, true); }
const TR = /\b((?:k_?[pid])|(?:base|max|min|turn|normal|motor|left|right)?_?(?:speed|spd|pwm)\w*|thr\w*|threshold\w*)(\s*=\s*|\s+)(\d+\.?\d*|\.\d+)(?=[\s;,)fF])/gi;
function tunables(text) {
  const m = [], seen = new Set(); for (const x of text.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, c => c.replace(/[^\n]/g, ' ')).matchAll(TR)) { const ln = text.lastIndexOf('\n', x.index) + 1, pre = text.slice(ln, x.index); if (seen.has(x[1]) || !(x[2].includes('=') ? /^\s*(const|static|volatile|unsigned|float|double|int|byte|long|uint\w*|,|[\w\s.=,]*,)\s*/.test(pre) : /#\s*define\s+$/.test(pre))) continue; seen.add(x[1]); m.push({ n: x[1], at: x.index + x[1].length + x[2].length, v: x[3] }); }
  // rows like cfg.modes[0] = {115, 190, ...} get the struct's field names; only the active mode's row is shown
  const clean = text.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, c => c.replace(/[^\n]/g, ' ')), rows = [];
  for (const x of clean.matchAll(/struct\s+\w+\s*\{([^{}]*)\}/g)) { const f = [...x[1].matchAll(/(\w+)\s*;/g)].map(z => z[1]); if (f.length < 3) continue; for (const y of clean.matchAll(/=\s*\{([\d\s,.]+)\}\s*;/g)) { const v = [...y[1].matchAll(/[\d.]+/g)]; if (v.length === f.length) rows.push(v.map((z, i) => ({ n: f[i], v: z[0], at: y.index + y[0].indexOf('{') + 1 + z.index }))); } }
  if (rows.length) { const am = /\b(\w*active\w*|\w*mode)\s*=\s*(\d+)\s*;/i.exec(clean); let ix = 0; if (am) { ix = Math.min(rows.length - 1, +am[2]); m.push({ n: am[1], v: am[2], at: am.index + am[0].lastIndexOf(am[2]), max: rows.length - 1, one: 1 }); } m.push(...rows[ix].map((x, k) => ({ ...x, all: rows.map(r => r[k]) }))); }
  for (let i = m.length; i--;) if (/freq/i.test(m[i].n)) m.splice(i, 1);
  return m;
}
const setVal = (s, x, v) => s.slice(0, x.at) + v + s.slice(x.at + x.v.length);
function tuner() {
  const m = tunables(S.src);
  $('tune').innerHTML = m.slice(0, 14).map((x, i) => '<div class="tn"><button data-i="' + i + '" data-d="-1" aria-label="' + esc(x.n) + ' down">−</button><span>' + esc(x.n) + ' <b>' + esc(x.v) + '</b></span><button data-i="' + i + '" data-d="1" aria-label="' + esc(x.n) + ' up">+</button></div>').join(''); $('tune').hidden = !m.length;
  $('tune').onclick = e => { const b = e.target.closest('button'); if (!b) return; const x = m[b.dataset.i], v = parseFloat(x.v), dec = (x.v.split('.')[1] || '').length; let st = v >= 1000 ? 50 : v >= 100 ? 10 : v >= 20 ? 5 : v >= 5 ? 1 : v >= 1 ? .5 : v > 0 ? 10 ** Math.floor(Math.log10(v)) : .1; if (x.one) st = 1; else if (/_?x10$/.test(x.n)) st = 2; let nv = Math.min(x.max ?? 1e9, Math.max(0, v + st * b.dataset.d)); const s = x.v.includes('.') || st >= 1 ? String(+nv.toFixed(Math.max(dec, 5))) : String(+nv.toFixed(3)); S.src = S.src.slice(0, x.at) + s + S.src.slice(x.at + x.v.length); src.value = S.src; editor(); const sc = $('tune').scrollLeft; tuner(); $('tune').scrollLeft = sc; save(); clearTimeout(edT); edT = setTimeout(() => go(true), 350); };
}

/* ---------- wiring ---------- */
const sigOf = B => JSON.stringify([B.w.sensors.map(s => [s.pin, s.ch, s.an]), B.w.L, B.w.R, B.board]);
function wired() { // auto result + what the person changed
  const B = S.B, f = S.fit && S.fit.v || { pol: 1, sw: false, li: false, ri: false }, o = S.ov, w = { ...B.w }, g = (k, d) => o[k] === undefined ? d : o[k];
  w.L = w.L && { ...w.L, ...(o.L || {}), inv: g('li', f.li) }; w.R = w.R && { ...w.R, ...(o.R || {}), inv: g('ri', f.ri) }; w.swap = g('sw', f.sw); if (o.rev) w.sensors = [...w.sensors].reverse();
  const n = w.sensors.length, prm = { ...S.prm, digBlack: g('pol', f.pol) ? 1 : 0 };
  if (!S.touched.gap) prm.gap = n > 10 ? 8 : n > 6 ? 10 : n <= 2 ? 35 : n === 3 ? 20 : 15; if (!S.touched.driver) prm.driver = B.driver;
  if (n >= 8) for (const [k, v] of [['rpm', 500], ['wheel', 43], ['base', 130], ['ahead', 110], ['arc', B.arc ? 20 : 0]]) if (!S.touched[k]) prm[k] = v; // fast multi-sensor robots
  if (o.seq && o.seq.length) prm.seq = o.seq;
  return { B: { ...B, w }, prm };
}

/* ---------- run ---------- */
let job = 0;
async function go(auto) {
  clearTimeout(edT); const me = ++job; S.cell = null; S.src = src.value; if (!S.src.trim()) return;
  $('run').disabled = true; state('Building the robot…');
  if (fixing) return; const done = m => { if (me === job) { $('run').disabled = false; if (m) state(m); } };
  const b = await ask({ cmd: 'build', src: S.src, board: S.board }); if (me !== job) return;
  if (b.err) { S.B = null; $('rb').innerHTML = ''; $('mp').innerHTML = ''; $('rn').textContent = 'The code has an error, so no robot was built. Fix the red line in the Code tab first.'; showErr(b.err); return done('Code error: line ' + b.err.line); }
  $('cerr').hidden = true; S.B = b.B; const s = sigOf(b.B);
  if (!b.B.w.L && !b.B.w.R || !b.B.w.sensors.length) { robotUI(); showErr({ msg: !b.B.w.sensors.length ? 'No line sensor pins found in the code' : 'No motor pins found in the code', line: 0, hint: 'Check which pins digitalRead/analogRead and digitalWrite/analogWrite use.' }); return done('Robot not built'); }
  if (s !== S.sig || !S.fit) { S.sig = s; S.ov = {}; state('Matching the wiring…'); const f = await ask({ cmd: 'fit', src: S.src, B: S.B, prm: { ...wired().prm } }); if (me !== job) return; S.fit = f.fit || null; }
  robotUI(); save(); await sim(null, me); done();
}
async function sim(cell, me = ++job) {
  state('Running on the track…'); const W = wired(); let prm = W.prm, st = S.start, seed = 1; if (cell) { const v = L.vary(prm, st, cell.k, cell.i); prm = v.p; st = v.s; seed = v.seed; }
  const r = await ask({ cmd: 'run', src: S.src, key: S.tk, B: W.B, prm, start: st, seed }); if (me !== job) return;
  $('run').disabled = false; if (r.err) { showErr(r.err); return state('Run problem'); }
  S.res = r.r; S.cell = cell; S.used = prm; S.t = Math.max(0, S.res.setup - .3); S.play = true; S.last = 0; if (!cell && S.res.cov > .3) { S.last2 = S.res.frames; if (S.cpsAuto && !S.cps.length && S.at === 0) S.cps = runCps(S.last2); } chipsRow(); $('seek').max = S.res.t; report(); graphUI(); btns();
}
const rerun = () => { if (!S.B) return; clearTimeout(edT); edT = setTimeout(() => { if (S.B) sim(null); }, 350); };
function showErr(e) { marks = new Map([[e.line, 'bad']]); editor(); const c = $('cerr'); c.hidden = false; c.innerHTML = '<b>' + (e.line ? 'Line ' + e.line + ': ' : '') + esc(e.msg) + '</b>' + esc(e.hint || '') + (/not found|not closed|end of file/.test(e.msg) ? ' Check the line count to make sure the whole code was pasted.' : ''); if (S.tab !== 'code' ) tab('code'); if (e.line && document.activeElement !== src) gotoLine(e.line); }
$('run').onclick = () => go();

/* ---------- report ---------- */
const WHY = { finish: r => 'Finished in ' + r.lap.toFixed(1) + ' s', lost: r => 'Lost the line at ' + tFail(r).toFixed(1) + ' s', time: () => 'Time ran out before the finish', nostart: () => 'The robot never moved', stopped: r => 'Stopped mid-track', weak: () => 'Wheels not turning', noprog: r => 'Got stuck at ' + tFail(r).toFixed(1) + ' s', overran: () => 'Did not stop on the finish box', stackoverflow: () => 'Out of memory', exit: () => 'The code exited' };
const tFail = r => { const e = (r.ev || []).filter(x => x.k === 'lost').pop(); const f = r.F.find(x => x.t !== undefined && !x.minor); return e ? e.t : f ? f.t : r.t; };
function report() {
  const r = S.res, v = WHY[r.why](r), bad = r.F.filter(f => f.sev !== 'info').length; state(v); $('verdict').textContent = v;
  const c = S.cell; $('vsub').textContent = (c ? L.FACT[c.k].n + ' ' + L.vary(S.used, S.start, c.k, c.i).label + '. ' : '') + (S.at > 0 ? 'Started from checkpoint ' + S.at + '. ' : '') + 'Covered ' + Math.round(r.cov * 100) + '% of the track. Each loop() takes about ' + (r.loop < 1 ? r.loop.toFixed(2) : r.loop.toFixed(1)) + ' ms.' + (S.fit && S.fit.ok === false && !Object.keys(S.ov).length ? ' The wiring could not be confirmed. Check it in the Robot tab.' : '');
  $('nb').hidden = !bad; $('nb').textContent = bad;
  $('flist').innerHTML = r.F.length ? r.F.map((f, i) => '<div class="f ' + f.sev + '"><h3>' + esc(f.title) + '</h3>' + (f.line ? '<button data-l="' + f.line + '">Show line ' + f.line + '</button>' : '') + (f.t !== undefined ? '<button data-s="' + f.t + '">Watch that moment</button>' : '') + (f.why ? '<p>' + esc(f.why) + '</p>' : '') + (f.fix ? '<pre>' + esc(f.fix) + '</pre>' : '') + '</div>').join('') : '<div class="f"><p>No problems found in this run. The 42-run test below shows which conditions make it fail.</p></div>';
  marks = new Map(); for (const f of r.F) if (f.line && !marks.has(f.line) && f.sev !== 'info') marks.set(f.line, f.sev); editor();
}
$('flist').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.l) { S.play = false; btns(); gotoLine(+b.dataset.l); } else { S.t = Math.max(0, +b.dataset.s - .6); S.play = true; S.rate = .25; S.until = +b.dataset.s + .8; btns(); } };

/* ---------- reliability grid ---------- */
const FK = Object.keys(L.FACT); let cells = {};
$('grid').innerHTML = FK.map(k => '<div class="g"><span>' + esc(L.FACT[k].n) + '</span>' + L.FACT[k].v.map((_, i) => '<button data-k="' + k + '" data-i="' + i + '" disabled>' + esc(L.vary(L.DEFAULTS, { x: 0, y: 0, th: 0 }, k, i).label) + '</button>').join('') + '</div>').join('');
$('sweep').onclick = async () => {
  if (!S.B) return; const b = $('sweep'); b.disabled = true; cells = {}; const W = wired(), key = S.tk, st = { ...S.start }, code = S.src; let n = 0; const btn = (k, i) => $('grid').querySelector('[data-k=' + k + '][data-i="' + i + '"]');
  for (const k of FK) L.FACT[k].v.forEach((_, i) => { const e = btn(k, i); e.className = ''; e.disabled = true; e.textContent = L.vary(W.prm, st, k, i).label; }); $('gsum').textContent = '';
  if (useW) { while (pool.length < N) { const w = mkW(); pool.push(w); post(w, { ...curTrackMsg }); } }
  const q = []; for (let i = 0; i < 6; i++) for (const k of FK) q.push([k, [2, 3, 1, 4, 0, 5][i]]); const tot = q.length;
  const one = async () => { while (q.length) { const [k, i] = q.shift(), v = L.vary(W.prm, st, k, i); const r = await ask({ cmd: 'run', src: code, key, B: W.B, prm: v.p, start: v.s, seed: v.seed, lite: 1, tmax: 60 }); if (key !== S.tk) return; const ok = !!(r.r && (r.r.ok || (r.r.why === 'time' && r.r.cov > .5))), e = btn(k, i); cells[k + i] = ok; e.className = ok ? 'y' : 'n'; e.disabled = false; e.setAttribute('aria-label', L.FACT[k].n + ' ' + v.label + (ok ? ' pass' : ' fail')); b.textContent = ++n + ' / ' + tot; } };
  await Promise.all(Array.from({ length: useW ? pool.length : 1 }, one)); b.disabled = false; b.textContent = 'Run the 42 tests again'; if (n < tot) return;
  const pass = Object.values(cells).filter(Boolean).length, badK = FK.map(k => [k, L.FACT[k].v.map((_, i) => i).filter(i => !cells[k + i])]).filter(x => x[1].length).sort((a, c) => c[1].length - a[1].length);
  $('gsum').textContent = pass + ' of ' + tot + ' runs passed. ' + (pass === tot ? 'Nothing made it fail. If the real robot still fails, check the sizes and sensor values in the Robot tab.' : pass === 0 ? 'It fails in every condition, so the problem is in the code or wiring, not the battery or light.' : 'Weakest: ' + badK.slice(0, 2).map(([k, a]) => L.FACT[k].n + ' (' + a.map(i => L.vary(W.prm, st, k, i).label).join(', ') + ')').join('; ') + '.');
};
$('grid').onclick = e => { const b = e.target.closest('button'); if (b && !b.disabled) { sim({ k: b.dataset.k, i: +b.dataset.i }); $('bugs').scrollTo({ top: 0, behavior: 'smooth' }); } };

/* ---------- auto fix: patch, simulate, keep only what helps ---------- */
const X = window.LFRFIX, CND = [null, ['bat', 0], ['bat', 1], ['mix', 0], ['mix', 1], ['mix', 3], ['light', 5], ['spd', 1]]; let fixing = false;
const wOf = B => { const keep = S.B; S.B = B; const w = wired(); S.B = keep; return w; };
async function score(code, conds = CND) { // passes over several conditions on the current track
  const b = await ask({ cmd: 'build', src: code, board: S.board }); if (b.err) return { err: b.err, y: -1, cov: 0, fail: [] };
  const W = wOf(b.B), rs = await Promise.all(conds.map(c => { const v = c ? L.vary(W.prm, S.start, c[0], c[1]) : { p: W.prm, s: S.start, seed: 1 }; return ask({ cmd: 'run', src: code, key: S.tk, B: W.B, prm: v.p, start: v.s, seed: v.seed, lite: 1 }); }));
  const o = { B: b.B, W, y: 0, cov: 0, fail: [], n: conds.length }; rs.forEach((r, i) => { if (r.r && r.r.ok) o.y++; else o.fail.push(conds[i]); o.cov += r.r ? r.r.cov : 0; }); return o;
}
async function faults(code, sc) { // findings from the normal run and from the first failing condition
  const out = [], seen = new Set(); for (const c of [null, ...sc.fail.filter(Boolean).slice(0, 1)]) { const v = c ? L.vary(sc.W.prm, S.start, c[0], c[1]) : { p: sc.W.prm, s: S.start, seed: 1 }; const r = await ask({ cmd: 'run', src: code, key: S.tk, B: sc.W.B, prm: v.p, start: v.s, seed: v.seed }); for (const f of (r.r ? r.r.F : [])) { const k = f.id + f.line; if (!seen.has(k)) { seen.add(k); out.push(f); } } } return out;
}
const better = (n, o) => n.y > o.y || (n.y === o.y && n.cov > o.cov + .02), noworse = (n, o) => n.y >= o.y && (n.y > o.y || n.cov > o.cov - .25);
async function autofix() {
  if (fixing || !src.value.trim()) return; fixing = true; ++job; clearTimeout(edT); const orig = src.value; let code = orig, log = [], hard = []; const say = t => { $('fst').textContent = t; state(t); };
  $('fbox').hidden = false; $('fres').innerHTML = ''; for (const b of document.querySelectorAll('.fixb')) b.disabled = true; $('run').disabled = true; tab('bugs'); $('bugs').scrollTop = 0;
  try {
    if (useW) while (pool.length < N) { const w = mkW(); pool.push(w); post(w, { ...curTrackMsg }); }
    say('Reading the code…'); let e = null; for (let i = 0; i < 25; i++) { const b = await ask({ cmd: 'build', src: code, board: S.board }); e = b.err || null; if (!e) break; const t = X.compile(code, e); if (!t || t === code) break; log.push('Line ' + e.line + ': ' + e.msg); code = t; }
    if (e) { say('Line ' + e.line + ' could not be fixed automatically'); hard.push('Line ' + e.line + ': ' + e.msg + '. ' + (e.hint || '')); return finish(); }
    say('Testing the current code…'); const base0 = log.length ? null : await score(code); let sc = base0 || await score(code); const before = base0;
    if (!sc.W.B.w.L && !sc.W.B.w.R || !sc.W.B.w.sensors.length) { hard.push('No sensor or motor pins found.'); return finish(); }
    const tried = new Set(); let F = await faults(code, sc);
    for (let round = 0; round < 6; round++) { let hit = 0;
      for (const f of F) { const k = f.id + '|' + f.title.replace(/[\d(].*/, '') + '|' + f.line; if (!X.P[f.id] || tried.has(k)) continue; tried.add(k); const t = X.P[f.id](code, f); if (!t || t === code) continue; say(X.NAME[f.id] + '…'); const n = await score(t); if (n.err || !noworse(n, sc)) continue; const shift = t.split('\n').length !== code.split('\n').length; code = t; sc = n; hit++; log.push(X.NAME[f.id] + (f.line ? ' (line ' + f.line + ')' : '')); if (shift) break; }
      if (!hit) break; F = await faults(code, sc); }
    // values
    let vals = 0, edits = 0; const TIME = /stop|finish|time?out|delay|ms$/i; const mainT = (c, x, v) => { if (!TIME.test(x.n)) return setVal(c, x, v); return [...x.all || [x]].sort((p, q) => q.at - p.at).reduce((s, y) => +y.v < v ? setVal(s, y, v) : s, c); };
    // sharp corner edits for the 14-sensor sketch, checked on the current track and on a corner track
    const c0 = X.corner(code, 0); if (c0 && c0 !== code) {
      say('Adding the sharp-corner fix…'); const n = await score(c0); let pick = !n.err && noworse(n, sc) ? [c0, n] : null;
      if ((pick ? n : sc).y < sc.n) { const c1 = X.corner(code, 1), q = c1 && await score(c1); if (q && !q.err && q.y > (pick ? n : sc).y) pick = [c1, q, 1]; }
      if (pick) { code = pick[0]; sc = pick[1]; edits++; log.push('Remembers which side a sharp corner is on, so it does not turn the wrong way'); if (pick[2]) log.push('Follows only the current line when two lines are visible'); } }
    const stopBug = F.some(f => f.id === 'falsestop') || sc.fail.length && F.some(f => /stop/.test(f.id));
    if (stopBug || sc.y < sc.n) for (let pass = 0; pass < 2 && (sc.y < sc.n || (stopBug && !vals)); pass++) {
      const T = tunables(code).filter(x => !x.one && +x.v > 0), rk = x => /finish|stop/i.test(x.n) ? (stopBug ? 0 : 6) : /base|^speed|spd/i.test(x.n) ? 1 : /k_?d/i.test(x.n) ? 2 : /k_?p/i.test(x.n) ? 3 : /turn/i.test(x.n) ? 4 : 5; T.sort((p, q) => rk(p) - rk(q)); let any = 0;
      const end = Date.now() + 40000; for (const x0 of T.slice(0, 5)) { if (Date.now() > end || sc.y >= sc.n && !(stopBug && !vals)) break; const stp = /finish|stop/i.test(x0.n), mult = stp ? [3.75, 5, 2.5] : /base|speed|spd/i.test(x0.n) ? [.85, .7, 1.2] : [1.5, .65, 2.2]; let bestV = null;
        for (const q of mult) { const x = tunables(code).find(z => z.n === x0.n); if (!x) break; const raw = +x0.v * q, v = String(x0.v).includes('.') || raw < 3 ? +raw.toFixed(3) : stp ? Math.round(raw / 10) * 10 : Math.round(raw), t = mainT(code, x, v); if (t === code) continue; say('Testing ' + x0.n + ' = ' + v + '…'); const n = await score(t); if (!n.err && better(n, bestV ? bestV.n : sc)) bestV = { t, n, v }; if (n.y === n.n) break; }
        if (bestV) { code = bestV.t; sc = bestV.n; vals++; any++; log.push(x0.n + ': ' + x0.v + ' to ' + bestV.v); } }
      if (!any) break; }
    if (vals || edits) { const m = X.magic(code); if (m && !(await ask({ cmd: 'build', src: m, board: S.board })).err) { code = m; log.push('Stops old values in flash from coming back (CONFIG_MAGIC changed)'); S.recal = true; } }
    F = await faults(code, sc); for (const f of F) if (f.sev === 'bad') hard.push((f.line ? 'Line ' + f.line + ': ' : '') + f.title);
    S.fixInfo = { before, sc }; return finish(sc, before);
  } catch (x) { say('Auto fix stopped partway. Please try again.'); console.error(x); }
  finally { fixing = false; for (const b of document.querySelectorAll('.fixb')) b.disabled = false; $('run').disabled = false; }
  function finish(sc, before) {
    if (src.value !== orig) { fixing = false; $('fbox').hidden = true; return go(true); } // the person changed the code meanwhile
    const ch = code !== orig, H = ch ? X.diff(orig, code) : []; if (ch) { S.undo = orig; src.value = S.src = code; marks = new Map(); editor(); tuner(); save(); }
    const ba = before && sc ? 'Before: ' + before.y + ' of ' + before.n + ' runs passed. Now: ' + sc.y + ' of ' + sc.n + '.' : sc ? 'Now ' + sc.y + ' of ' + sc.n + ' runs pass.' : '';
    $('fst').textContent = ch ? 'Code fixed' : hard.length ? 'Could not fix this automatically' : 'Nothing to change'; const esl = l => esc(l) || ' ';
    $('fres').innerHTML = '<p>' + ba + '</p>' + (log.length ? '<ul>' + log.map(l => '<li>' + esc(l) + '</li>').join('') + '</ul>' : '') + (ch && S.recal ? '<p><b>After uploading, run Calibrate Sensors once from the robot menu.</b> The old saved calibration and settings are cleared.</p>' : '') + (hard.length ? '<p>Still open:</p><ul>' + [...new Set(hard)].map(l => '<li>' + esc(l) + '</li>').join('') + '</ul>' : '') + (ch ? '<div class="row" style="margin-top:10px"><button id="fcopy">Copy the fixed code</button><button id="fsave" hidden>Download file</button><button id="fundo">Undo</button></div><details><summary>See what changed (' + H.length + (H.length === 1 ? ' place)' : ' places)') + '</summary>' + H.map(h => '<p class="hl">Line ' + h.at + '</p><pre class="df">' + h.del.map(l => '<del>' + esl(l) + '</del>').join('') + h.add.map(l => '<ins>' + esl(l) + '</ins>').join('') + '</pre>').join('') + '</details>' : '');
    S.recal = false; if (ch) { $('fcopy').onclick = async () => { try { await navigator.clipboard.writeText(code); $('fcopy').textContent = 'Copied'; } catch (x) { tab('code'); src.focus(); src.select(); } }; $('fundo').onclick = () => { $('fbox').hidden = true; setSrc(S.undo, true); }; if (DL) { $('fsave').hidden = false; $('fsave').onclick = () => DL.save({ filename: 'lfr_fixed.ino.txt', data: code }).catch(() => { $('fsave').textContent = 'Download failed, use copy'; }); } }
    fixing = false; if (ch || sc) go(true); else state($('fst').textContent);
  }
}
let DL = null; if (!window.claude) DL = { save: async ({ data }) => { const u = URL.createObjectURL(new Blob([data], { type: 'text/plain' })), l = document.createElement('a'); l.href = u; l.download = 'lfr_fixed.ino'; l.click(); setTimeout(() => URL.revokeObjectURL(u), 2000); } }; // plain website: normal download
window.claude?.use?.('downloads').then(d => { DL = d; }).catch(() => { });
for (const b of document.querySelectorAll('.fixb')) b.onclick = autofix;

/* ---------- robot tab ---------- */
const SL = [['vbat', 'Battery (V)', 5, 12.6, .1], ['rpm', 'Motor RPM (at rated voltage)', 60, 1500, 10], ['vrate', 'Motor rated voltage', 3, 12, 1], ['wheel', 'Wheel diameter (mm)', 20, 100, 1], ['base', 'Distance between wheels (mm)', 60, 240, 5], ['ahead', 'Sensors ahead of the wheels (mm)', 20, 200, 5], ['gap', 'Gap between sensors (mm)', 5, 60, 1], ['white', 'Analog value on white', 0, 600, 10], ['black', 'Analog value on black', 300, 1023, 10], ['arc', 'Arc: how far back the end sensors sit (mm)', 0, 60, 1], ['noise', 'Sensor noise', 0, 60, 2]];
$('sl').innerHTML = SL.map(([k, n, a, b, s]) => '<label>' + n + '<b id="v-' + k + '"></b><input type="range" id="p-' + k + '" min="' + a + '" max="' + b + '" step="' + s + '"></label>').join('');
$('sl').oninput = e => { const k = e.target.id.slice(2); S.prm[k] = +e.target.value; S.touched[k] = 1; $('v-' + k).textContent = e.target.value; robotSVG(); save(); rerun(); };
function robotUI() {
  if (!S.B) return; const { B, prm } = wired(), w = B.w, f = S.fit; for (const [k] of SL) { $('p-' + k).value = prm[k]; $('v-' + k).textContent = prm[k]; }
  $('driver').value = prm.driver; $('board').value = S.board; $('w-pol').checked = !!prm.digBlack; $('w-rev').checked = !!S.ov.rev; $('w-sw').checked = !!w.swap; $('w-li').checked = !!(w.L && w.L.inv); $('w-ri').checked = !!(w.R && w.R.inv);
  const bn = { uno: 'Arduino Uno', nano: 'Arduino Nano', mega: 'Arduino Mega', esp32: 'ESP32', bluepill: 'STM32 BluePill' }[B.board], n = [bn + ', ' + w.sensors.length + (B.analog ? ' analog' : ' digital') + ' sensors' + (w.buttons.length ? ', ' + w.buttons.length + (w.buttons.length === 1 ? ' button' : ' buttons') : '') + '.', ...B.notes];
  if (f && f.ok && f.v && (f.v.sw || f.v.li || f.v.ri)) n.push('This code only runs with changed motor wiring (' + [f.v.sw && 'left and right swapped', f.v.li && 'left reversed', f.v.ri && 'right reversed'].filter(Boolean).join(', ') + '). Check that the real robot is wired the same way; if not, this is the fault.');
  if (f && f.v && !f.v.pol) n.push('This code only works if the sensors give LOW (or a small value) on black. If yours give HIGH on black, the condition or the left/right signs in the code are reversed.');
  if (f && !f.ok) n.push('No wiring let this code finish an easy track, so the default wiring is kept.');
  $('bsec').hidden = !w.buttons.length; $('blist').innerHTML = w.buttons.map(b => '<button data-p="' + b.pin + '">' + esc(b.name) + '</button>').join('') + '<button data-p="x">Auto</button>'; const nm = p => (w.buttons.find(b => b.pin === p) || {}).name || p; $('bseq').textContent = S.ov.seq && S.ov.seq.length ? S.ov.seq.map(nm).join(' → ') : 'Now: auto (START/ENTER)'; $('rn').textContent = n.join(' ');
  robotSVG(); const P = B.pins, opt = (v, none) => (none ? '<option value="">–</option>' : '') + P.map(p => '<option value="' + p.p + '"' + (p.p === v ? ' selected' : '') + '>' + esc(p.l) + '</option>').join('');
  $('mp').innerHTML = [w.L, w.R].some(m => m && m.type === 'obj') ? '' : '<span></span><span>PWM</span><span>IN1</span><span>IN2</span>' + ['L', 'R'].map(s => { const m = w[s] || {}; return '<b>' + (s === 'L' ? 'Left' : 'Right') + '</b>' + ['en', 'a', 'b'].map(k => '<select id="m-' + s + k + '" aria-label="' + s + ' ' + k + '">' + opt(m[k], true) + '</select>').join(''); }).join('');
}
$('mp').onchange = () => { for (const s of ['L', 'R']) { const g = k => { const v = $('m-' + s + k).value; return v === '' ? undefined : +v; }, en = g('en'), a = g('a'), b = g('b'); const was = wired().B.w[s] || {}; S.ov[s] = { en, a, b, type: was.type === 'pwmdir' && b === undefined ? 'pwmdir' : a === undefined ? 'one' : en === undefined ? 'in2' : 'en2' }; } robotUI(); save(); rerun(); };
for (const [i, k] of [['w-pol', 'pol'], ['w-rev', 'rev'], ['w-sw', 'sw'], ['w-li', 'li'], ['w-ri', 'ri']]) $(i).onchange = e => { S.ov[k] = e.target.checked; robotUI(); save(); rerun(); };
$('blist').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.ov.seq = b.dataset.p === 'x' ? undefined : [...(S.ov.seq || []), +b.dataset.p]; robotUI(); save(); rerun(); };
$('refit').onclick = () => { S.fit = null; S.ov = {}; go(); }; $('board').onchange = e => { S.board = e.target.value; go(); }; $('driver').onchange = e => { S.prm.driver = e.target.value; S.touched.driver = 1; save(); rerun(); };
function robotSVG() {
  if (!S.B) return; const { B, prm } = wired(), w = B.w, k = 1.35, cx = 280, ay = 270, by = ay - prm.ahead * k, bw = prm.base * k, n = w.sensors.length, lab = p => L.pinLabel(p, B.board); let s = '';
  const mt = m => !m ? 'none' : m.type === 'obj' ? 'M' + (m.name || '').replace(/\D/g, '') + ' ' + (m.name || '') : [m.en, m.a, m.b].filter(p => p !== undefined).map(lab).join(' ');
  const [mL, mR] = w.swap ? [w.R, w.L] : [w.L, w.R], y0 = Math.min(by, 90), wd = prm.wheel * k;
  s += '<rect x="' + (cx - bw / 2 + 16) + '" y="' + (by + 24) + '" width="' + (bw - 32) + '" height="' + (ay - by + 40) + '" rx="16" fill="#0b5c61"/><rect x="' + (cx - 42) + '" y="' + (ay - 34) + '" width="84" height="72" rx="6" fill="#ff5a1f"/><text x="' + cx + '" y="' + (ay + 7) + '" text-anchor="middle" fill="#1a0a03" font-size="17" font-weight="600">' + esc(prm.driver) + '</text>';
  for (const [x, m, a] of [[cx - bw / 2, mL, 'end'], [cx + bw / 2, mR, 'start']]) s += '<rect x="' + (x - 11) + '" y="' + (ay - wd / 2) + '" width="22" height="' + wd + '" rx="6" fill="#101818"/><path d="M' + x + ' ' + (ay - wd / 2 + 8) + 'V' + (ay + wd / 2 - 8) + '" stroke="#7d8f8e" stroke-width="3" stroke-dasharray="3 6"/><text x="' + (x + (a === 'end' ? 11 : -11)) + '" y="' + (ay + wd / 2 + 24) + '" text-anchor="' + a + '" fill="currentColor" font-size="17" font-weight="600">' + esc(mt(m)) + (m && m.inv ? ' (reversed)' : '') + '</text>';
  const g = prm.gap * k, half = (n - 1) / 2 * g; const ay2 = i => by + (prm.arc || 0) * k * (((i - (n - 1) / 2) / ((n - 1) / 2 || 1)) ** 2); s += '<polyline points="' + w.sensors.map((_, i) => (cx - half + i * g) + ',' + ay2(i)).join(' ') + '" fill="none" stroke="#101818" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"/>';
  const sp = Math.min(520, Math.max(2 * half, (n - 1) * (n > 9 ? 31 : 52))) / Math.max(1, n - 1);
  w.sensors.forEach((q, i) => { const x = cx - half + i * g, tx = cx + (i - (n - 1) / 2) * sp; s += '<circle cx="' + x + '" cy="' + ay2(i) + '" r="' + Math.min(8, g * .4) + '" fill="#ff5a1f"/><path d="M' + x + ' ' + (ay2(i) - 13) + 'L' + tx + ' ' + (by - 34) + '" stroke="currentColor" opacity=".5"/><text x="' + tx + '" y="' + (by - 40) + '" text-anchor="middle" fill="currentColor" font-size="' + (n > 9 ? 14 : 17) + '" font-weight="600">' + (q.ch !== undefined ? q.ch : esc(lab(q.pin))) + '</text>'; });
  const v0 = by - 64, v1 = ay + wd / 2 + 40; const e = $('rb'); e.setAttribute('viewBox', '0 ' + v0 + ' 560 ' + (v1 - v0)); e.innerHTML = s;
}

/* ---------- picking the robot up, checkpoints ---------- */
function mainPath() { // longest drawn stroke as [x, y, distance]
  const T = S.T; if (!T || !S.home) return null; if (T.mpFor === S.home) return T.mp; T.mpFor = S.home; T.mp = null; const src = T.id && T.id !== 'gap' ? T.paths : [T.trace(S.home)]; let best = null, bl = 0; for (const p of src) { let l = 0; const q = p.map((v, i) => { if (i) l += Math.hypot(v[0] - p[i - 1][0], v[1] - p[i - 1][1]); return [v[0], v[1], l]; }); if (l > bl) { bl = l; best = q; } } return T.mp = best && bl > 200 ? best : null;
}
function onPath(P, x, y) { let b = null; for (let i = 1; i < P.length; i++) { const [x0, y0, l0] = P[i - 1], [x1, y1, l1] = P[i], dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy; if (!L2) continue; const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / L2)), d = Math.hypot(x - x0 - t * dx, y - y0 - t * dy); if (!b || d < b.d) b = { d, s: l0 + (l1 - l0) * t, th: Math.atan2(dy, dx) }; } return b; }
function atDist(P, s) { for (let i = 1; i < P.length; i++) if (P[i][2] >= s && P[i][2] > P[i - 1][2]) { const [x0, y0, l0] = P[i - 1], [x1, y1, l1] = P[i], t = (s - l0) / (l1 - l0); return { x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t, th: Math.atan2(y1 - y0, x1 - x0) }; } return null; }
const routeSign = P => Math.cos(onPath(P, S.home.x, S.home.y).th - S.home.th) < 0 ? -1 : 1;
function pathCps() { // five checkpoints ahead of the start, in driving order
  const P = mainPath(); if (!P || !S.home) return []; const tot = P[P.length - 1][2], s0 = onPath(P, S.home.x, S.home.y).s, sg = routeSign(P), loop = Math.hypot(P[0][0] - P[P.length - 1][0], P[0][1] - P[P.length - 1][1]) < 40, len = loop ? tot : sg > 0 ? tot - s0 : s0, out = [];
  for (let k = 1; k <= 5; k++) { let s = s0 + sg * len * k / 6; if (loop) s = ((s % tot) + tot) % tot; const p = atDist(P, s); if (p) out.push({ x: p.x, y: p.y, th: sg < 0 ? p.th + Math.PI : p.th }); } return out;
}
function runCps(F) { // photo tracks have no drawn path: space the checkpoints along the first good run
  let l = 0; const d = F.map((f, i) => i ? l += Math.hypot(f.x - F[i - 1].x, f.y - F[i - 1].y) : 0), out = []; if (l < 600) return out; for (let k = 1; k <= 5; k++) { const f = F[d.findIndex(v => v >= l * k / 6)]; if (f) { const p = S.T.snap(f.x, f.y, f.th); out.push(p); } } return out;
}
function heading(x, y, th) { // which way the track runs here
  const P = mainPath(), o = P && onPath(P, x, y); if (o && o.d < 245) return routeSign(P) < 0 ? o.th + Math.PI : o.th; let b = null, bd = 150 * 150; for (const f of S.last2 || []) { const d = (f.x - x) ** 2 + (f.y - y) ** 2; if (d < bd) { bd = d; b = f; } } return b ? b.th : th;
}
const spotAt = (x, y, th) => { const h = heading(x, y, th), p = S.T.snap(x, y, h); return Math.hypot(p.x - x, p.y - y) < 245 ? { x: p.x, y: p.y, th: p.th } : { x, y, th }; };
const poseNow = () => { const i = frameAt(S.t), F = S.res && S.res.frames; return i !== null && F ? { x: F[i].x, y: F[i].y, th: F[i].th } : { ...S.start }; };
function place(p, at, msg) { if (S.res) S.last2 = S.res.cov > .3 ? S.res.frames : S.last2; ++job; $('run').disabled = false; S.start = { x: p.x, y: p.y, th: p.th }; S.at = at; S.res = null; S.cell = null; S.play = false; S.t = 0; $('seek').value = 0; lk = ''; btns(); chipsRow(); state(msg || 'Robot placed. Press Run'); save(); }
function chipsRow() { $('cps').innerHTML = '<button data-c="0" aria-pressed="' + (S.at === 0) + '">Start</button>' + S.cps.map((_, i) => '<button data-c="' + (i + 1) + '" aria-pressed="' + (S.at === i + 1) + '" aria-label="Checkpoint ' + (i + 1) + '">' + (i + 1) + '</button>').join('') + '<button data-c="add">+ Add</button><button data-c="flip">Turn around</button>'; }
$('cps').onclick = e => { const b = e.target.closest('button'); if (!b) return; const c = b.dataset.c; setMode(null);
  if (c === 'add') { const p = poseNow(), q = spotAt(p.x, p.y, p.th); if (S.cps.length >= 12) return state('12 checkpoints is the limit'); S.cps = [...S.cps, q]; S.cpsAuto = false; place(q, S.cps.length, 'Checkpoint ' + S.cps.length + ' added. Press Run'); $('cps').scrollLeft = 1e4; }
  else if (c === 'flip') { place({ ...S.start, th: S.start.th + Math.PI }, S.at, 'Turned around. Press Run'); if (S.at > 0) { S.cps[S.at - 1] = { ...S.start }; S.cpsAuto = false; } else if (S.at === 0) S.home = { ...S.start }; save(); }
  else goCp(+c); };
const goCp = i => place(i ? S.cps[i - 1] : S.home, i, i ? 'Checkpoint ' + i + '. Press Run' : 'At start. Press Run');
$('cpdel').onclick = () => { S.cps = []; S.cpsAuto = false; place(S.home, 0, 'Checkpoints removed'); };
$('cpauto').onclick = () => { S.cpsAuto = true; S.cps = pathCps(); if (!S.cps.length && S.last2) S.cps = runCps(S.last2); place(S.home, 0, S.cps.length ? 'Checkpoints placed' : 'Run once first, then try again'); };

/* ---------- tracks ---------- */
let mat = null;
function useTrack(T, start) { S.T = T; S.tk++; S.home = T.start; S.start = start || T.start; S.at = 0; S.last2 = null; S.cpsAuto = true; S.cps = pathCps(); S.res = null; paintMat(); chipsRow(); sendTrack(); $('invb').setAttribute('aria-pressed', !!T.invert); $('lw').value = Math.round(T.line); cells = {}; $('grid').querySelectorAll('button').forEach(b => { b.className = ''; b.disabled = true; }); $('gsum').textContent = ''; save(); }
function paintMat() { const T = S.T, c = mat = document.createElement('canvas'); c.width = T.W; c.height = T.H; const g = c.getContext('2d'), im = g.createImageData(T.W, T.H), d = im.data; for (let i = 0; i < T.px.length; i++) { const k = T.invert ? T.px[i] / 255 : 1 - T.px[i] / 255; d[i * 4] = 20 + 232 * k; d[i * 4 + 1] = 22 + 230 * k; d[i * 4 + 2] = 22 + 226 * k; d[i * 4 + 3] = 255; } g.putImageData(im, 0, 0); }
const chips = () => { for (const b of $('pre').children) b.setAttribute('aria-pressed', S.trk.id === b.dataset.p); };
$('pre').innerHTML = Object.entries(L.PRESETS).map(([k, p]) => '<button data-p="' + k + '"><svg viewBox="0 0 ' + p.w + ' ' + p.h + '" aria-hidden="true">' + (p.b || []).map(b => '<rect x="' + b.x + '" y="' + b.y + '" width="' + b.w + '" height="' + b.h + '" fill="#101818"/>').join('') + p.p().map(q => '<polyline points="' + q.map(a => a.map(Math.round).join()).join(' ') + '" fill="none" stroke="#101818" stroke-width="48" stroke-linejoin="round" stroke-linecap="round"/>').join('') + '</svg>' + esc(p.n) + '</button>').join('');
function loadPreset(id, start) { S.boxes = []; S.trk = { id, line: +$('lw').value || 20, inv: S.trk.inv && S.trk.id ? true : false }; S.paths = null; const T = L.preset(id, S.trk.line); T.invert = !!S.trk.inv; useTrack(T, start); chips(); }
$('pre').onclick = e => { const b = e.target.closest('button'); if (b) { setMode(null); S.trk.inv = false; loadPreset(b.dataset.p); if (S.B) sim(null); } };
$('img').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return; $('tn').textContent = 'Looking for the line in the photo…';
  try {
    const im = await createImageBitmap(f), k = Math.min(1, 1100 / Math.max(im.width, im.height)), W = Math.round(im.width * k), H = Math.round(im.height * k), c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.drawImage(im, 0, 0, W, H); const d = g.getImageData(0, 0, W, H).data, a = new Uint8Array(W * H); for (let i = 0; i < a.length; i++) a[i] = d[i * 4] * .3 + d[i * 4 + 1] * .59 + d[i * 4 + 2] * .11;
    S.gray = { a, W, H }; await fromImg();
  } catch (x) { $('tn').textContent = 'This photo could not be opened. Use a JPG or PNG.'; }
};
async function fromImg(inv) { const G = S.gray, r = await ask({ cmd: 'image', g: G.a, W: G.W, H: G.H, line: +$('lw').value || 20, inv }); if (!r.t) { $('tn').textContent = 'No line found in the photo. Use one with a clear contrast between line and mat.'; return; } S.trk = { img: 1 }; S.paths = null; const T = new L.Track(r.t.W, r.t.H, r.t.res, r.t.px, { line: r.t.line, invert: r.t.invert, start: r.t.start, mask: r.t.mask, end: r.t.end }); useTrack(T); chips(); $('tn').textContent = 'Line found. With a ' + T.line + ' mm line the track is ' + (T.W * T.res / 1000).toFixed(1) + ' × ' + (T.H * T.res / 1000).toFixed(1) + ' m. If that looks wrong, correct the line width, then set the start.'; if (S.B) sim(null); }
function fromPaths(keep) { const T = L.rasterPath(S.paths, 2400, 1500, +$('lw').value || 20, 2.5, S.boxes); T.invert = !!S.trk.inv; T.start = S.paths.length ? (() => { const p = S.paths[0], q = p[Math.min(p.length - 1, 6)]; return T.snap(p[0][0] + (q[0] - p[0][0]) * .6, p[0][1] + (q[1] - p[0][1]) * .6, Math.atan2(q[1] - p[0][1], q[0] - p[0][0])); })() : { x: 300, y: 300, th: 0 }; useTrack(T, keep && S.start); }
let mode = null, stroke = null;
function setMode(m) { mode = m; $('dfree').setAttribute('aria-pressed', m === 'free'); $('dline').setAttribute('aria-pressed', m === 'line'); $('dend').setAttribute('aria-pressed', m === 'end'); $('dinv').setAttribute('aria-pressed', m === 'inv'); $('setst').setAttribute('aria-pressed', m === 'start'); if (m) { S.zoom = false; btns(); } if (m && m !== 'start') { if (!S.paths) { S.paths = []; S.boxes = []; S.trk = { draw: 1 }; fromPaths(); chips(); } S.res = null; state(m === 'end' ? 'Tap the end of the line' : m === 'inv' ? 'Drag from corner to corner' : m === 'free' ? 'Draw the line with your finger' : 'Drag from one end to the other'); } else if (m === 'start') state('Press where it starts, drag the way it goes'); else if (S.res) state(WHY[S.res.why](S.res)); }
$('dfree').onclick = () => setMode(mode === 'free' ? null : 'free'); $('dline').onclick = () => setMode(mode === 'line' ? null : 'line'); $('dend').onclick = () => setMode(mode === 'end' ? null : 'end'); $('dinv').onclick = () => setMode(mode === 'inv' ? null : 'inv'); $('setst').onclick = () => setMode(mode === 'start' ? null : 'start');
$('undo').onclick = () => { if (!S.paths) return; const h = S.hist && S.hist.pop(); if (h === 'box' && S.boxes.length) S.boxes.pop(); else if (S.paths.length) S.paths.pop(); else S.boxes.pop(); fromPaths(true); }; $('clr').onclick = () => { S.paths = []; S.boxes = []; S.hist = []; S.trk = { draw: 1 }; fromPaths(); setMode('free'); chips(); };
$('flip').onclick = () => { S.home = S.start = { ...S.start, th: S.start.th + Math.PI }; S.at = 0; if (S.cpsAuto) S.cps = pathCps(); chipsRow(); S.res = null; save(); if (S.B) sim(null); };
$('lw').onchange = () => { const v = Math.min(60, Math.max(8, +$('lw').value || 20)); $('lw').value = v; if (S.trk.id) loadPreset(S.trk.id); else if (S.paths) fromPaths(true); else if (S.gray) return fromImg(); if (S.B) sim(null); };
$('invb').onclick = () => { if (S.trk.img && S.gray) return fromImg(!S.T.invert); S.trk.inv = !S.trk.inv; S.T.invert = !!S.trk.inv; useTrack(S.T, S.start); if (S.B) sim(null); };

/* ---------- arena ---------- */
const cv = $('cv'), ctx = cv.getContext('2d'); let CW = 0, CH = 0, view = { k: 1, x: 0, y: 0 };
function size() { const r = cv.getBoundingClientRect(), d = Math.min(2.5, devicePixelRatio || 1); if (!r.width || !r.height) return; CW = r.width; CH = r.height; cv.width = CW * d; cv.height = CH * d; ctx.setTransform(d, 0, 0, d, 0, 0); }
const cvSize = new ResizeObserver(size); cvSize.observe(cv);
const toMM = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left - view.x) / view.k, (e.clientY - r.top - view.y) / view.k]; };
cv.onpointerdown = e => {
  if (!mode) { if (!S.T || fixing) return; const p = toMM(e), r = poseNow(), R = Math.max(30 / view.k, S.prm.base * .6); const cp = [S.home, ...S.cps].findIndex(c => c && (Math.hypot(c.x - p[0], c.y - p[1]) < 18 / view.k || (c !== S.home && Math.hypot(c.x + Math.sin(c.th) * 24 / view.k - p[0], c.y - Math.cos(c.th) * 24 / view.k - p[1]) < 20 / view.k))); if (Math.hypot(r.x - p[0], r.y - p[1]) < R) { cv.setPointerCapture(e.pointerId); S.play = false; btns(); S.drag = { ...r, dx: r.x - p[0], dy: r.y - p[1], ox: e.clientX, oy: e.clientY, cp }; } else if (cp >= 0) goCp(cp); return; } cv.setPointerCapture(e.pointerId); stroke = [toMM(e)]; };
cv.onpointermove = e => {
  if (S.drag) { const D = S.drag; if (!D.on && Math.hypot(e.clientX - D.ox, e.clientY - D.oy) < 7) return; if (!D.on) { D.on = true; state('Drop it anywhere on the line'); } const p = toMM(e); D.x = Math.max(0, Math.min(S.T.W * S.T.res, p[0] + D.dx)); D.y = Math.max(0, Math.min(S.T.H * S.T.res, p[1] + D.dy)); D.to = spotAt(D.x, D.y, D.th); return; }
  if (!stroke) return; const p = toMM(e), q = stroke[stroke.length - 1]; if (mode === 'free') { if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 18) stroke.push([q[0] + (p[0] - q[0]) * .75, q[1] + (p[1] - q[1]) * .75]); } else stroke[1] = p; };
cv.onpointerup = cv.onpointercancel = () => {
  if (S.drag) { const D = S.drag; S.drag = null; if (D.on) { const near = S.T.far((D.to || D).x, (D.to || D).y) < 40; place(D.to || D, -1, near ? 'Robot placed. Press Run' : 'Robot is off the line'); } else if (D.cp >= 0) goCp(D.cp); return; }
  const s = stroke; stroke = null; if (!s) return;
  if (mode === 'start') { const th = s[1] ? Math.atan2(s[1][1] - s[0][1], s[1][0] - s[0][0]) : undefined, p = S.T.snap(s[0][0], s[0][1], th); S.start = { x: p.x, y: p.y, th: p.th }; S.home = S.start; S.at = 0; if (S.cpsAuto) S.cps = pathCps(); chipsRow(); setMode(null); save(); if (S.B) sim(null); return; }
  if (mode === 'end') { S.boxes = S.boxes.filter(b => b.t !== 'end'); S.boxes.push({ t: 'end', x: s[0][0] - 100, y: s[0][1] - 100, w: 200, h: 200 }); (S.hist = S.hist || []).push('box'); fromPaths(true); setMode(null); state('Finish box placed. Press Run'); return; }
  if (s.length < 2) return;
  if (mode === 'inv') { const x = Math.min(s[0][0], s[1][0]), y = Math.min(s[0][1], s[1][1]), w = Math.abs(s[1][0] - s[0][0]), h = Math.abs(s[1][1] - s[0][1]); if (w > 40 && h > 40) { S.boxes.push({ t: 'inv', x, y, w, h }); (S.hist = S.hist || []).push('box'); fromPaths(true); setMode(null); state('Inverse area placed. Press Run'); } return; }
  if (mode === 'line') { const ends = S.paths.flatMap(p => [p[0], p[p.length - 1]]); for (const i of [0, 1]) for (const q of ends) if (Math.hypot(q[0] - s[i][0], q[1] - s[i][1]) < 70) s[i] = q; const dx = s[1][0] - s[0][0], dy = s[1][1] - s[0][1]; if (Math.abs(dx) < Math.abs(dy) * .09) s[1] = [s[0][0], s[1][1]]; else if (Math.abs(dy) < Math.abs(dx) * .09) s[1] = [s[1][0], s[0][1]]; }
  else { for (let r = 0; r < 2; r++) for (let i = 1; i < s.length - 1; i++) s[i] = [(s[i - 1][0] + 2 * s[i][0] + s[i + 1][0]) / 4, (s[i - 1][1] + 2 * s[i][1] + s[i + 1][1]) / 4]; const ends = S.paths.flatMap(p => [p[0], p[p.length - 1]]).concat(s.length > 15 ? [s[0]] : []); const z = s[s.length - 1]; for (const q of ends) if (Math.hypot(q[0] - z[0], q[1] - z[1]) < 90) { s.push(q); break; } }
  S.paths.push(s); (S.hist = S.hist || []).push('path'); fromPaths(S.paths.length > 1); state('Keep drawing, or press Run');
};
const frameAt = t => { const F = S.res && S.res.frames; if (!F || !F.length) return null; let a = 0, b = F.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (F[m].t <= t) a = m; else b = m - 1; } return a; };
function draw(now) {
  requestAnimationFrame(draw); if (!CW || !S.T || !mat) return; const T = S.T, w = T.W * T.res, h = T.H * T.res;
  if (S.res && S.play && !stroke) { const dt = S.last ? Math.min(.1, (now - S.last) / 1000) : 0; S.t += dt * S.rate; if (S.until && S.t > S.until) { S.until = 0; S.play = false; btns(); } if (S.t >= S.res.t) { S.t = S.res.t; S.play = false; btns(); } $('seek').value = S.t; } S.last = now;
  const fi = frameAt(S.t), F = S.res && S.res.frames, f = fi !== null ? F[fi] : null, P = f || { ...(S.start || { x: 0, y: 0, th: 0 }), s: null, l: 0, r: 0 };
  let px = P.x, py = P.y, pt = P.th; if (f && F[fi + 1]) { const g = F[fi + 1], u = Math.min(1, (S.t - f.t) / (g.t - f.t)); px += (g.x - f.x) * u; py += (g.y - f.y) * u; pt += (g.th - f.th) * u; }
  const D = S.drag && S.drag.on ? S.drag : null; if (D) { px = D.x; py = D.y; pt = D.to ? D.to.th : D.th; }
  const k0 = Math.min(CW / w, CH / h); let k = S.zoom ? Math.max(k0 * 2.2, Math.min(CW, CH) / 620) : k0; let tx = S.zoom ? CW / 2 - px * k : (CW - w * k) / 2, ty = S.zoom ? CH / 2 - py * k : (CH - h * k) / 2; if (S.drag) { k = view.k; tx = view.x; ty = view.y; } view = { k, x: tx, y: ty };
  ctx.clearRect(0, 0, CW, CH); ctx.save(); ctx.beginPath(); ctx.rect(0, 0, CW, CH); ctx.clip(); ctx.translate(tx, ty); ctx.scale(k, k); ctx.imageSmoothingEnabled = true; ctx.drawImage(mat, 0, 0, w, h);
  if (F) { ctx.lineJoin = 'round'; const tr = (a, b, c, lw) => { ctx.strokeStyle = c; ctx.lineWidth = lw / k; ctx.beginPath(); for (let i = a; i <= b; i += 2) i === a ? ctx.moveTo(F[i].x, F[i].y) : ctx.lineTo(F[i].x, F[i].y); ctx.stroke(); }; tr(0, F.length - 1, 'rgba(20,150,150,.35)', 2); tr(0, fi, '#12a3a3', 2.5); const L0 = S.res.ev.filter(e => e.k === 'lost' || e.k === 'recover'); for (const e of L0) { const r = 9 / k; ctx.strokeStyle = e.k === 'lost' ? '#ff3d00' : '#e0a000'; ctx.lineWidth = 4 / k; ctx.beginPath(); ctx.moveTo(e.x - r, e.y - r); ctx.lineTo(e.x + r, e.y + r); ctx.moveTo(e.x + r, e.y - r); ctx.lineTo(e.x - r, e.y + r); ctx.stroke(); } }
  if (stroke && stroke.length > 1 && mode === 'inv') { ctx.fillStyle = 'rgba(16,24,24,.6)'; ctx.fillRect(stroke[0][0], stroke[0][1], stroke[1][0] - stroke[0][0], stroke[1][1] - stroke[0][1]); }
  else if (stroke && stroke.length > 1) { ctx.strokeStyle = mode === 'start' ? '#ff5a1f' : T.invert ? '#fff' : '#141616'; ctx.lineWidth = mode === 'start' ? 5 / k : T.line; ctx.lineCap = 'round'; ctx.beginPath(); stroke.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.stroke(); }
  if (!mode || mode === 'start') { const r = 11 / k; ctx.font = '700 ' + 14 / k + 'px Barlow, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; S.cps.forEach((c, i) => { const off = 24 / k, ox = c.x + Math.sin(c.th) * off, oy = c.y - Math.cos(c.th) * off; ctx.strokeStyle = '#0b5c61'; ctx.lineWidth = 2 / k; ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(ox, oy); ctx.stroke(); ctx.fillStyle = S.at === i + 1 ? '#ff5a1f' : '#0b5c61'; ctx.beginPath(); ctx.arc(ox, oy, r, 0, 7); ctx.fill(); ctx.fillStyle = S.at === i + 1 ? '#1a0a03' : '#fff'; ctx.fillText(i + 1, ox, oy + .5 / k); }); }
  if (D && D.to) { ctx.save(); ctx.translate(D.to.x, D.to.y); ctx.rotate(D.to.th); ctx.strokeStyle = '#ff5a1f'; ctx.fillStyle = '#ff5a1f'; ctx.lineWidth = 3 / k; ctx.beginPath(); ctx.arc(0, 0, 16 / k, 0, 7); ctx.stroke(); ctx.beginPath(); ctx.moveTo(34 / k, 0); ctx.lineTo(20 / k, -8 / k); ctx.lineTo(20 / k, 8 / k); ctx.fill(); ctx.restore(); }
  if (S.start) { ctx.save(); ctx.translate(S.start.x, S.start.y); ctx.rotate(S.start.th); ctx.strokeStyle = '#ff5a1f'; ctx.lineWidth = 3 / k; ctx.beginPath(); ctx.moveTo(0, -34); ctx.lineTo(0, 34); ctx.stroke(); ctx.restore(); }
  bot(px, py, pt, P); ctx.restore(); live(f);
}
function bot(x, y, th, P) {
  const p = S.used || S.prm, n = P.s ? P.s.length : S.B ? S.B.w.sensors.length : 5, b = p.base, wd = p.wheel, a = p.ahead, m = Math.max(1, 34 / view.k / b); ctx.save(); ctx.translate(x, y); ctx.rotate(th); if (m > 1) ctx.scale(m, m);
  ctx.fillStyle = 'rgba(0,0,0,.22)'; ctx.beginPath(); ctx.roundRect(-46, -b / 2 + 14, a + 40, b - 20, 14); ctx.fill();
  ctx.fillStyle = '#101818'; for (const s of [-1, 1]) { ctx.beginPath(); ctx.roundRect(-wd / 2, s * b / 2 - 11, wd, 22, 5); ctx.fill(); }
  ctx.fillStyle = '#0f7a80'; ctx.beginPath(); ctx.roundRect(-50, -b / 2 + 14, a + 34, b - 28, 16); ctx.fill(); ctx.fillStyle = '#ff5a1f'; ctx.beginPath(); ctx.roundRect(-32, -26, 46, 52, 5); ctx.fill();
  const ax = i => a - (p.arc || 0) * (((i - (n - 1) / 2) / ((n - 1) / 2 || 1)) ** 2); ctx.strokeStyle = '#101818'; ctx.lineWidth = 20; ctx.lineCap = ctx.lineJoin = 'round'; ctx.beginPath(); for (let i = 0; i < n; i++) { const y = (i - (n - 1) / 2) * p.gap; i ? ctx.lineTo(ax(i), y) : ctx.moveTo(ax(i), y); } ctx.stroke(); for (let i = 0; i < n; i++) { const d = P.s ? P.s[i] : 0; ctx.fillStyle = d > .5 ? '#ff3d00' : '#d6e2e1'; ctx.beginPath(); ctx.arc(ax(i), (i - (n - 1) / 2) * p.gap, Math.min(7, p.gap * .42), 0, 7); ctx.fill(); }
  ctx.restore();
}
let lk = '';
function strip(n) { const D = $('dots'); if (D.children.length !== n) D.innerHTML = Array.from({ length: n }, (_, i) => '<i>' + i + '</i>').join(''); return D; }
function live(f) {
  const key = f ? f.t + '' : 'x'; if (key === lk) return; lk = key; if (!f) { strip(S.B ? S.B.w.sensors.length : 0); $('pl').textContent = $('pr').textContent = '0'; $('cl').textContent = 'line –'; return; }
  const D = strip(f.s.length); let on = 0; f.s.forEach((v, i) => { const k = v > .5; if (k) on++; D.children[i].className = k ? 'on' : ''; }); $('sinfo').textContent = on + '/' + f.s.length;
  $('pl').textContent = Math.round(f.l * 255); $('pr').textContent = Math.round(f.r * 255); const ln = f.m[0] || f.c; $('cl').textContent = S.t.toFixed(1) + 's · line ' + (f.m.length > 1 ? f.m[0] + ' → ' + f.m[f.m.length - 1] : ln); if (S.tab === 'code' && document.activeElement !== src && S.play) hilite(ln); if (S.tab === 'graph') cursor();
}
$('cl').onclick = () => { const f = frameAt(S.t); if (f !== null) { S.play = false; btns(); gotoLine(S.res.frames[f].m[0] || S.res.frames[f].c); } };
const btns = () => { $('play').textContent = S.play ? '❚❚' : '▶'; $('rate').textContent = S.rate === .25 ? '¼×' : S.rate + '×'; $('zoom').setAttribute('aria-pressed', S.zoom); };
$('play').onclick = () => { if (S.res && S.t >= S.res.t) S.t = 0; S.play = !S.play; S.until = 0; btns(); }; $('rate').onclick = () => { S.rate = { 1: 3, 3: .25, .25: 1 }[S.rate]; S.until = 0; btns(); }; $('zoom').onclick = () => { S.zoom = !S.zoom; btns(); };
$('seek').oninput = e => { S.t = +e.target.value; S.play = false; S.until = 0; btns(); };

/* ---------- graphs ---------- */
const BASE = [['L motor', f => Math.round(f.l * 255)], ['R motor', f => Math.round(f.r * 255)], ['Speed mm/s', f => Math.round((f.vl + f.vr) / 2)]];
const series = n => { const b = BASE.find(x => x[0] === n); if (b) return b[1]; const i = S.res.watch.findIndex(w => w.n === n); return i < 0 ? null : f => f.w[i]; };
function graphUI() {
  if (!S.res) return; const F0 = S.res.frames, used = S.res.watch.filter(w => { const i = S.res.watch.indexOf(w); let lo = Infinity, hi = -Infinity; for (let k = 0; k < F0.length; k += 3) { const v = F0[k].w[i]; if (v != null) { if (v < lo) lo = v; if (v > hi) hi = v; } } return hi > lo; }), pr = w => /^(err|error|position|weightedposition|pid|correction|derivative|integral)$/i.test(w.n) ? 0 : /speed|pwm|count|mode|inverse|dir/i.test(w.n) ? 1 : 2; used.sort((x, y) => pr(x) - pr(y)); const names = BASE.map(b => b[0]).concat(used.map(w => w.n)); if (S.vars.length <= 2 && !S.vt) { S.vt = 1; const e = names.find(n => /^(err|error|position|pid|p)$/i.test(n)) || names.find(n => /err|pos/i.test(n)); if (e && !S.vars.includes(e)) S.vars.unshift(e); }
  $('vars').innerHTML = names.map(n => '<button data-n="' + esc(n) + '" aria-pressed="' + S.vars.includes(n) + '">' + esc(n) + '</button>').join('');
  let out = '', last = -1; for (const [t, s] of S.res.serial.slice(0, 1200)) { if (out === '' || out.endsWith('\n')) { if (t - last > .5) { out += '[' + t.toFixed(1) + 's] '; last = t; } } out += s; } $('ser').textContent = out || 'The code printed nothing.'; if (S.tab === 'graph') drawGraph();
}
$('vars').onclick = e => { const b = e.target.closest('button'); if (!b) return; const n = b.dataset.n; S.vars = S.vars.includes(n) ? S.vars.filter(x => x !== n) : [...S.vars, n]; b.setAttribute('aria-pressed', S.vars.includes(n)); drawGraph(); save(); };
function drawGraph() {
  const G = $('gp'); if (!S.res || !S.res.frames.length) { G.innerHTML = '<p class="note">Press Run first.</p>'; return; } const F = S.res.frames, W = Math.max(280, G.clientWidth), H = 150, T = S.res.t; let html = '';
  for (const n of S.vars) { const g = series(n); if (!g) continue; const v = F.map(g), ok = v.filter(x => x !== null && x !== undefined); if (!ok.length) continue; let lo = Math.min(...ok), hi = Math.max(...ok); if (lo === hi) { lo--; hi++; } const st = Math.max(1, Math.floor(F.length / (W * 1.5))), Y = x => 10 + (H - 20) * (1 - (x - lo) / (hi - lo)); let d = '', pen = false; for (let i = 0; i < F.length; i += st) { if (v[i] == null) { pen = false; continue; } d += (pen ? 'L' : 'M') + (F[i].t / T * W).toFixed(1) + ' ' + Y(v[i]).toFixed(1); pen = true; }
    const ev = S.res.ev.filter(e => e.k === 'lost').map(e => '<path d="M' + e.t / T * W + ' 0V' + H + '" stroke="var(--go)" stroke-width="2" stroke-dasharray="4 4"/>').join(''), z = lo < 0 && hi > 0 ? '<path d="M0 ' + Y(0) + 'H' + W + '" stroke="var(--rule)"/>' : '', tx = (y, s) => '<text x="' + (W - 6) + '" y="' + y + '" text-anchor="end" font-size="13" fill="var(--mut)" stroke="var(--pane)" stroke-width="4" paint-order="stroke">' + s + '</text>';
    html += '<h3><span>' + esc(n) + '</span><span class="mono" data-v="' + esc(n) + '"></span></h3><svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="' + esc(n) + ' graph">' + z + ev + '<path d="' + d + '" fill="none" stroke="var(--ok)" stroke-width="1.8" stroke-linejoin="round"/>' + tx(16, +hi.toFixed(2)) + tx(H - 6, +lo.toFixed(2)) + '<path class="cur" d="M0 0V' + H + '" stroke="var(--ink)" stroke-width="1.5"/></svg>'; }
  G.innerHTML = html || '<p class="note">Choose a variable above.</p>'; cursor();
}
function cursor() { if (!S.res) return; const i = frameAt(S.t), f = S.res.frames[i]; if (!f) return; const W = Math.max(280, $('gp').clientWidth), x = S.t / S.res.t * W; $('gp').querySelectorAll('.cur').forEach(c => c.setAttribute('transform', 'translate(' + x + ' 0)')); $('gp').querySelectorAll('[data-v]').forEach(e => { const g = series(e.dataset.v), v = g && g(f); e.textContent = v == null ? '' : v; }); }
$('gp').onclick = e => { const s = e.target.closest('svg'); if (!s || !S.res) return; const r = s.getBoundingClientRect(); S.t = (e.clientX - r.left) / r.width * S.res.t; S.play = false; $('seek').value = S.t; btns(); lk = ''; };
const gSize = new ResizeObserver(() => { if (S.tab === 'graph') drawGraph(); }); gSize.observe($('gp'));

/* ---------- boot ---------- */
function start(d) {
  let o = d && d.src !== undefined ? d : null; if (!o) try { o = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { }
  o = o || {}; const old = !o.v; // first visit: open the 14-sensor example, keep any earlier code as "Previous code"
  if (old) { if (o.src && !window.SAMPLES.some(s => s.c.trim() === o.src.trim())) try { localStorage.setItem('lfr-old', o.src); } catch (e) { } o = {}; } try { S.old = localStorage.getItem('lfr-old'); } catch (e) { } if (S.old) $('sample').innerHTML += '<option value="old">Previous code</option>'; if (old) $('lw').value = window.SAMPLES[0].lw; S.boxes = o.boxes || [];
  Object.assign(S, { prm: { ...L.DEFAULTS, ...(o.prm || {}) }, touched: o.touched || {}, ov: o.ov || {}, sig: o.sig || '', fit: o.fit || null, board: o.board || 'auto', vars: o.vars || S.vars, vt: o.vars ? 1 : 0 });
  if (o.trk && o.trk.line) $('lw').value = o.trk.line;
  if (o.paths && (o.paths.length || S.boxes.length)) { S.paths = o.paths; S.trk = o.trk || { draw: 1 }; fromPaths(); chips(); } else { S.trk = { inv: o.trk && o.trk.inv, id: 'x' }; loadPreset(o.trk && L.PRESETS[o.trk.id] ? o.trk.id : 'full', o.start || undefined); }
  if (o.home) { S.home = o.home; S.start = o.start || o.home; } if (o.cps) { S.cps = o.cps; S.cpsAuto = false; } else if (o.home) S.cps = pathCps(); S.at = o.at || 0; chipsRow();
  src.value = S.src = o.src || window.SAMPLES[0].c; size(); editor(); tuner(); tab(o.tab && $(o.tab) ? o.tab : 'manual'); btns(); requestAnimationFrame(draw); go(true); document.fonts?.ready.then(editor);
}
const hot = window.claude?.hot; if (hot?.ready) hot.ready(start); else start(hot?.data);
}

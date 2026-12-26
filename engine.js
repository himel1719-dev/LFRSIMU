/* Arduino-C++ subset compiler: source -> tokens -> AST -> closures.
   Timing, 16-bit int wrap-around, array bounds and uninitialised reads behave like the real board. */
(function (root) {
'use strict';
class CErr extends Error { constructor(m, line, hint) { super(m); this.line = line || 0; this.hint = hint || ''; } }
class Stop extends Error { constructor(why) { super(why); this.why = why; } }

/* ---------- lexer + preprocessor ---------- */
function stripComments(s) {
  let o = '', i = 0; const n = s.length;
  while (i < n) {
    const c = s[i];
    if (c === '"' || c === "'") {
      let j = i + 1; while (j < n && s[j] !== c && s[j] !== '\n') { if (s[j] === '\\') j++; j++; }
      o += s.slice(i, j + 1); i = j + 1;
    } else if (c === '/' && s[i + 1] === '/') { while (i < n && s[i] !== '\n') i++; }
    else if (c === '/' && s[i + 1] === '*') { let j = s.indexOf('*/', i + 2); if (j < 0) j = n; for (; i < j + 2 && i < n; i++) o += s[i] === '\n' ? '\n' : ' '; }
    else { o += c; i++; }
  }
  return o;
}
const OPS = ['<<=', '>>=', '...', '->', '++', '--', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '::',
  '+', '-', '*', '/', '%', '=', '<', '>', '!', '&', '|', '^', '~', '?', ':', ';', ',', '.', '(', ')', '[', ']', '{', '}'];
const ESC = { n: '\n', t: '\t', r: '\r', '0': '\0', '\\': '\\', "'": "'", '"': '"' };
function lexLine(s, line, out) {
  let i = 0; const n = s.length;
  while (i < n) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    let m;
    const rest = s.slice(i);
    if ((m = /^(0[xX][0-9a-fA-F]+|0[bB][01]+)([uUlL]*)/.exec(rest))) { out.push({ t: 'num', v: Number(m[1]), suf: m[2].toLowerCase(), line }); i += m[0].length; continue; }
    if ((m = /^((\d+\.\d*|\.\d+)([eE][-+]?\d+)?|\d+[eE][-+]?\d+)[fFlL]?/.exec(rest))) { out.push({ t: 'num', v: parseFloat(m[1]), fl: true, line }); i += m[0].length; continue; }
    if ((m = /^(\d+)([uUlLfF]*)/.exec(rest))) { const oct = /^0\d/.test(m[1]); out.push({ t: 'num', v: oct ? parseInt(m[1], 8) : Number(m[1]), suf: m[2].toLowerCase(), oct, line }); i += m[0].length; continue; }
    if ((m = /^[A-Za-z_]\w*/.exec(rest))) { out.push({ t: 'id', v: m[0], line }); i += m[0].length; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1, v = ''; while (j < n && s[j] !== c) { if (s[j] === '\\') { j++; v += ESC[s[j]] ?? s[j]; } else v += s[j]; j++; }
      if (j >= n) throw new CErr((c === '"' ? 'String' : 'Character') + ' is missing its closing ' + c, line, 'Add ' + c + ' at the end of it.');
      out.push(c === '"' ? { t: 'str', v, line } : { t: 'chr', v: v.charCodeAt(0) || 0, line }); i = j + 1; continue;
    }
    const op = OPS.find(o => rest.startsWith(o));
    if (!op) {
      if (/[“”‘’]/.test(c)) throw new CErr('Smart quote ' + c + ' found, Arduino does not accept it', line, 'Use a plain " or \' instead.');
      if (c === '\u00a0' || c === '\u200b' || c === '\ufeff') { i++; continue; }
      throw new CErr("Unknown character '" + c + "'", line);
    }
    out.push({ t: 'op', v: op, line }); i += op.length;
  }
}
function preprocess(src, info, esp) {
  const lines = stripComments(src.replace(/\r\n?/g, '\n')).split('\n');
  const macros = new Map(), toks = [], cond = [];
  macros.set('ARDUINO', { body: [{ t: 'num', v: 10819, suf: '', line: 0 }] });
  macros.set(esp === 'stm' ? 'ARDUINO_ARCH_STM32' : esp ? 'ESP32' : '__AVR__', { body: [{ t: 'num', v: 1, suf: '', line: 0 }] });
  const on = () => cond.every(c => c.on);
  const evalIf = (txt, line) => {
    txt = txt.replace(/defined\s*\(?\s*(\w+)\s*\)?/g, (_, n) => macros.has(n) ? '1' : '0');
    const t = []; lexLine(txt, line, t);
    const e = expand(t, macros).map(x => x.t === 'id' ? '0' : String(x.v)).join(' ');
    if (!/^[\d\s.+\-*\/%<>=!&|()~^]*$/.test(e)) return false;
    return !!miniEval(e);
  };
  for (let i = 0; i < lines.length; i++) {
    let L = lines[i]; const line = i + 1;
    const h = /^\s*#\s*(\w+)?\s*(.*)$/.exec(L);
    if (h) {
      let rest = h[2]; while (rest.endsWith('\\') && i + 1 < lines.length) rest = rest.slice(0, -1) + ' ' + lines[++i];
      const d = h[1];
      if (d === 'ifdef' || d === 'ifndef') { const has = macros.has(rest.trim()); const v = d === 'ifdef' ? has : !has; cond.push({ on: v, done: v }); }
      else if (d === 'if') { const v = evalIf(rest, line); cond.push({ on: v, done: v }); }
      else if (d === 'elif') { const c = cond[cond.length - 1]; if (c) { c.on = !c.done && evalIf(rest, line); c.done = c.done || c.on; } }
      else if (d === 'else') { const c = cond[cond.length - 1]; if (c) { c.on = !c.done; c.done = true; } }
      else if (d === 'endif') cond.pop();
      else if (on()) {
        if (d === 'include') { const m = /[<"]([^>"]+)[>"]/.exec(rest); if (m) info.includes.push(m[1]); }
        else if (d === 'define') {
          const m = /^(\w+)(\(([^)]*)\))?\s*(.*)$/.exec(rest);
          if (!m) throw new CErr('Invalid #define', line);
          const fnLike = m[2] && rest[m[1].length] === '(';
          let bodyTxt = fnLike ? m[4] : rest.slice(m[1].length);
          const body = []; lexLine(bodyTxt, line, body);
          if (body.length && body[body.length - 1].v === ';') { body.pop(); info.lints.push({ id: 'defsemi', line, a: m[1] }); }
          if (body.length && body[0].v === '=' && body[0].t === 'op') { info.lints.push({ id: 'defeq', line, a: m[1] }); body.shift(); }
          macros.set(m[1], { params: fnLike ? m[3].split(',').map(x => x.trim()).filter(Boolean) : null, body });
        } else if (d === 'undef') macros.delete(rest.trim());
      }
      continue;
    }
    if (on()) lexLine(L, line, toks);
  }
  info.macros = macros;
  return expand(toks, macros);
}
function miniEval(s) { // tiny arithmetic for #if
  const t = s.match(/\d+\.?\d*|<=|>=|==|!=|&&|\|\||[-+*\/%<>!()]/g) || []; let p = 0;
  const pr = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };
  const f = { '||': (a, b) => a || b, '&&': (a, b) => a && b, '==': (a, b) => a == b, '!=': (a, b) => a != b, '<': (a, b) => a < b, '>': (a, b) => a > b, '<=': (a, b) => a <= b, '>=': (a, b) => a >= b, '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b, '%': (a, b) => a % b };
  const un = () => { const x = t[p++]; if (x === '!') return !un(); if (x === '-') return -un(); if (x === '(') { const v = ex(0); p++; return v; } return parseFloat(x) || 0; };
  const ex = m => { let a = un(); while (pr[t[p]] > m) { const o = t[p++]; a = f[o](a, ex(pr[o])); } return a; };
  return ex(0);
}
function expand(toks, macros, hide) {
  const out = [];
  for (let i = 0; i < toks.length; i++) {
    const k = toks[i], m = k.t === 'id' && !(hide && hide.has(k.v)) && macros.get(k.v);
    if (!m) { out.push(k); continue; }
    const h2 = new Set(hide || []); h2.add(k.v);
    if (m.params) {
      if (!toks[i + 1] || toks[i + 1].v !== '(') { out.push(k); continue; }
      let d = 0, j = i + 1; const args = [[]];
      for (; j < toks.length; j++) {
        const x = toks[j];
        if (x.t === 'op' && x.v === '(') { if (d++ === 0) continue; }
        else if (x.t === 'op' && x.v === ')') { if (--d === 0) break; }
        if (d === 1 && x.t === 'op' && x.v === ',') args.push([]); else args[args.length - 1].push(x);
      }
      const body = [];
      for (const b of m.body) { const ix = b.t === 'id' ? m.params.indexOf(b.v) : -1; if (ix >= 0) body.push(...(args[ix] || []).map(a => ({ ...a, line: k.line }))); else body.push({ ...b, line: k.line }); }
      out.push(...expand(body, macros, h2)); i = j;
    } else {
      const r = expand(m.body.map(b => ({ ...b, line: k.line })), macros, h2);
      if (r.length === 1) r[0].mac = k.v;
      out.push(...r);
    }
  }
  return out;
}

/* ---------- types ---------- */
const I = (b, s, n) => ({ k: 'i', b, s, n });
const TBOOL = I(1, false, 'bool'), TCHAR = { k: 'i', b: 8, s: true, n: 'char', ch: true }, TU8 = I(8, false, 'byte'), TI8 = I(8, true, 'int8_t'),
  TI16 = I(16, true, 'int'), TU16 = I(16, false, 'unsigned int'), TI32 = I(32, true, 'long'), TU32 = I(32, false, 'unsigned long'),
  TF = { k: 'f', n: 'float' }, TV = { k: 'v', n: 'void' }, TS = { k: 'str', n: 'String' }, TCS = { k: 'cs', n: 'const char*' };
const LIBS = new Set(['QTRSensors', 'QTRSensorsAnalog', 'QTRSensorsRC', 'Servo', 'AF_DCMotor', 'NewPing', 'SoftwareSerial', 'LiquidCrystal', 'LiquidCrystal_I2C', 'Adafruit_SSD1306', 'MPU6050', 'PID', 'IRrecv', 'Motor', 'BluetoothSerial', 'Ultrasonic', 'Encoder', 'L298N', 'L298NX2', 'Adafruit_MotorShield', 'ezButton', 'Button', 'TFT_eSPI', 'decode_results', 'hw_timer_t', 'Adafruit_NeoPixel', 'Timer', 'SparkFun_TB6612']);
const QUAL = new Set(['const', 'static', 'volatile', 'PROGMEM', 'constexpr', 'inline', 'register', 'extern', 'IRAM_ATTR', 'mutable']);
const wrapFn = t => {
  if (t.b === 1) return v => v ? 1 : 0;
  if (t.b === 8) return t.s ? v => (v << 24) >> 24 : v => v & 255;
  if (t.b === 16) return t.s ? v => (v << 16) >> 16 : v => v & 65535;
  return t.s ? v => v | 0 : v => v >>> 0;
};
const toI32 = v => { if (v !== v || v === Infinity || v === -Infinity) return 0; v = Math.trunc(v); return v > 2147483647 || v < -2147483648 ? (v % 4294967296) | 0 : v; };

/* ---------- parser ---------- */
const BP = { '*': 12, '/': 12, '%': 12, '+': 11, '-': 11, '<<': 10, '>>': 10, '<': 9, '>': 9, '<=': 9, '>=': 9, '==': 8, '!=': 8, '&': 7, '^': 6, '|': 5, '&&': 4, '||': 3 };
const ASG = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=']);
class Parser {
  constructor(toks, info, esp) {
    this.k = toks; this.p = 0; this.info = info; this.esp = esp;
    const INT = esp ? TI32 : TI16, UINT = esp ? TU32 : TU16;
    this.INT = INT; this.UINT = UINT;
    this.types = new Map(Object.entries({ void: TV, bool: TBOOL, boolean: TBOOL, char: TCHAR, byte: TU8, uint8_t: TU8, int8_t: TI8, int16_t: TI16, uint16_t: TU16, word: UINT, int: INT, short: TI16, long: TI32, int32_t: TI32, uint32_t: TU32, int64_t: TI32, uint64_t: TU32, size_t: UINT, float: TF, double: TF, String: TS, unsigned: UINT, signed: INT, auto: { k: 'auto' }, uint_fast8_t: TU8, time_t: TU32 }));
    if (esp === 'stm') this.types.set('FLASH_EraseInitTypeDef', { k: 'st', n: 'FLASH_EraseInitTypeDef', m: [], ctor: null, f: ['TypeErase', 'Banks', 'PageAddress', 'NbPages', 'Page'].map(n => ({ n, t: TU32, init: null })) });
    for (const l of LIBS) this.types.set(l, { k: 'obj', cls: l, n: l });
  }
  get t() { return this.k[this.p] || { t: 'eof', v: '<end of file>', line: this.k.length ? this.k[this.k.length - 1].line : 1 }; }
  at(o) { return this.k[this.p + o] || { t: 'eof', v: '' }; }
  is(v) { const t = this.t; return t.t === 'op' && t.v === v; }
  isId(v) { const t = this.t; return t.t === 'id' && t.v === v; }
  eat(v) { if (this.is(v)) { this.p++; return true; } return false; }
  need(v, ctx) {
    if (this.eat(v)) return;
    const prev = this.k[this.p - 1] || this.t;
    if (v === ';') throw new CErr("Missing ';' (semicolon)", prev.line, "Add ; at the end of line " + prev.line + '.');
    if (v === '}' || this.t.t === 'eof') throw new CErr("'" + v + "' not found" + (ctx ? ' (' + ctx + ')' : ''), this.t.line, 'Check that every { } ( ) has its pair.');
    throw new CErr("Expected '" + v + "' but found '" + this.t.v + "'" + (ctx ? ' (' + ctx + ')' : ''), this.t.line);
  }
  isType(o = 0) { const t = this.at(o); if (t.t === 'id' && !this.types.has(t.v) && /^(U8G2|U8X8)_\w+_\w+_(HW|SW|F|1|2)_?\w*$/.test(t.v) && /_(I2C|SPI|SW|HW)/.test(t.v)) this.types.set(t.v, { k: 'obj', cls: 'U8G2', n: 'U8G2' }); return t.t === 'id' && (QUAL.has(t.v) || this.types.has(t.v) || t.v === 'struct' || t.v === 'enum' || t.v === 'class' || t.v === 'std'); }
  parseType() {
    let st = false, cn = false, base = null, uns = null, long = 0; const line = this.t.line;
    for (;;) {
      const t = this.t; if (t.t !== 'id') break;
      if (QUAL.has(t.v)) { if (t.v === 'static') st = true; if (t.v === 'const' || t.v === 'constexpr') cn = true; this.p++; continue; }
      if (t.v === 'std') { this.p++; this.eat('::'); continue; }
      if (t.v === 'struct' || t.v === 'enum' || t.v === 'class') { this.p++; continue; }
      if (t.v === 'unsigned') { uns = true; this.p++; continue; }
      if (t.v === 'signed') { uns = false; this.p++; continue; }
      if (t.v === 'long') { long++; this.p++; continue; }
      if (!base && this.types.has(t.v)) { base = this.types.get(t.v); this.p++; continue; }
      break;
    }
    if (long) base = base && base.k === 'f' ? TF : uns ? TU32 : TI32;
    else if (uns !== null) { base = base || this.INT; if (uns) base = base.b === 8 ? TU8 : base.b === 32 && base !== this.INT ? TU32 : base === TI16 ? TU16 : this.UINT; }
    if (!base) { if (cn) base = this.INT; else throw new CErr("Unknown type: '" + this.t.v + "'", line); }
    if (this.is('<')) { let d = 0; do { if (this.is('<')) d++; if (this.is('>')) d--; this.p++; } while (d > 0 && this.t.t !== 'eof'); }
    return { t: base, st, cn };
  }
  ptrs(t) { while (this.is('*') || this.is('&') || (this.t.t === 'id' && QUAL.has(this.t.v))) { if (this.eat('*')) t = { k: 'ptr', e: t }; else if (this.eat('&')) t = { k: 'ref', e: t }; else this.p++; } return t; }
  dims(t) { const d = []; while (this.eat('[')) { d.push(this.is(']') ? null : this.expr()); this.need(']'); } for (let i = d.length - 1; i >= 0; i--) t = { k: 'arr', e: t, ne: d[i], n: -1 }; return t; }

  program() {
    const items = [];
    while (this.t.t !== 'eof') {
      const x = this.top(); if (x) items.push(...(Array.isArray(x) ? x : [x]));
    }
    return items;
  }
  top() {
    if (this.eat(';')) return null;
    if (this.isId('using')) { while (!this.eat(';')) this.p++; return null; }
    if (this.isId('typedef')) { this.p++; if (this.isId('struct') || this.isId('enum')) { const r = this.structOrEnum(true); return r; } const b = this.parseType(); let t = this.ptrs(b.t); const n = this.t.v; this.p++; t = this.dims(t); this.types.set(n, t); this.need(';'); return null; }
    if ((this.isId('struct') || this.isId('class') || this.isId('enum'))) {
      let o = 1; if (this.at(o).v === 'class') o++; if (this.at(o).t === 'id') o++;
      if (this.at(o).v === '{' || this.at(o).v === ':') return this.structOrEnum(false);
    }
    const line = this.t.line;
    if (this.t.t === 'id' && !this.isType()) {
      const name = this.t.v;
      if (this.at(1).v === '(') { // ISR(...) { } or a function without return type
        if (name === 'ISR') { this.p++; let d = 0; do { if (this.is('(')) d++; if (this.is(')')) d--; this.p++; } while (d); const body = this.block(); return { k: 'fn', name: 'ISR_' + line, ret: TV, params: [], body, line }; }
        throw new CErr("'" + name + "(...)' is outside any function, or has no return type", line, "For a function write 'void " + name + "(...)'. For a call, move it inside setup() or loop().");
      }
      throw new CErr("'" + name + "' is not recognised", line, 'Check the spelling. If it is a library class, the simulator may not support it.');
    }
    if (this.t.t !== 'id') throw new CErr("Unexpected '" + this.t.v + "'", line, "Check the function above for an extra or missing }.");
    return this.declOrFn(true);
  }
  structOrEnum(td) {
    const line = this.t.line, kind = this.t.v; this.p++; if (this.isId('class')) this.p++;
    let name = null; if (this.t.t === 'id') { name = this.t.v; this.p++; }
    if (kind === 'enum') {
      if (this.eat(':')) this.parseType();
      this.need('{'); const items = [];
      while (!this.is('}')) { const n = this.t.v; this.p++; items.push({ n, e: this.eat('=') ? this.assign() : null }); if (!this.eat(',')) break; }
      this.need('}'); if (name) this.types.set(name, this.INT);
      if (td && this.t.t === 'id') { this.types.set(this.t.v, this.INT); this.p++; }
      const out = [{ k: 'enum', items, line }];
      if (!td && this.t.t === 'id') { out.push(...this.declList({ t: this.INT }, line)); return out; }
      this.need(';'); return out;
    }
    const T = { k: 'st', n: name || 'struct', f: [], m: [], ctor: null }; if (name) this.types.set(name, T);
    if (this.eat(':')) while (!this.is('{')) this.p++;
    this.need('{');
    while (!this.is('}')) {
      if (this.t.t === 'eof') this.need('}');
      if (['public', 'private', 'protected'].includes(this.t.v) && this.at(1).v === ':') { this.p += 2; continue; }
      if (this.isId(name) && this.at(1).v === '(') { this.p++; const f = this.fnRest(name, TV, line, true); if (f.body) T.ctor = f; continue; }
      const b = this.parseType(); let t = this.ptrs(b.t); const n = this.t.v; this.p++;
      if (this.is('(')) { const f = this.fnRest(n, t, line, true); if (f.body) T.m.push(f); continue; }
      for (let nm = n; ;) { const ft = this.dims(t); T.f.push({ n: nm, t: ft, init: this.eat('=') ? this.init() : this.is('{') ? this.init() : null }); if (!this.eat(',')) break; t = this.ptrs(b.t); nm = this.t.v; this.p++; }
      this.need(';');
    }
    this.need('}');
    if (td && this.t.t === 'id') { T.n = this.t.v; this.types.set(this.t.v, T); this.p++; }
    const out = [{ k: 'struct', T, line }];
    if (!this.is(';')) { out.push(...this.declList({ t: T }, line)); return out; }
    this.need(';'); return out;
  }
  fnRest(name, ret, line, member) {
    this.need('('); const params = [];
    if (this.isId('void') && this.at(1).v === ')') this.p++;
    while (!this.is(')')) {
      const b = this.parseType(); let t = this.ptrs(b.t), n = '';
      if (this.t.t === 'id') { n = this.t.v; this.p++; }
      t = this.dims(t); if (t.k === 'arr') t = { k: 'ptr', e: t.e };
      if (t.k === 'ref' && b.cn && t.e.k !== 'st' && t.e.k !== 'arr') t = t.e;
      params.push({ n, t, def: this.eat('=') ? this.assign() : null });
      if (!this.eat(',')) break;
    }
    this.need(')', name + ' parameters');
    while (this.isId('const') || this.isId('override')) this.p++;
    const inits = [];
    if (member && this.eat(':')) { do { const n = this.t.v; this.p++; const c = this.is('{') ? '}' : ')'; this.p++; inits.push({ n, e: this.is(c) ? null : this.expr() }); this.need(c); } while (this.eat(',')); }
    if (this.eat(';')) return { k: 'proto', name, ret, params, line };
    if (!this.is('{')) throw new CErr("'" + name + "' needs '{' or ';' after it", this.k[this.p - 1].line);
    const body = this.block();
    if (member) this.eat(';');
    return { k: 'fn', name, ret, params, body, line, inits };
  }
  declOrFn(glob) {
    const line = this.t.line, b = this.parseType();
    if (this.eat(';')) return null;
    const save = this.p; let t = this.ptrs(b.t);
    if (this.t.t !== 'id') throw new CErr("Expected a name after the type but found '" + this.t.v + "'", this.t.line);
    const name = this.t.v;
    if (glob && this.at(1).v === '::') { // out-of-class method
      const cls = this.types.get(name); this.p += 2; const n = this.t.v; this.p++; const f = this.fnRest(n, t, line, true); if (cls && cls.k === 'st') cls.m.push(f); return null;
    }
    if (glob && this.at(1).v === '(' && (this.at(2).v === ')' || (this.isType(2) && !(this.at(3).v === '(')))) { this.p++; return this.fnRest(name, t, line); }
    this.p = save; return this.declList(b, line);
  }
  declList(b, line) {
    const out = [];
    do {
      let t = this.ptrs(b.t); const nt = this.t;
      if (nt.t !== 'id') throw new CErr("Expected a variable name but found '" + nt.v + "'", nt.line);
      this.p++; t = this.dims(t);
      let init = null, args = null;
      if (this.eat('=')) init = this.init();
      else if (this.is('{')) init = this.init();
      else if (this.eat('(')) { args = this.args(); }
      out.push({ k: 'var', n: nt.v, t, st: b.st, cn: b.cn, init, args, line: nt.line });
    } while (this.eat(','));
    this.need(';'); return out;
  }
  init() {
    if (this.is('{')) { const line = this.t.line; this.p++; const e = []; while (!this.is('}')) { if (this.is('.')) { this.p += 2; this.need('='); } e.push(this.init()); if (!this.eat(',')) break; } this.need('}'); return { k: 'list', e, line }; }
    return this.assign();
  }
  args() { const a = []; while (!this.is(')')) { a.push(this.is('{') ? this.init() : this.assign()); if (!this.eat(',')) break; } this.need(')', 'function call'); return a; }

  block() { const line = this.t.line; this.need('{'); const b = []; while (!this.is('}')) { if (this.t.t === 'eof') throw new CErr("The '{' on line " + line + " is not closed", line, "Add } at the end of that block."); const s = this.stmt(); if (s) b.push(s); } const end = this.t.line; this.p++; return { k: 'blk', b, line, end }; }
  stmt() {
    const t = this.t, line = t.line;
    if (this.is('{')) return this.block();
    if (this.eat(';')) return { k: 'nop', line };
    if (t.t === 'id') switch (t.v) {
      case 'if': {
        this.p++; this.need('(', 'if'); const c = this.expr(); this.need(')', 'if condition');
        this.condLint(c, 'if');
        if (this.is(';') && this.t.line === line) this.info.lints.push({ id: 'ifsemi', line });
        const a = this.stmt(); let b = null; if (this.isId('else')) { this.p++; b = this.stmt(); }
        return { k: 'if', c, a, b, line };
      }
      case 'while': { this.p++; this.need('('); const c = this.expr(); this.need(')'); this.condLint(c, 'while'); return { k: 'while', c, a: this.stmt(), line }; }
      case 'do': { this.p++; const a = this.stmt(); if (!this.isId('while')) this.need('while'); this.p++; this.need('('); const c = this.expr(); this.need(')'); this.need(';'); return { k: 'do', c, a, line }; }
      case 'for': {
        this.p++; this.need('(', 'for');
        let i = null;
        if (this.is(';')) this.p++;
        else if (this.isType()) {
          const s = this.p, b = this.parseType(), ty = this.ptrs(b.t);
          if (this.t.t === 'id' && this.at(1).v === ':') { const n = this.t.v; this.p += 2; const e = this.expr(); this.need(')'); return { k: 'range', n, t: ty, e, a: this.stmt(), line }; }
          this.p = s; i = { k: 'decl', d: this.declList(this.parseType(), line), line };
        } else { i = { k: 'ex', e: this.expr(), line }; this.need(';'); }
        const c = this.is(';') ? null : this.expr(); this.need(';'); const u = this.is(')') ? null : this.expr(); this.need(')', 'for');
        if (this.is(';') && this.t.line === line) this.info.lints.push({ id: 'forsemi', line });
        return { k: 'for', i, c, u, a: this.stmt(), line };
      }
      case 'switch': {
        this.p++; this.need('('); const e = this.expr(); this.need(')'); this.need('{'); const b = [], cases = []; let def = -1;
        while (!this.is('}')) {
          if (this.t.t === 'eof') this.need('}');
          if (this.isId('case')) { this.p++; cases.push({ e: this.cond(), at: b.length }); this.need(':'); }
          else if (this.isId('default')) { this.p++; this.need(':'); def = b.length; }
          else { const s = this.stmt(); if (s) b.push(s); }
        }
        this.p++; return { k: 'switch', e, b, cases, def, line };
      }
      case 'return': { this.p++; const e = this.is(';') ? null : this.expr(); this.need(';'); return { k: 'ret', e, line }; }
      case 'break': this.p++; this.need(';'); return { k: 'brk', line };
      case 'continue': this.p++; this.need(';'); return { k: 'cont', line };
      case 'goto': throw new CErr('goto is not supported', line, 'Use while or for instead.');
      case 'else': throw new CErr("'else' has no if before it", line, "The if above has a misplaced ; or }.");
      case 'struct': case 'enum': { const r = this.structOrEnum(false); return { k: 'decl', d: r, line }; }
    }
    if (this.isType() && !(this.at(1).t === 'op' && (this.at(1).v === '(' || this.at(1).v === '.'))) {
      if (this.at(1).t === 'id' && this.at(2).v === '(' && this.isType(3)) throw new CErr("'" + this.at(1).v + "' is inside another function", line, "A } is probably missing above it.");
      if (this.at(1).t === 'id' && this.at(2).v === '(' && this.at(3).v === ')' && this.at(4).v === '{') throw new CErr("'" + this.at(1).v + "()' is inside another function", line, "A } is probably missing above it.");
      return { k: 'decl', d: this.declList(this.parseType(), line), line };
    }
    const e = this.expr(); this.need(';');
    if (e.k === 'bin' && e.op === '==') this.info.lints.push({ id: 'eqstmt', line });
    if (e.k === 'id') this.info.lints.push({ id: 'nocall', line, a: e.n });
    return { k: 'ex', e, line };
  }
  condLint(c, w) {
    if (c.k === 'asg' && c.op === '=' && !c.par) this.info.lints.push({ id: 'asgcond', line: c.line, a: w });
    const walk = n => { if (!n || typeof n !== 'object') return; if (n.k === 'bin' && (n.op === '&&' || n.op === '||')) { for (const x of [n.a, n.b]) if (x.k === 'asg' && x.op === '=') this.info.lints.push({ id: 'asgcond', line: x.line, a: w }); walk(n.a); walk(n.b); } if (n.k === 'bin' && '<><=>='.includes(n.op) && n.a.k === 'bin' && ['<', '>', '<=', '>='].includes(n.a.op)) this.info.lints.push({ id: 'chaincmp', line: n.line }); };
    walk(c);
  }
  expr() { let a = this.assign(); while (this.is(',')) { const line = this.t.line; this.p++; a = { k: 'comma', a, b: this.assign(), line }; } return a; }
  assign() {
    const a = this.cond();
    if (this.t.t === 'op' && ASG.has(this.t.v)) { const op = this.t.v, line = this.t.line; this.p++; return { k: 'asg', op, l: a, r: this.is('{') ? this.init() : this.assign(), line }; }
    return a;
  }
  cond() { const c = this.bin(0); if (this.is('?')) { const line = this.t.line; this.p++; const a = this.assign(); this.need(':'); return { k: 'cond', c, a, b: this.assign(), line }; } return c; }
  bin(m) {
    let a = this.unary();
    for (;;) { const t = this.t, p = t.t === 'op' ? BP[t.v] : 0; if (!p || p <= m) return a; this.p++; a = { k: 'bin', op: t.v, a, b: this.bin(p), line: t.line }; }
  }
  unary() {
    const t = this.t;
    if (t.t === 'op') {
      if ('+-!~*&'.includes(t.v) && t.v.length === 1) { this.p++; return { k: 'un', op: t.v, e: this.unary(), line: t.line }; }
      if (t.v === '++' || t.v === '--') { this.p++; return { k: 'pre', op: t.v, e: this.unary(), line: t.line }; }
      if (t.v === '(' && this.isType(1)) {
        this.p++; const b = this.parseType(); let ty = this.ptrs(b.t); ty = this.dims(ty); this.need(')', 'cast');
        if (this.is('{')) return { k: 'clit', t: ty, e: this.init(), line: t.line };
        return { k: 'cast', t: ty, e: this.unary(), line: t.line };
      }
    }
    if (t.t === 'id' && t.v === 'sizeof') { this.p++; if (this.is('(') && this.isType(1)) { this.p++; const b = this.parseType(); const ty = this.ptrs(b.t); this.need(')'); return { k: 'sizeof', t: ty, line: t.line }; } return { k: 'sizeof', e: this.unary(), line: t.line }; }
    if (t.t === 'id' && t.v === 'new') { this.p++; const b = this.parseType(); let a = []; if (this.eat('(')) a = this.args(); return { k: 'new', t: b.t, a, line: t.line }; }
    return this.postfix();
  }
  postfix() {
    let e = this.prim();
    for (;;) {
      const t = this.t; if (t.t !== 'op') return e;
      if (t.v === '(') { this.p++; e = { k: 'call', f: e, a: this.args(), line: t.line }; }
      else if (t.v === '[') { this.p++; const i = this.expr(); this.need(']'); e = { k: 'idx', a: e, i, line: t.line }; }
      else if (t.v === '.' || t.v === '->') { this.p++; const n = this.t.v; this.p++; e = { k: 'mem', o: e, n, arrow: t.v === '->', line: t.line }; }
      else if (t.v === '++' || t.v === '--') { this.p++; e = { k: 'post', op: t.v, e, line: t.line }; }
      else return e;
    }
  }
  prim() {
    const t = this.t; this.p++;
    if (t.t === 'num') return { k: 'num', v: t.v, fl: t.fl, suf: t.suf, oct: t.oct, mac: t.mac, line: t.line };
    if (t.t === 'chr') return { k: 'chr', v: t.v, line: t.line };
    if (t.t === 'str') { let v = t.v; while (this.t.t === 'str') { v += this.t.v; this.p++; } return { k: 'str', v, line: t.line }; }
    if (t.t === 'op' && t.v === '(') { const e = this.expr(); this.need(')'); return { ...e, par: true }; }
    if (t.t === 'id') {
      if (this.types.has(t.v) && this.is('(')) { this.p++; const a = this.args(); const ty = this.types.get(t.v); if (ty.k === 'st') return { k: 'newst', t: ty, a, line: t.line }; return { k: 'cast', t: ty, e: a[0] || { k: 'num', v: 0, line: t.line }, line: t.line }; }
      if (this.types.has(t.v) && this.is('{')) return { k: 'clit', t: this.types.get(t.v), e: this.init(), line: t.line };
      while (this.is('::')) { this.p++; const n = this.t.v; this.p++; return { k: 'id', n, line: t.line }; }
      return { k: 'id', n: t.v, mac: t.mac, line: t.line };
    }
    this.p--;
    const pv = this.k[this.p - 1];
    throw new CErr("Unexpected '" + t.v + "'", t.t === 'eof' || (t.v === '}' && pv) ? pv.line : t.line, t.v === '}' || t.v === ')' ? 'The expression is incomplete.' : t.t === 'op' && (t.v === '=' || t.v === '>' || t.v === '<') ? "The operator may be reversed (for example '=>' instead of '>=')." : '');
  }
}

/* ---------- constants / builtins ---------- */
const CONST = { HIGH: 1, LOW: 0, INPUT: 0, OUTPUT: 1, INPUT_PULLUP: 2, INPUT_PULLDOWN: 9, true: 1, false: 0, NULL: 0, nullptr: 0, LED_BUILTIN: 13, DEC: 10, HEX: 16, OCT: 8, BIN: 2, LSBFIRST: 0, MSBFIRST: 1, CHANGE: 1, FALLING: 2, RISING: 3, FORWARD: 1, BACKWARD: 2, BRAKE: 3, RELEASE: 4, MOTOR12_1KHZ: 1, MOTOR12_64KHZ: 1, MOTOR12_2KHZ: 1, MOTOR12_8KHZ: 1, MOTOR34_1KHZ: 1, MOTOR34_64KHZ: 1, MOTOR34_8KHZ: 1, SINGLE: 1, DOUBLE: 2, QTR_EMITTERS_OFF: 0, QTR_EMITTERS_ON: 1, QTR_EMITTERS_ON_AND_OFF: 2, QTR_NO_EMITTER_PIN: 255, INT_MAX: 32767, INT_MIN: -32768, AUTOMATIC: 1, MANUAL: 0, DIRECT: 0, REVERSE: 1, DEFAULT: 1, INTERNAL: 3, EXTERNAL: 0, ADC_11db: 3, WHITE: 1, BLACK: 0, SSD1306_SWITCHCAPVCC: 2, SERIAL_8N1: 6, INPUT_ANALOG: 0, INPUT_FLOATING: 0, OUTPUT_OPEN_DRAIN: 1 };
const FCONST = { PI: Math.PI, HALF_PI: Math.PI / 2, TWO_PI: Math.PI * 2, DEG_TO_RAD: Math.PI / 180, RAD_TO_DEG: 180 / Math.PI, M_PI: Math.PI };
const REG = /^(PORT|PIN|DDR)[A-L]$|^(TCCR\d[ABC]?|TIMSK\d?|OCR\d[ABC]?|ICR\d|TCNT\d|TIFR\d|ADMUX|ADCSR[AB]|ADC[LHW]?|SREG|MCUSR|EIMSK|EICRA|PCICR|PCMSK\d|WDTCSR|SMCR|PRR|DIDR0)$/;
const BITS = { CS00: 0, CS01: 1, CS02: 2, CS10: 0, CS11: 1, CS12: 2, CS20: 0, CS21: 1, CS22: 2, WGM10: 0, WGM11: 1, WGM12: 3, WGM13: 4, WGM20: 0, WGM21: 1, OCIE1A: 1, OCIE2A: 1, TOIE1: 0, TOIE2: 0, COM1A1: 7, COM1B1: 5, ADPS0: 0, ADPS1: 1, ADPS2: 2, ADEN: 7, ADSC: 6, PD0: 0, PD1: 1, PD2: 2, PD3: 3, PD4: 4, PD5: 5, PD6: 6, PD7: 7, PB0: 0, PB1: 1, PB2: 2, PB3: 3, PB4: 4, PB5: 5, PC0: 0, PC1: 1, PC2: 2, PC3: 3, PC4: 4, PC5: 5 };
const GLOBJ = new Set(['Serial', 'Serial1', 'Serial2', 'Serial3', 'EEPROM', 'Wire', 'SPI', 'WiFi']);
const near = (n, list) => { let best = null, bd = 3; for (const x of list) { if (x.toLowerCase() === n.toLowerCase()) return x; if (Math.abs(x.length - n.length) > 2) continue; const d = lev(n, x); if (d < bd) { bd = d; best = x; } } return n.length > 2 ? best : null; };
const lev = (a, b) => { let p = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const c = [i]; for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; } return p[b.length]; };
const fmtF = (v, d) => v !== v ? 'nan' : !isFinite(v) ? 'inf' : Math.abs(v) > 4294967040 ? 'ovf' : v.toFixed(Math.min(20, Math.max(0, d)));
const cstr = p => { if (typeof p === 'string') return p; if (!p || !p.a) return ''; let s = ''; for (let i = p.o; i < p.a.length && p.a[i]; i++) s += String.fromCharCode(p.a[i] & 255); return s; };

/* ---------- compiler ---------- */
let LI = 0; // index half of the last located lvalue
function compile(src, host, opt) {
  const stm = !!(opt && opt.stm), esp = stm ? 'stm' : !!(opt && opt.esp);
  const info = { includes: [], lints: [] };
  const P = new Parser(preprocess(src, info, esp), info, esp);
  const ast = P.program();
  const INT = P.INT, UINT = P.UINT;
  const G = [], gInit = [], globals = new Map(), funcs = new Map(), statics = [];
  const X = { t: 0, next: 0, line: 0, rv: 0, depth: 0, step: null, cs: [] };
  const spd = stm ? 0.08 : esp ? 0.03 : 1, io = stm ? 0.9 : esp ? 0.12 : 4.3;
  const tick = c => { X.t += c; if (X.t >= X.next) X.step(); };
  const rep = (id, line, a, b) => host.report(id, line, a, b);

  const promote = t => t.k === 'i' && t.b < INT.b ? INT : t;
  const common = (a, b) => {
    if (a.k === 'f' || b.k === 'f') return TF;
    a = promote(a); b = promote(b); if (a === b) return a;
    if (a.b !== b.b) return a.b > b.b ? a : b;
    return a.s ? b : a;
  };
  const isNum = t => t.k === 'i' || t.k === 'f';
  const tn = t => t.n || (t.k === 'ptr' ? tn(t.e) + '*' : t.k === 'arr' ? tn(t.e) + '[]' : t.k);
  const chars = s => [...s].map(c => c.charCodeAt(0)).concat(0);

  // value conversion; returns null when nothing has to happen
  function conv(from, to, line, quiet) {
    if (to.k === 'auto' || to === from) return null;
    if (to.k === 'i') {
      if (from.k === 'f') {
        const w = wrapFn(to); if (to.b === 1) return v => v ? 1 : 0;
        const lo = to.s ? -(2 ** (to.b - 1)) : 0, hi = to.s ? 2 ** (to.b - 1) - 1 : 2 ** to.b - 1;
        return v => { const x = toI32(v); if (x >= lo && x <= hi) return x; if (!quiet) rep(v !== v ? 'nan' : 'narrow', line, v, to.n); return w(x); };
      }
      if (from.k === 'i') {
        if (to.b === 1) return from.b === 1 ? null : v => v ? 1 : 0;
        if (from.b < to.b && (to.s || !from.s)) return null;
        if (from.b === to.b && from.s === to.s) return null;
        const w = wrapFn(to); return v => { const x = w(v); if (x !== v && !quiet && !(from.b === to.b)) rep('narrow', line, v, to.n); return x; };
      }
      if (from.k === 'ptr' || from.k === 'arr' || from.k === 'cs') return v => v ? 1 : 0;
      if (from.k === 'v') throw new CErr("A 'void' function returns nothing, so its value cannot be used", line);
    }
    if (to.k === 'f') { if (from.k === 'i') return from.b > 16 ? Math.fround : null; if (from.k === 'f') return null; }
    if (to.k === 'str') { if (from.k === 'cs' || from.k === 'str') return null; if (from.k === 'ptr' || from.k === 'arr') return v => cstr(v.a ? v : { a: v, o: 0 }); if (from.ch) return v => String.fromCharCode(v); if (from.k === 'f') return v => fmtF(v, 2); return v => String(v); }
    if (to.k === 'ptr') { if (from.k === 'arr') return v => ({ a: v, o: 0 }); if (from.k === 'cs') return v => ({ a: chars(v), o: 0 }); return null; }
    if (to.k === 'cs' || to.k === 'obj' || to.k === 'v') return null;
    if (to.k === 'st' && from.k === 'st') return v => clone(v);
    if (to.k === 'arr' && from.k === 'cs') return null;
    if (to.k === 'ref') return null;
    throw new CErr("Cannot convert '" + tn(from) + "' to '" + tn(to) + "'", line);
  }
  const clone = v => Array.isArray(v) ? v.map(clone) : v;
  const cv = (e, to, quiet) => { const c = conv(e.t, to, e.line, quiet), r = e.r; if (!c) return r; if (e.c !== undefined) { const k = c(e.c); return () => k; } return f => c(r(f)); };
  const K = (v, t, line) => ({ t, r: () => v, c: v, line, w: 0 });

  /* scopes */
  let fn = null, scope = null;
  const lookup = n => { for (let s = scope; s; s = s.up) { const v = s.v.get(n); if (v) return v; } return globals.get(n); };
  const push = () => scope = { v: new Map(), up: scope }, pop = () => scope = scope.up;
  function declare(n, t, line) {
    if (!fn) { if (globals.has(n)) throw new CErr("'" + n + "' is declared twice", line, 'Remove one of the declarations.'); const v = { g: true, s: G.length, t, n, line }; G.push(undefined); globals.set(n, v); return v; }
    if (scope.v.has(n)) throw new CErr("'" + n + "' is declared twice in the same block", line, 'Remove one of the declarations.');
    const v = { g: false, s: fn.n++, t, n, line }; scope.v.set(n, v); fn.locals.push(v); return v;
  }

  /* lvalues: {k:'L',s} {k:'G',s} {k:'X',loc} {k:'R',n} */
  const refCall = c => ({ k: 'X', t: c.t.e, loc: f => { const r = c.r(f); LI = r.o; return r.a; }, line: c.line, w: c.w, ref: true });
  const refOf = l => { const s = l.s; return l.k === 'G' ? () => ({ a: G, o: s }) : l.k === 'L' ? f => ({ a: f, o: s }) : f => { const a = l.loc(f); return { a, o: LI }; }; };
  const leaves = (v, o = []) => { if (Array.isArray(v)) for (const x of v) leaves(x, o); else o.push(v); return o; };
  const setLeaves = (v, src, i = 0) => { for (let j = 0; j < v.length; j++) if (Array.isArray(v[j])) i = setLeaves(v[j], src, i); else v[j] = src(i++, v[j]); return i; };
  const sizeOf = t => t.k === 'i' ? Math.max(1, t.b / 8) : t.k === 'f' ? 4 : t.k === 'arr' ? t.n * sizeOf(t.e) : t.k === 'st' ? t.f.reduce((s, x) => s + sizeOf(x.t), 0) : esp ? 4 : 2;
  function lval(e) {
    switch (e.k) {
      case 'call': { const c = call(e); return c.t.k === 'ref' ? refCall(c) : null; }
      case 'id': {
        const v = lookup(e.n);
        if (!v) {
          if (thisT()) { const i = thisT().f.findIndex(x => x.n === e.n); if (i >= 0) return { k: 'X', t: thisT().f[i].t, loc: f => { LI = i; return f[0]; }, line: e.line, w: .3 }; }
          if (REG.test(e.n)) return { k: 'R', n: e.n, t: /^(OCR1|ICR1|TCNT1|ADCW?$)/.test(e.n) ? UINT : TU8, line: e.line, w: .2 };
          return null;
        }
        if (v.cst) return null;
        if (v.t.k === 'ref') { const s = v.s; return { k: 'X', t: v.t.e, loc: v.g ? () => { const r = G[s]; LI = r.o; return r.a; } : f => { const r = f[s]; LI = r.o; return r.a; }, line: e.line, w: .4, ref: true }; }
        return { k: v.g ? 'G' : 'L', s: v.s, t: v.t, n: v.n, line: e.line, w: .15, cn: v.cn };
      }
      case 'idx': {
        const b = ex(e.a), i = cv(ex(e.i), TI32), nm = e.a.n || e.a.k, line = e.line;
        if (b.t.k === 'arr') { const r = b.r; return { k: 'X', t: b.t.e, loc: f => { const a = r(f), x = i(f); LI = x; return a; }, line, nm, len: b.t.n, w: b.w + .6 }; }
        if (b.t.k === 'ptr') { const r = b.r; return { k: 'X', t: b.t.e, loc: f => { const p = r(f), x = i(f); if (!p || !p.a) { rep('oob', line, x, nm); LI = -1; return []; } LI = p.o + x; return p.a; }, line, nm, w: b.w + .6 }; }
        if (b.t.k === 'str') { const r = b.r; return { ro: { t: TCHAR, r: f => r(f).charCodeAt(i(f)) || 0, line, w: 1 } }; }
        if (b.t.k === 'cs') { const r = b.r; return { ro: { t: TCHAR, r: f => r(f).charCodeAt(i(f)) || 0, line, w: 1 } }; }
        throw new CErr("'" + (e.a.n || 'this') + "' is not an array, so [ ] cannot be used", line);
      }
      case 'mem': {
        const b = ex(e.o); let t = b.t, r = b.r; if (e.arrow && t.k === 'ptr') { t = t.e; const q = r; r = f => { const p = q(f); return p.a[p.o]; }; }
        if (t.k !== 'st') { if (t.k === 'obj') { const nm = e.n; return { ro: { t: TI32, r: f => host.prop(r(f), nm), line: e.line, w: 1 } }; } throw new CErr("'." + e.n + "' is not recognised", e.line); }
        const i = t.f.findIndex(x => x.n === e.n); if (i < 0) throw new CErr("'" + t.n + "' has nothing named '" + e.n + "'", e.line, sug(e.n, t.f.map(x => x.n)));
        return { k: 'X', t: t.f[i].t, loc: f => { const a = r(f); LI = i; return a; }, line: e.line, w: b.w + .3 };
      }
      case 'un': if (e.op === '*') { const b = ex(e.e), r = b.r; if (b.t.k === 'arr') return { k: 'X', t: b.t.e, loc: f => { const a = r(f); LI = 0; return a; }, line: e.line, w: b.w + .3 }; if (b.t.k !== 'ptr') throw new CErr("'*' only works on a pointer", e.line); return { k: 'X', t: b.t.e, loc: f => { const p = r(f); LI = p.o; return p.a; }, line: e.line, w: b.w + .3 }; }
        return null;
      case 'pre': { const l = lval(e.e); if (!l || l.ro) return null; const s = incr(l, e.op, true, e.line).r, loc = l.loc; return l.k === 'X' ? { ...l, loc: f => { s(f); return loc(f); } } : null; }
      case 'asg': return null;
    }
    return null;
  }
  const sug = (n, l) => { const s = near(n, l); return s ? "Did you mean '" + s + "'?" : ''; };
  const thisT = () => fn && fn.self;
  function load(l) {
    const line = l.line, s = l.s;
    if (l.k === 'G') { return { t: l.t, r: () => G[s], line, w: l.w, lv: l }; }
    if (l.k === 'L') { const nm = l.n; return { t: l.t, r: f => { const v = f[s]; return v === undefined ? (rep('uninit', line, nm), f[s] = host.garbage(l.t)) : v; }, line, w: l.w, lv: l }; }
    if (l.k === 'R') { const n = l.n; return { t: l.t, r: () => host.regRead(n), line, w: l.w, lv: l }; }
    const loc = l.loc, nm = l.nm; return { t: l.t, r: f => { const a = loc(f), i = LI, v = a[i]; if (v === undefined) { if (nm) { rep('oob', line, i, nm); return host.garbage(l.t); } rep('uninit', line, l.n || 'variable'); return host.garbage(l.t); } return v; }, line, w: l.w, lv: l };
  }
  function store(l, val) { // val: f=>value already converted; returns closure giving the stored value
    const s = l.s, line = l.line, nm = l.nm;
    if (l.k === 'G') return f => G[s] = val(f);
    if (l.k === 'L') return f => f[s] = val(f);
    if (l.k === 'R') { const n = l.n; return f => { const v = val(f); host.regWrite(n, v, line); return v; }; }
    const loc = l.loc; return f => { const a = loc(f), i = LI, v = val(f); if (i < 0 || i >= a.length) { rep('oob', line, i, nm); return v; } return a[i] = v; };
  }
  function modify(l, op) { // op(old,f)=>new
    const s = l.s, line = l.line, nm = l.nm, n = l.n;
    if (l.k === 'G') return f => G[s] = op(G[s], f);
    if (l.k === 'L') return f => { let v = f[s]; if (v === undefined) { rep('uninit', line, n); v = host.garbage(l.t); } return f[s] = op(v, f); };
    if (l.k === 'R') return f => { const v = op(host.regRead(n), f); host.regWrite(n, v, line); return v; };
    const loc = l.loc; return f => { const a = loc(f), i = LI; let v = a[i]; if (v === undefined) { rep('oob', line, i, nm); v = 0; if (i < 0 || i >= a.length) return op(v, f); } return a[i] = op(v, f); };
  }
  function incr(l, op, pre, line) {
    const t = l.t, d = op === '++' ? 1 : -1;
    if (t.k === 'ptr') { const m = modify(l, p => ({ a: p.a, o: p.o + d })); return { t, r: pre ? m : f => { const p = m(f); return { a: p.a, o: p.o - d }; }, line, w: .5 }; }
    if (!isNum(t)) throw new CErr("'" + op + "' cannot be used here", line);
    const w = t.k === 'f' ? Math.fround : wrapFn(t); let old = 0;
    const m = modify(l, v => { old = v; const x = w(v + d); if (t.s && x !== v + d && t.k === 'i') rep('overflow', line, v + d, t.n); return x; });
    return { t, r: pre ? m : f => { m(f); return old; }, line, w: t.k === 'f' ? 8 : .3 };
  }

  function arith(op, a, b, line) { // numeric binary, a/b compiled exprs
    if (op === '&&') { const x = cv(a, TBOOL, true), y = cv(b, TBOOL, true); return { t: TBOOL, r: f => x(f) ? y(f) : 0, line, w: a.w + b.w * .5 + .2 }; }
    if (op === '||') { const x = cv(a, TBOOL, true), y = cv(b, TBOOL, true); return { t: TBOOL, r: f => x(f) ? 1 : y(f), line, w: a.w + b.w * .5 + .2 }; }
    if (a.t.k === 'str' || b.t.k === 'str') {
      const x = cv(a, TS), y = cv(b, TS);
      if (op === '+') return { t: TS, r: f => x(f) + y(f), line, w: 40 };
      const cmp = { '==': (p, q) => +(p === q), '!=': (p, q) => +(p !== q), '<': (p, q) => +(p < q), '>': (p, q) => +(p > q) }[op];
      if (cmp) return { t: TBOOL, r: f => cmp(x(f), y(f)), line, w: 20 };
    }
    if (a.t.k === 'ptr' || b.t.k === 'ptr' || a.t.k === 'arr' || b.t.k === 'arr') {
      if (isNum(b.t) && (op === '+' || op === '-')) { const pt = a.t.k === 'arr' ? { k: 'ptr', e: a.t.e } : a.t, x = cv(a, pt), y = b.r, s = op === '+' ? 1 : -1; return { t: pt, r: f => { const p = x(f); return { a: p.a, o: p.o + s * y(f) }; }, line, w: 1 }; }
      if (op === '==' || op === '!=') { const x = a.r, y = b.r, q = op === '=='; return { t: TBOOL, r: f => { const p = x(f), z = y(f); const same = p === z || (p && z && p.a === z.a && p.o === z.o) || (!p && !z); return +(same === q); }, line, w: 1 }; }
      throw new CErr("'" + op + "' does not work on an array or pointer", line, 'Did you forget the index [i]?');
    }
    if (!isNum(a.t) || !isNum(b.t)) throw new CErr("'" + op + "' does not work between '" + tn(a.t) + "' and '" + tn(b.t) + "'", line);
    if (op === '<<' || op === '>>') { const t = promote(a.t), x = cv(a, t), y = cv(b, TI32), w = wrapFn(t); return { t, r: op === '<<' ? f => w(x(f) << y(f)) : t.s ? f => x(f) >> y(f) : f => w(x(f) >>> y(f)), line, w: a.w + b.w + .6 }; }
    const t = common(a.t, b.t), x = cv(a, t, true), y = cv(b, t, true), fl = t.k === 'f', big = t.b === 32;
    const cost = fl ? { '+': 7, '-': 7, '*': 9, '/': 30 }[op] || 5 : big ? { '*': 4, '/': 38, '%': 38 }[op] || .5 : { '*': .6, '/': 13, '%': 13 }[op] || .25;
    const o = { line, w: a.w + b.w + cost * spd };
    const fold = r => { if (a.c !== undefined && b.c !== undefined && op !== '/' && op !== '%') { const v = r(null); return { ...o, t: o.t, r: () => v, c: v, w: 0 }; } return { ...o, r }; };
    switch (op) { case '<': o.t = TBOOL; return fold(f => x(f) < y(f) ? 1 : 0); case '>': o.t = TBOOL; return fold(f => x(f) > y(f) ? 1 : 0); case '<=': o.t = TBOOL; return fold(f => x(f) <= y(f) ? 1 : 0); case '>=': o.t = TBOOL; return fold(f => x(f) >= y(f) ? 1 : 0); case '==': o.t = TBOOL; return fold(f => x(f) === y(f) ? 1 : 0); case '!=': o.t = TBOOL; return fold(f => x(f) !== y(f) ? 1 : 0); }
    o.t = t;
    if (fl) {
      const F = Math.fround;
      switch (op) {
        case '+': return fold(f => F(x(f) + y(f))); case '-': return fold(f => F(x(f) - y(f))); case '*': return fold(f => F(x(f) * y(f)));
        case '/': return { ...o, r: f => { const p = x(f), q = y(f); if (q === 0) rep('divzero', line, 'float'); return F(p / q); } };
      }
      throw new CErr("'" + op + "' does not work with float", line, op === '%' ? 'Use fmod().' : '');
    }
    const w = wrapFn(t), nm = t.n, chk = t.s ? v => { const z = w(v); if (z !== v) rep('overflow', line, v, nm); return z; } : w;
    switch (op) {
      case '+': return fold(f => chk(x(f) + y(f))); case '-': return fold(f => chk(x(f) - y(f)));
      case '*': return fold(big ? f => { const v = x(f) * y(f); if (Math.abs(v) <= 2147483647) return v; if (t.s) rep('overflow', line, v, nm); return w(Math.imul(x(f), y(f))); } : f => chk(x(f) * y(f)));
      case '/':
        if (a.c !== undefined && b.c !== undefined && b.c && a.c % b.c && Math.abs(a.c) < Math.abs(b.c)) info.lints.push({ id: 'intdiv', line, a: a.c + '/' + b.c });
        return { ...o, r: f => { const p = x(f), q = y(f); if (q === 0) { rep('divzero', line, 'int'); return -1; } return w(Math.trunc(p / q)); } };
      case '%': return { ...o, r: f => { const p = x(f), q = y(f); if (q === 0) { rep('divzero', line, 'int'); return p; } return w(p % q); } };
      case '&': return fold(f => w(x(f) & y(f))); case '|': return fold(f => w(x(f) | y(f))); case '^': return fold(f => w(x(f) ^ y(f)));
    }
    throw new CErr("Unknown operator '" + op + "'", line);
  }

  function ex(e) {
    const line = e.line;
    switch (e.k) {
      case 'num': {
        if (e.fl) return K(Math.fround(e.v), TF, line);
        const s = e.suf || ''; const u = s.includes('u'), l = s.includes('l');
        let t = l ? (u ? TU32 : TI32) : u ? (e.v > 65535 ? TU32 : UINT) : e.v > 32767 && !esp ? (e.v > 2147483647 ? TU32 : TI32) : INT;
        if (s.includes('f')) return K(e.v, TF, line);
        const k = K(e.v, t, line); k.nm = e.mac; return k;
      }
      case 'chr': return K(e.v, TCHAR, line);
      case 'str': return K(e.v, TCS, line);
      case 'id': {
        const n = e.n, v = lookup(n);
        if (v && v.cst) return K(v.c, INT, line);
        const l = lval(e); if (l) { const r = load(l); r.nm = e.mac || n; return r; }
        if (n === 'this') return { t: { k: 'ptr', e: thisT() }, r: f => ({ a: [f[0]], o: 0 }), line, w: 0 };
        if (funcs.has(n)) return { t: { k: 'fnp', n }, r: () => funcs.get(n)[0], line, w: 0 };
        if (n in CONST) { const k = K(CONST[n], n === 'true' || n === 'false' ? TBOOL : INT, line); k.nm = e.mac || n; if (n === 'INT_MAX' && esp) k.c = 2147483647; return k; }
        if (n in FCONST) return K(Math.fround(FCONST[n]), TF, line);
        if (n in BITS) return K(BITS[n], INT, line);
        let m; if ((m = /^A(\d+)$/.exec(n)) && +m[1] < 16) { const k = K(host.apin(+m[1]), INT, line); k.nm = e.mac || n; return k; }
        if ((m = /^B([01]{1,8})$/.exec(n))) return K(parseInt(m[1], 2), INT, line);
        if ((m = /^D(\d+)$/.exec(n))) { const k = K(+m[1], INT, line); k.nm = e.mac || n; return k; }
        if (stm && (m = /^P([A-D])(\d+)$/.exec(n))) { const k = K((m[1].charCodeAt(0) - 65) * 16 + +m[2], INT, line); k.nm = e.mac || n; return k; }
        if (/^(u8g2_font|u8x8_|U8G2_|U8X8_)/.test(n) || (stm && /^(HAL|FLASH|RCC|GPIO|TIM|ADC|NVIC)_\w+$/.test(n))) return K(0, INT, line);
        if (GLOBJ.has(n)) return { t: { k: 'obj', cls: n, n }, r: () => host.single(n), line, w: 0 };
        const names = [...globals.keys(), ...funcs.keys(), 'HIGH', 'LOW', 'OUTPUT', 'INPUT']; for (let s = scope; s; s = s.up) names.push(...s.v.keys());
        throw new CErr("'" + n + "' is not declared", line, sug(n, names) || "Declare '" + n + "' above, or check the spelling and capital letters.");
      }
      case 'idx': case 'mem': { const l = lval(e); if (l.ro) return l.ro; const r = load(l); r.nm = e.k === 'idx' ? e.a.n : e.n; return r; }
      case 'comma': { const a = ex(e.a), b = ex(e.b), x = a.r, y = b.r; return { t: b.t, r: f => { x(f); return y(f); }, line, w: a.w + b.w }; }
      case 'cond': {
        const c = cv(ex(e.c), TBOOL, true), a = ex(e.a), b = ex(e.b);
        const t = isNum(a.t) && isNum(b.t) ? common(a.t, b.t) : a.t.k === 'cs' && b.t.k === 'str' ? TS : a.t, x = cv(a, t), y = cv(b, t); return { t, r: f => c(f) ? x(f) : y(f), line, w: a.w + b.w + .3 };
      }
      case 'cast': { const a = ex(e.e); if (e.t.k === 'ptr' && e.t.e.k === 'i' && a.t.k === 'ptr' && a.t.e.k === 'st') { const r = a.r; return { t: e.t, r: f => { const p = r(f); return { a: leaves(p.a[p.o]), o: 0 }; }, line, w: 3 }; } return { t: e.t, r: cv(a, e.t, true), line, w: a.w + (a.t.k !== e.t.k ? 4 : .1), nm: a.nm, c: a.c !== undefined ? cv(a, e.t, true)(null) : undefined }; }
      case 'clit': { const t = fixDims(e.t, e.e); const m = maker(t, e.e, line); return { t, r: m, line, w: 2 }; }
      case 'newst': { const m = maker(e.t, null, line, e.a); return { t: e.t, r: m, line, w: 2 }; }
      case 'new': { const m = maker(e.t, null, line, e.a); return { t: { k: 'ptr', e: e.t }, r: f => ({ a: [m(f)], o: 0 }), line, w: 10 }; }
      case 'sizeof': { const t = e.t || ex(e.e).t; return K(sizeOf(t), UINT, line); }
      case 'un': {
        if (e.op === '*') return load(lval(e));
        if (e.op === '&') { const l = lval(e.e); if (!l || l.ro) { if (e.e.k === 'id') return ex(e.e); throw new CErr("'&' cannot be used here", line); } const s = l.s; const t = { k: 'ptr', e: l.t }; if (l.k === 'G') return { t, r: () => ({ a: G, o: s }), line, w: .3 }; if (l.k === 'L') return { t, r: f => ({ a: f, o: s }), line, w: .3 }; return { t, r: f => { const a = l.loc(f); return { a, o: LI }; }, line, w: .5 }; }
        const a = ex(e.e), x = a.r;
        if (e.op === '!') { const b = cv(a, TBOOL, true); return { t: TBOOL, r: f => b(f) ? 0 : 1, line, w: a.w + .15, c: a.c !== undefined ? (b(null) ? 0 : 1) : undefined }; }
        if (!isNum(a.t)) throw new CErr("'" + e.op + "' cannot be used here", line);
        const t = promote(a.t), w = t.k === 'f' ? v => v : wrapFn(t);
        const r = e.op === '-' ? f => { const v = w(-x(f)); return v === 0 ? 0 : v; } : e.op === '~' ? f => w(~x(f)) : x;
        return { t, r, line, w: a.w + .2, c: a.c !== undefined ? r(null) : undefined, nm: a.nm };
      }
      case 'pre': case 'post': { const l = lval(e.e); if (!l || l.ro) throw new CErr("'" + e.op + "' cannot be used here", line); return incr(l, e.op, e.k === 'pre', line); }
      case 'bin': return arith(e.op, ex(e.a), ex(e.b), line);
      case 'asg': {
        const l = lval(e.l); if (!l && e.l.k === 'id' && !lookup(e.l.n)) ex(e.l); if (!l || l.ro) throw new CErr("There is no variable on the left of '='", line, e.l.k === 'bin' ? "Did you mean '=='?" : 'A const or #define value cannot be changed.');
        if (l.cn && l.t.k !== 'ptr') throw new CErr("'" + l.n + "' is const, so it cannot be changed", line, "Remove 'const'.");
        if (l.t.k === 'arr') { if (e.op === '=') throw new CErr("A whole array cannot be set with '='", line, 'Copy it item by item in a for loop.'); }
        l.line = line;
        if (e.op === '=') { if (e.r.k === 'list') { const m = maker(l.t, e.r, line); return { t: l.t, r: store(l, m), line, w: 3 }; } const r = ex(e.r); return { t: l.t, r: store(l, cv(r, l.t)), line, w: r.w + l.w + .2 }; }
        const op = e.op.slice(0, -1), r = ex(e.r);
        if (l.t.k === 'ptr') { const y = r.r, s = op === '+' ? 1 : -1; return { t: l.t, r: modify(l, (p, f) => ({ a: p.a, o: p.o + s * y(f) })), line, w: 1 }; }
        let cur; const tmp = arith(op, { t: l.t, r: () => cur, line, w: 0 }, r, line), z = cv(tmp, l.t), save = r;
        // evaluate rhs with old value parked in cur
        const rr = r.r; let rv; const tmp2 = arith(op, { t: l.t, r: () => cur, line, w: 0 }, { t: save.t, r: () => rv, line, w: 0 }, line), z2 = cv(tmp2, l.t);
        return { t: l.t, r: modify(l, (v, f) => { const q = rr(f); rv = q; cur = v; return z2(f); }), line, w: tmp.w + l.w + .2 };
      }
      case 'call': { const c = call(e); return c.t.k === 'ref' ? load(refCall(c)) : c; }
      case 'list': throw new CErr("'{ }' cannot be used here", line);
    }
    throw new CErr('Not understood', line);
  }
  const pinName = (e, x) => x.nm || (e.k === 'idx' && e.a.n) || (e.k === 'bin' ? (e.a.n || e.a.mac || '') : '') || '';

  function call(e) {
    const line = e.line, F = e.f;
    if (F.k === 'mem') return method(e, F, line);
    if (F.k !== 'id') throw new CErr('This is not a function', line);
    const n = F.n;
    if (thisT()) { const m = thisT().m.find(x => x.name === n && x.params.length >= e.a.length); if (m) return callFn(getMethod(thisT(), m), e.a, line, f => f[0]); }
    const set = funcs.get(n);
    if (set) {
      const c = set.find(f => f.params.length === e.a.length) || set.find(f => f.params.length > e.a.length && f.params[e.a.length].def);
      if (!c) throw new CErr("'" + n + "()' needs " + set[0].params.length + " values but got " + e.a.length, line);
      return callFn(c, e.a, line);
    }
    const B = builtin(n, e, line); if (B) return B;
    if (lookup(n)) throw new CErr("'" + n + "' is a variable, not a function", line);
    throw new CErr("'" + n + "()' function not found", line, sug(n, [...funcs.keys(), ...Object.keys(BI)]) || 'Check that the function exists and is spelled correctly.');
  }
  function callFn(c, args, line, self) {
    const A = c.params.map((p, i) => {
      const a = args[i] || p.def;
      if (p.t.k === 'ref') { const l = lval(a); if (l && !l.ro) { const s = l.s; return l.k === 'G' ? () => ({ a: G, o: s }) : l.k === 'L' ? f => ({ a: f, o: s }) : f => { const q = l.loc(f); return { a: q, o: LI }; }; } const v = cv(ex(a), p.t.e); return f => ({ a: [v(f)], o: 0 }); }
      if (a.k === 'list') return maker(p.t.k === 'ptr' ? { k: 'arr', e: p.t.e, n: a.e.length } : p.t, a, line);
      return cv(ex(a), p.t);
    });
    const off = self ? 1 : 0, na = A.length; let w = 1.2; for (const a of args) w += 1;
    return {
      t: c.ret, line, w, r: f => {
        const g = new Array(c.n); if (self) g[0] = self(f);
        for (let i = 0; i < na; i++) g[i + off] = A[i](f);
        if (++X.depth > 200) throw new Stop('stackoverflow');
        const ln = X.line; X.cs[X.depth] = ln; c.last = g; X.rv = undefined; c.body(g); X.depth--; X.line = ln;
        const v = X.rv; X.rv = undefined; if (v === undefined) { if (c.ret.k !== 'v' && c.ret.k !== 'obj') { rep('noret', c.line, c.name); return host.garbage(c.ret); } return 0; } return v;
      }
    };
  }
  const methods = new Map();
  function getMethod(T, m) { let c = methods.get(m); if (!c) { c = mkFn(m, T); methods.set(m, c); queue.push(c); } return c; }
  function method(e, F, line) {
    // plain struct
    const base = ex(F.o); let t = base.t, r = base.r;
    if (t.k === 'ptr') { t = t.e; const q = r; r = f => { const p = q(f); return p.a[p.o]; }; }
    if (t.k === 'st') { const m = t.m.find(x => x.name === F.n); if (!m) throw new CErr("'" + t.n + "' has no '" + F.n + "()'", line); return callFn(getMethod(t, m), e.a, line, r); }
    if (t.k === 'str') return strMethod(e, F, r, line);
    if (t.k !== 'obj') throw new CErr("'" + (F.o.n || 'this') + "." + F.n + "()' cannot be used", line);
    const cls = t.cls, nm = F.n;
    const a = e.a.map(x => x.k === 'list' ? { t: { k: 'arr', e: INT, n: x.e.length }, r: maker({ k: 'arr', e: INT, n: x.e.length }, x, line), w: 1 } : ex(x));
    const w = a.reduce((s, x) => s + x.w, 1);
    if (/^Serial/.test(cls) || cls === 'SoftwareSerial' || cls === 'BluetoothSerial') {
      if (/^print(ln)?$|^write$/.test(nm)) {
        const nl = nm === 'println', x = a[0], d = a[1] && a[1].r; let s;
        if (!x) s = () => ''; else if (nm === 'write') { s = x.t.k === 'i' ? f => String.fromCharCode(x.r(f) & 255) : f => cstr(x.r(f)); }
        else if (x.t.k === 'f') s = f => fmtF(x.r(f), d ? d(f) : 2); else if (x.t.ch) s = f => String.fromCharCode(x.r(f) & 255);
        else if (x.t.k === 'i') s = f => { const v = x.r(f), b = d ? d(f) : 10; return b === 10 ? String(v) : (v >>> 0).toString(b).toUpperCase(); };
        else if (x.t.k === 'arr') s = f => cstr({ a: x.r(f), o: 0 }); else s = f => cstr(x.r(f));
        return { t: UINT, r: f => { const q = nl ? s(f) + '\n' : s(f); host.serial(r(f), q, line); return q.length; }, line, w: w + 5 };
      }
      if (nm === 'printf') { const p = a.map(x => x.r), k = a.map(x => x.t); return { t: INT, r: f => { const s = sprintf(p.map((q, i) => { const v = q(f); return k[i].k === 'arr' ? cstr({ a: v, o: 0 }) : v; })); host.serial(r(f), s, line); return s.length; }, line, w: w + 60 }; }
    }
    const R = a.map(x => { const q = x.r; return x.t.k === 'arr' ? f => ({ a: q(f), o: 0 }) : q; }), names = e.a.map((x, i) => pinName(x, a[i]));
    const rt = /^(readString|readStringUntil)$/.test(nm) ? TS : cls === 'EEPROM' && nm === 'read' ? TU8 : /^(readLine|readLineBlack|readLineWhite)$/.test(nm) ? (cls === 'QTRSensors' ? UINT : UINT) : /^get(Kp|Ki|Kd)$/.test(nm) ? TF : TI32;
    return { t: rt, r: f => host.method(r(f), nm, R.map(q => q(f)), names, line, F.o.n || (F.o.a && F.o.a.n) || '') ?? (rt === TS ? '' : 0), line, w: w + 2 };
  }
  function strMethod(e, F, r, line) {
    const a = e.a.map(x => ex(x)), A = i => a[i] ? a[i].r : () => undefined, S = i => cv(a[i], TS), n = F.n;
    const mk = (t, g) => ({ t, r: g, line, w: 15 });
    switch (n) {
      case 'length': return mk(UINT, f => r(f).length); case 'toInt': return mk(TI32, f => parseInt(r(f)) || 0); case 'toFloat': return mk(TF, f => parseFloat(r(f)) || 0);
      case 'charAt': return mk(TCHAR, f => r(f).charCodeAt(A(0)(f)) || 0); case 'substring': return mk(TS, f => r(f).substring(A(0)(f), A(1)(f)));
      case 'indexOf': { const s = S(0); return mk(INT, f => r(f).indexOf(s(f))); } case 'equals': { const s = S(0); return mk(TBOOL, f => +(r(f) === s(f))); }
      case 'startsWith': { const s = S(0); return mk(TBOOL, f => +r(f).startsWith(s(f))); } case 'c_str': return mk(TCS, r);
      case 'trim': case 'toUpperCase': case 'toLowerCase': { const l = lval(F.o); return mk(TV, modify(l, v => v[n]())); }
    }
    throw new CErr("String." + n + "() is not supported", line);
  }
  function sprintf(v) { let i = 1; return cstr(v[0]).replace(/%([-0 +]*)(\d*)(?:\.(\d+))?l*([diufscxX%])/g, (_, fl, w, p, c) => { if (c === '%') return '%'; let x = v[i++], s = c === 'f' ? fmtF(x, p ? +p : 6) : c === 's' ? cstr(x) : c === 'c' ? String.fromCharCode(x) : c === 'x' ? (x >>> 0).toString(16) : c === 'X' ? (x >>> 0).toString(16).toUpperCase() : String(Math.trunc(x)); w = +w || 0; return fl.includes('-') ? s.padEnd(w) : s.padStart(w, fl.includes('0') ? '0' : ' '); }); }

  const M1 = (g, c) => ({ n: 1, f: g, c });
  const BI = {
    pinMode: 2, digitalWrite: 2, digitalRead: 1, analogWrite: 2, analogRead: 1, delay: 1, delayMicroseconds: 1, millis: 0, micros: 0, map: 5, constrain: 3, abs: 1, min: 2, max: 2, sq: 1, pow: 2, random: 1, randomSeed: 1, tone: 2, noTone: 1, pulseIn: 2, attachInterrupt: 3, detachInterrupt: 1, digitalPinToInterrupt: 1, interrupts: 0, noInterrupts: 0, cli: 0, sei: 0, bitRead: 2, bitWrite: 3, bitSet: 2, bitClear: 2, bit: 1, lowByte: 1, highByte: 1, ledcSetup: 3, ledcAttachPin: 2, ledcAttach: 3, ledcWrite: 2, analogReadResolution: 1, analogWriteResolution: 1, analogWriteFrequency: 1, analogSetAttenuation: 1, analogReference: 1, analogWriteFreq: 1, analogWriteRange: 1, yield: 0, exit: 1, sprintf: 2, snprintf: 3, _delay_ms: 1, _delay_us: 1, memset: 3, memcpy: 3, F: 1, isnan: 1, wdt_enable: 1, wdt_reset: 0, shiftOut: 4, dtostrf: 4, atoi: 1, strcmp: 2, strlen: 1, pgm_read_byte: 1, pgm_read_word: 1, _BV: 1
  };
  const MATH = { sqrt: [Math.sqrt, 40], sin: [Math.sin, 110], cos: [Math.cos, 110], tan: [Math.tan, 150], atan: [Math.atan, 150], asin: [Math.asin, 150], acos: [Math.acos, 150], exp: [Math.exp, 160], log: [Math.log, 160], log10: [Math.log10, 170], fabs: [Math.abs, 1], fabsf: [Math.abs, 1], floor: [Math.floor, 10], ceil: [Math.ceil, 10], radians: [v => v * Math.PI / 180, 10], degrees: [v => v * 180 / Math.PI, 10], sqrtf: [Math.sqrt, 40] };
  function builtin(n, e, line) {
    const raw = e.a, A = () => raw.map(ex);
    const nargs = c => { if (raw.length < c) throw new CErr(n + '() needs ' + c + ' values but got ' + raw.length, line); };
    if (MATH[n]) { nargs(1); const a = ex(raw[0]), x = cv(a, TF), g = MATH[n][0]; return { t: TF, r: f => Math.fround(g(x(f))), line, w: a.w + MATH[n][1] * spd }; }
    if (n === 'round' || n === 'lround') { const a = ex(raw[0]), x = a.r; return { t: TI32, r: f => { const v = x(f); return toI32(v >= 0 ? v + .5 : v - .5); }, line, w: a.w + 10 * spd }; }
    if (n === 'atan2' || n === 'fmod' || n === 'pow' || n === 'powf' || n === 'hypot') { nargs(2); const a = A(), x = cv(a[0], TF), y = cv(a[1], TF), g = { atan2: Math.atan2, fmod: (p, q) => p % q, pow: Math.pow, powf: Math.pow, hypot: Math.hypot }[n]; return { t: TF, r: f => Math.fround(g(x(f), y(f))), line, w: a[0].w + a[1].w + 200 * spd }; }
    if (stm && /^(__)?(HAL|LL|NVIC)_\w+$/.test(n)) { const a = A().map(x => x.r); return { t: n === '__HAL_RCC_GET_FLAG' ? TBOOL : TI32, r: f => { const v = a.map(q => q(f)); if (n === 'HAL_FLASHEx_Erase') host.flash = null; if (n === 'HAL_FLASH_Program') (host.flash = host.flash || []).push(v[2]); return n === '__HAL_RCC_GET_FLAG' ? 1 : 0; }, line, w: n === 'HAL_FLASH_Program' ? 50 : n === 'HAL_FLASHEx_Erase' ? 20000 : 1 }; }
    if (n === 'memcmp') { nargs(3); const a = A(), p = a[0].r, q = a[1].r, L = (x, t) => typeof x === 'number' ? host.flash || [] : leaves(t.k === 'arr' ? x : Array.isArray(x.a[x.o]) ? x.a[x.o] : x.a.slice(x.o)); return { t: INT, r: f => { const x = L(p(f), a[0].t), y = L(q(f), a[1].t); for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return 1; return x.length ? 0 : 1; }, line, w: 20 }; }
    if (!(n in BI)) return null;
    if (n !== 'random' && n !== 'exit') nargs(BI[n] === 5 ? 5 : Math.min(BI[n], n === 'ledcSetup' ? 3 : BI[n]));
    const a = A(), w = a.reduce((s, x) => s + x.w, 0), i = k => cv(a[k], TI32, true), Z = (t, r, c) => ({ t, r, line, w: w + c }), nm = raw[0] ? pinName(raw[0], a[0]) : '';
    switch (n) {
      case 'pinMode': { const p = i(0), m = i(1); return Z(TV, f => { host.pinMode(p(f), m(f), nm, line); return 0; }, io); }
      case 'digitalWrite': { const p = i(0), v = i(1); return Z(TV, f => { host.digitalWrite(p(f), v(f) ? 1 : 0, nm, line); return 0; }, io); }
      case 'digitalRead': { const p = i(0); return Z(INT, f => host.digitalRead(p(f), nm, line), io); }
      case 'analogWrite': { const p = i(0), v = cv(a[1], INT); return Z(TV, f => { host.analogWrite(p(f), v(f), nm, line); return 0; }, stm ? 3 : 7 * spd); }
      case 'analogRead': { const p = i(0); return Z(INT, f => { tick(stm ? 18 : esp ? 10 : 112); return host.analogRead(p(f), nm, line); }, 0); }
      case 'delay': case '_delay_ms': { const p = i(0); return Z(TV, f => { const d = p(f); host.delay(d * 1000, line); tick(Math.max(0, d) * 1000); return 0; }, 1); }
      case 'delayMicroseconds': case '_delay_us': { const p = i(0); return Z(TV, f => { tick(Math.max(0, p(f))); return 0; }, 1); }
      case 'millis': return Z(TU32, () => Math.floor(X.t / 1000), 1.5 * spd);
      case 'micros': return Z(TU32, () => esp ? Math.floor(X.t) : Math.floor(X.t / 4) * 4, 3 * spd);
      case 'map': { const v = i(0), p = i(1), q = i(2), s = i(3), t = i(4); return Z(TI32, f => { const x = v(f), a0 = p(f), a1 = q(f), b0 = s(f), b1 = t(f); if (a1 === a0) { rep('divzero', line, 'map()'); return -1; } return (Math.trunc((x - a0) * (b1 - b0) / (a1 - a0)) + b0) | 0; }, 42 * spd); }
      case 'constrain': { const t = common(common(a[0].t, a[1].t), a[2].t), x = cv(a[0], t), l = cv(a[1], t), h = cv(a[2], t); return Z(t, f => { const v = x(f), p = l(f), q = h(f); return v < p ? p : v > q ? q : v; }, t.k === 'f' ? 8 * spd : .6 * spd); }
      case 'abs': { const t = promote(a[0].t), x = a[0].r, wr = t.k === 'f' ? v => v : wrapFn(t); return Z(t, f => wr(Math.abs(x(f))), .4); }
      case 'min': case 'max': { const t = common(a[0].t, a[1].t), x = cv(a[0], t), y = cv(a[1], t); return Z(t, n === 'min' ? f => { const p = x(f), q = y(f); return p < q ? p : q; } : f => { const p = x(f), q = y(f); return p > q ? p : q; }, .5); }
      case 'sq': { const m = arith('*', a[0], a[0], line); return m; }
      case 'random': { const x = a[0] ? i(0) : () => 0, y = a[1] ? i(1) : null; return Z(TI32, f => { const p = x(f), q = y ? y(f) : 0; return y ? p + Math.floor(host.rnd() * Math.max(1, q - p)) : Math.floor(host.rnd() * Math.max(1, p)); }, 50 * spd); }
      case 'tone': { const p = i(0); return Z(TV, f => { host.tone(p(f), line); return 0; }, 10); }
      case 'pulseIn': { const p = i(0); return Z(TU32, f => { const v = host.pulseIn(p(f), line); tick(v || 2000); return v; }, 2); }
      case 'attachInterrupt': return Z(TV, () => { rep('interrupt', line); return 0; }, 1);
      case 'digitalPinToInterrupt': return Z(INT, i(0), .1);
      case 'bitRead': { const x = i(0), b = i(1); return Z(INT, f => (x(f) >> b(f)) & 1, .5); }
      case 'bit': case '_BV': { const b = i(0); return Z(TI32, f => 1 << b(f), .5); }
      case 'bitWrite': case 'bitSet': case 'bitClear': { const l = lval(raw[0]), b = i(1), v = n === 'bitWrite' ? i(2) : n === 'bitSet' ? () => 1 : () => 0; return Z(TV, modify(l, (o, f) => v(f) ? o | (1 << b(f)) : o & ~(1 << b(f))), .8); }
      case 'lowByte': { const x = i(0); return Z(TU8, f => x(f) & 255, .2); } case 'highByte': { const x = i(0); return Z(TU8, f => (x(f) >> 8) & 255, .2); }
      case 'ledcSetup': { const c = i(0), b = i(2); return Z(TV, f => { host.ledcSetup(c(f), b(f)); return 0; }, 2); }
      case 'ledcAttachPin': { const p = i(0), c = i(1); return Z(TV, f => { host.ledcAttach(p(f), c(f), nm, line); return 0; }, 2); }
      case 'ledcAttach': { const p = i(0), b = i(2); return Z(TBOOL, f => { host.ledcAttachNew(p(f), b(f), nm, line); return 1; }, 2); }
      case 'ledcWrite': { const c = i(0), v = i(1); return Z(TV, f => { host.ledcWrite(c(f), v(f), line); return 0; }, 1); }
      case 'analogWriteResolution': { const b = i(0); return Z(TV, f => { host.awBits = b(f); return 0; }, 1); }
      case 'analogReadResolution': { const b = i(0); return Z(TV, f => { host.adcBits = b(f); return 0; }, 1); }
      case 'exit': return Z(TV, () => { throw new Stop('exit'); }, 1);
      case 'F': return a[0]; case 'isnan': { const x = a[0].r; return Z(TBOOL, f => +(x(f) !== x(f)), 1); }
      case 'atoi': return Z(INT, f => parseInt(cstr(a[0].r(f))) || 0, 10); case 'strlen': return Z(UINT, f => cstr(a[0].r(f)).length, 5);
      case 'strcmp': return Z(INT, f => { const p = cstr(a[0].t.k === 'arr' ? { a: a[0].r(f), o: 0 } : a[0].r(f)), q = cstr(a[1].t.k === 'arr' ? { a: a[1].r(f), o: 0 } : a[1].r(f)); return p === q ? 0 : p < q ? -1 : 1; }, 10);
      case 'pgm_read_byte': case 'pgm_read_word': return Z(INT, f => { const p = a[0].r(f); return p.a ? p.a[p.o] : p; }, 1);
      case 'memset': { const p = cv(a[0], { k: 'ptr', e: TU8 }), v = i(1); return Z(TV, f => { const q = p(f); q.a.fill(v(f)); return 0; }, 5); }
      case 'memcpy': { const p = a[0].t.k === 'arr' ? cv(a[0], { k: 'ptr', e: a[0].t.e }) : a[0].r, q = a[1].t.k === 'arr' ? cv(a[1], { k: 'ptr', e: a[1].t.e }) : a[1].r, nb = i(2), es = a[0].t.e ? sizeOf(a[0].t.e) || 1 : 1; return Z(TV, f => { const d = p(f), s = q(f), n = nb(f), src = typeof s === 'number' ? host.flash : leaves(Array.isArray(s.a[s.o]) ? s.a[s.o] : s.a.slice(s.o)), at = k => src ? src[k] ?? 0 : 65535; if (Array.isArray(d.a[d.o])) setLeaves(d.a[d.o], at); else for (let j = 0; j < Math.min(n / es, d.a.length - d.o); j++) d.a[d.o + j] = at(j); return 0; }, 10); }
      case 'sprintf': case 'snprintf': { const k = n === 'sprintf' ? 1 : 2, d = cv(a[0], { k: 'ptr', e: TCHAR }), R = a.slice(k).map(x => x.t.k === 'arr' ? f => ({ a: x.r(f), o: 0 }) : x.r); return Z(INT, f => { const s = sprintf(R.map(q => q(f))), p = d(f); for (let j = 0; j <= s.length && p.o + j < p.a.length; j++) p.a[p.o + j] = s.charCodeAt(j) || 0; return s.length; }, 80); }
    }
    const R = a.map(x => x.r); return Z(TV, f => { for (const q of R) q(f); return 0; }, 1);
  }

  /* initialisers */
  function fixDims(t, init) {
    if (t.k !== 'arr') return t;
    const e = fixDims(t.e, init && init.k === 'list' ? init.e[0] : null); let n = t.n;
    if (t.ne) { const c = ex(t.ne); n = c.c !== undefined ? c.c : constVal(t.ne); if (n === undefined) throw new CErr('The array size must be a constant number', t.ne.line); }
    else if (n < 0) n = init ? (init.k === 'list' ? init.e.length : init.k === 'str' ? init.v.length + 1 : -1) : -1;
    if (n < 0) throw new CErr("The array has no size", (init && init.line) || 0, 'Example: int s[5];');
    return { k: 'arr', e, n };
  }
  function constVal(e) { // const int N = 5; int a[N];
    if (e.k === 'num') return e.v;
    if (e.k === 'id') { const v = lookup(e.n); if (v && v.cst) return v.c; if (v && v.cv !== undefined) return v.cv; return CONST[e.n]; }
    if (e.k === 'bin') { const a = constVal(e.a), b = constVal(e.b); if (a === undefined || b === undefined) return; return { '+': a + b, '-': a - b, '*': a * b, '/': Math.trunc(a / b) }[e.op]; }
    if (e.k === 'sizeof') return ex(e).c;
  }
  function zero(t) { switch (t.k) { case 'arr': { const m = zero(t.e), n = t.n; return () => { const a = new Array(n); for (let i = 0; i < n; i++) a[i] = m(); return a; }; } case 'st': { const m = t.f.map(x => { x.t = fixDims(x.t, x.init); return x.init ? maker(x.t, x.init, 0) : zero(x.t); }); return () => m.map(q => q([])); } case 'str': return () => ''; case 'obj': { const c = t.cls; return () => host.make(c, [], []); } case 'cs': return () => ''; default: return () => 0; } }
  function maker(t, init, line, args) {
    if (t.k === 'obj') {
      const A = (args || (init && init.k === 'list' ? init.e : init ? (init.k === 'call' || init.k === 'cast' ? init.a || [init.e] : []) : [])); const c = t.cls;
      const a = A.map(ex), names = A.map((x, i) => pinName(x, a[i])), R = a.map(x => x.t.k === 'arr' ? f => ({ a: x.r(f), o: 0 }) : x.r); return f => host.make(c, R.map(q => q(f)), names, line);
    }
    if (t.k === 'arr') {
      if (!init) return zero(t);
      if (init.k === 'str') { const s = chars(init.v), n = t.n; return () => { const a = s.slice(0, n); while (a.length < n) a.push(0); return a; }; }
      if (init.k !== 'list') throw new CErr('Initialise the array with { }', line);
      if (init.e.length > t.n) throw new CErr('Array size is ' + t.n + ' but ' + init.e.length + ' values are given', line, 'Raise the size to ' + init.e.length + '.');
      const m = init.e.map(x => maker(t.e, x, line)), z = zero(t.e), n = t.n; return f => { const a = new Array(n); for (let i = 0; i < n; i++) a[i] = i < m.length ? m[i](f) : z(); return a; };
    }
    if (t.k === 'st') {
      if (init && init.k === 'list') { const z = zero(t), m = init.e.map((x, i) => maker(t.f[i].t, x, line)); return f => { const a = z(); m.forEach((q, i) => a[i] = q(f)); return a; }; }
      if (init) return cv(ex(init), t);
      const z = zero(t); if (t.ctor && (args || !t.ctor.params.length)) {
        const c = getMethod(t, t.ctor); let self; const k = callFn({ get params() { return c.params; }, get n() { return c.n; }, ret: TV, name: t.n, get body() { return c.body; }, set last(v) { } }, args || [], line, () => self); return f => { const a = z(); self = a; k.r(f); return a; };
      }
      return () => z();
    }
    if (args) init = args[0];
    if (!init) return zero(t);
    if (init.k === 'list') { if (!init.e.length) return zero(t); init = init.e[0]; if (init.k === 'list') throw new CErr('Too many { }', line); }
    return cv(ex(init), t);
  }

  /* statements: closures returning 0 normal, 1 break, 2 continue, 3 return */
  function decl(d, line) {
    if (d.k === 'enum') { let v = -1; for (const it of d.items) { v = it.e ? constVal(it.e) ?? v + 1 : v + 1; (fn ? scope.v : globals).set(it.n, { cst: true, c: v, t: INT }); } return null; }
    if (d.k === 'struct') { for (const x of d.T.f) x.t = fixDims(x.t, x.init); return null; }
    let t = fixDims(d.t, d.init);
    if (t.k === 'v') throw new CErr("'" + d.n + "' cannot be void", d.line);
    let mk = null, ini = null;
    if (t.k === 'auto') { ini = ex(d.init); t = ini.t; }
    if (t.k === 'ref') { const l = lval(d.init); const v = declare(d.n, t, d.line), s = v.s; const ref = l.k === 'G' ? () => ({ a: G, o: l.s }) : l.k === 'L' ? f => ({ a: f, o: l.s }) : f => { const a = l.loc(f); return { a, o: LI }; }; if (v.g) { gInit.push(() => G[s] = ref([])); return null; } return { r: f => { f[s] = ref(f); }, w: .3 }; }
    const has = d.init || d.args; const selfInit = d.init && uses(d.init, d.n) && fn;
    let v; if (selfInit) { v = declare(d.n, t, d.line); mk = maker(t, d.init, d.line, d.args); } else { mk = has || t.k !== 'i' && t.k !== 'f' && t.k !== 'ptr' || !fn ? maker(t, d.init, d.line, d.args) : null; }
    const cst = (d.cn || !fn) && d.init && t.k === 'i' ? constVal(d.init) : undefined;
    if (d.st && fn) { const sv = { g: true, s: G.length, t, n: d.n, line: d.line, fn: fn.name }; G.push(undefined); scope.v.set(d.n, sv); statics.push(sv); gInit.push(() => G[sv.s] = mk ? mk([]) : zero(t)()); return null; }
    v = v || declare(d.n, t, d.line); v.cn = d.cn; if (d.cn && cst !== undefined) v.cv = cst;
    const s = v.s;
    if (v.g) { gInit.push(() => { X.line = d.line; G[s] = mk([]); }); return null; }
    const w = d.init && isNum(t) ? ex(d.init).w + .2 : .2;
    return mk ? { r: f => { f[s] = mk(f); }, w } : { r: f => { f[s] = undefined; }, w: 0 };
  }
  const uses = (n, name) => { if (!n || typeof n !== 'object') return false; if (n.k === 'id' && n.n === name) return true; for (const k in n) if (k !== 't' && typeof n[k] === 'object' && uses(n[k], name)) return true; return false; };
  const seq = L => {
    const n = L.length; if (n === 0) return () => 0; if (n === 1) return L[0]; if (n === 2) { const [a, b] = L; return f => a(f) || b(f); } if (n === 3) { const [a, b, c] = L; return f => a(f) || b(f) || c(f); }
    return f => { for (let i = 0; i < n; i++) { const c = L[i](f); if (c) return c; } return 0; };
  };
  function st(s) {
    const line = s.line;
    switch (s.k) {
      case 'nop': return () => 0;
      case 'blk': { push(); const L = []; for (const x of s.b) { const c = st(x); if (c) L.push(c); } pop(); return seq(L); }
      case 'decl': { const L = s.d.map(d => decl(d, line)).filter(Boolean); if (!L.length) return null; const w = L.reduce((a, x) => a + x.w, 0), R = L.map(x => x.r); if (R.length === 1) { const r = R[0]; return f => { X.line = line; r(f); if ((X.t += w) >= X.next) X.step(); return 0; }; } return f => { X.line = line; for (const r of R) r(f); if ((X.t += w) >= X.next) X.step(); return 0; }; }
      case 'ex': { const e = ex(s.e), r = e.r, w = e.w; return f => { X.line = line; r(f); if ((X.t += w) >= X.next) X.step(); return 0; }; }
      case 'if': { const ce = ex(s.c), c = cv(ce, TBOOL, true), w = ce.w + .15; push(); const a = st(s.a) || (() => 0); pop(); push(); const b = s.b ? st(s.b) || (() => 0) : null; pop(); return b ? f => { X.line = line; const v = c(f); if ((X.t += w) >= X.next) X.step(); return v ? a(f) : b(f); } : f => { X.line = line; const v = c(f); if ((X.t += w) >= X.next) X.step(); return v ? a(f) : 0; }; }
      case 'while': case 'do': { const ce = ex(s.c), c = cv(ce, TBOOL, true), w = ce.w + .3; push(); const a = st(s.a) || (() => 0); pop(); const dw = s.k === 'do'; return f => { let first = dw; for (;;) { X.line = line; if ((X.t += w) >= X.next) X.step(); if (!first && !c(f)) return 0; first = false; const k = a(f); if (k === 1) return 0; if (k === 3) return 3; } }; }
      case 'for': {
        push(); const i = s.i ? st(s.i) : null, ce = s.c ? ex(s.c) : null, c = ce ? cv(ce, TBOOL, true) : () => 1, ue = s.u ? ex(s.u) : null, u = ue ? ue.r : null, w = (ce ? ce.w : 0) + (ue ? ue.w : 0) + .3; push(); const a = st(s.a) || (() => 0); pop(); pop();
        return f => { X.line = line; if (i) i(f); while (c(f)) { const k = a(f); if (k === 1) break; if (k === 3) return 3; X.line = line; if (u) u(f); if ((X.t += w) >= X.next) X.step(); } return 0; };
      }
      case 'range': { push(); const e = ex(s.e), t = s.t.k === 'auto' ? e.t.e : s.t.k === 'ref' ? (s.t.e.k === 'auto' ? e.t.e : s.t.e) : s.t; const v = declare(s.n, t, line), a = st(s.a) || (() => 0); pop(); const sl = v.s, r = e.r; return f => { for (const x of r(f)) { f[sl] = x; const k = a(f); if (k === 1) break; if (k === 3) return 3; tick(.4); } return 0; }; }
      case 'switch': { const e = ex(s.e), r = e.r; const cs = s.cases.map(c => { const k = ex(c.e); return { v: k.c !== undefined ? k.c : constVal(c.e), at: c.at }; }); push(); const L = s.b.map(x => st(x) || (() => 0)); pop(); const m = new Map(cs.map(c => [c.v, c.at])), d = s.def, n = L.length, w = e.w + 1; return f => { X.line = line; const v = r(f); if ((X.t += w) >= X.next) X.step(); let i = m.has(v) ? m.get(v) : d; if (i < 0) return 0; for (; i < n; i++) { const k = L[i](f); if (k === 1) return 0; if (k) return k; } return 0; }; }
      case 'ret': { if (!s.e) { return () => 3; } const e = ex(s.e); if (fn.ret.k === 'ref') { const l = lval(s.e); if (!l || l.ro) throw new CErr('Invalid reference return', line); const g = refOf(l); return f => { X.rv = g(f); return 3; }; } if (fn.ret.k === 'v') { const r = e.r; return f => { r(f); return 3; }; } const r = cv(e, fn.ret), w = e.w; return f => { X.line = line; const v = r(f); if ((X.t += w) >= X.next) X.step(); X.rv = v; return 3; }; }
      case 'brk': return () => 1; case 'cont': return () => 2;
    }
    throw new CErr('Statement not understood', line);
  }
  // seq() must treat 'continue' (2) as end of body only; loops above ignore 2, which is right.

  const queue = [];
  const mkFn = (d, self) => ({ name: d.name, ret: d.ret, params: d.params, ast: d, line: d.line, n: 0, body: null, locals: [], self: self || null, last: null });
  function compileFn(c) {
    fn = c; scope = null; push(); if (c.self) c.n = 1;
    for (const p of c.params) { declare(p.n || '_' + c.n, p.t, c.line); }
    c.locals = c.locals.filter(v => v.t.k !== 'ref'); push();
    const pre = (c.ast.inits || []).map(i => { const k = c.self.f.findIndex(x => x.n === i.n); const v = maker(c.self.f[k].t, i.e, c.line); return f => { f[0][k] = v(f); return 0; }; });
    const L = pre.concat(c.ast.body.b.map(st).filter(Boolean)); pop(); pop(); c.body = seq(L); fn = null; scope = null;
  }
  // pass 1: signatures
  for (const d of ast) if (d.k === 'fn') { const l = funcs.get(d.name) || []; if (l.some(x => x.params.length === d.params.length && x.params.every((p, i) => p.t.k === d.params[i].t.k))) throw new CErr("'" + d.name + "()' is declared twice", d.line, 'Remove one of them.'); l.push(mkFn(d)); funcs.set(d.name, l); }
  for (const d of ast) if (d.k === 'proto' && !funcs.has(d.name)) info.lints.push({ id: 'protoonly', line: d.line, a: d.name });
  for (const d of ast) if (d.k === 'var' || d.k === 'enum' || d.k === 'struct') decl(d, d.line);
  for (const l of funcs.values()) for (const c of l) compileFn(c);
  while (queue.length) compileFn(queue.shift());
  if (!funcs.has('setup')) throw new CErr('setup() is missing', 1, 'Add void setup() { }.');
  if (!funcs.has('loop')) throw new CErr('loop() is missing', 1, 'Add void loop() { }.');
  // user variables that can be watched
  const watch = [];
  const scalar = v => v.t.k === 'i' || v.t.k === 'f';
  for (const v of globals.values()) if (!v.cst && scalar(v) && !v.cn) watch.push({ n: v.n, get: () => G[v.s], line: v.line });
  for (const v of statics) if (scalar(v)) watch.push({ n: v.n, get: () => G[v.s], line: v.line });
  const seen = new Set(watch.map(w => w.n));
  for (const l of funcs.values()) for (const c of l) for (const v of c.locals) if (scalar(v) && v.n.length > 1 && !v.cn && !seen.has(v.n)) { seen.add(v.n); watch.push({ n: v.n, get: () => c.last ? c.last[v.s] : undefined, line: v.line, local: c.name }); }
  const run = name => { const c = funcs.get(name)[0], g = new Array(c.n); c.last = g; X.rv = undefined; X.depth = 0; c.body(g); };
  return { X, tick, info, watch, esp, init: () => gInit.forEach(g => g()), run, funcs: [...funcs.keys()] };
}
root.ArduinoEngine = { compile, CErr, Stop };
})(typeof self !== 'undefined' ? self : globalThis);
if (typeof module !== 'undefined') module.exports = (typeof self !== 'undefined' ? self : globalThis).ArduinoEngine;

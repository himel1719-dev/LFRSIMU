/* Automatic repair: each function takes the source and returns the repaired source, or null when it does not apply.
   Nothing is kept unless the simulator confirms it (see autofix in app.js). */
(function (root) {
'use strict';
const L = s => s.split('\n'), J = a => a.join('\n');
const code = l => l.replace(/\/\/.*$/, ''), line = (s, n, f) => { const a = L(s); if (!a[n - 1]) return null; const r = f(a[n - 1]); if (r === null || r === undefined || r === a[n - 1]) return null; a[n - 1] = r; return J(a); };
const X = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const args = (s, i) => { let d = 0, st = i + 1; const out = []; for (let k = i; k < s.length; k++) { const c = s[k]; if ('([{'.includes(c)) d++; else if (')]}'.includes(c)) { if (--d === 0) { out.push([st, k]); return { a: out, end: k }; } } else if (c === ',' && d === 1) { out.push([st, k]); st = k + 1; } } return null; };
const retype = (s, v, to) => { const re = new RegExp('^(\\s*(?:static\\s+|volatile\\s+)*)(unsigned int|uint16_t|int16_t|int|byte|uint8_t|int8_t|char)(\\s+(?:[^;(]*[,\\s])?' + X(v) + '\\b[^(]*;)', 'm'); return re.test(s) ? s.replace(re, (_, a, b, c) => a + to + c) : null; };
const assigned = l => { const m = /(\w+)\s*(?:[-+*/]?=(?!=)|\+\+|--)/.exec(code(l)); return m && m[1]; };

const compile = (s, e) => {
  if (/semicolon/.test(e.msg)) return line(s, e.line, l => { const m = /^(.*?)(\s*(?:\/\/.*|\/\*.*)?)$/.exec(l); return m[1].replace(/\s+$/, '') + ';' + m[2]; });
  if (/Smart quote/.test(e.msg)) return s.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  const bad = /^'(\w+)/.exec(e.msg), good = /mean '(\w+)'/.exec(e.hint || ''); if (bad && good && bad[1] !== good[1]) return line(s, e.line, l => l.replace(new RegExp('\\b' + X(bad[1]) + '\\b', 'g'), good[1]));
  if (/declared twice/.test(e.msg) && bad) return line(s, e.line, l => l.replace(/^(\s*)(?:const\s+|static\s+)*(?:unsigned\s+)?(?:int|float|long|bool|byte|double|uint\w+)\s+(?=\w+\s*=)/, '$1'));
  return null;
};
const P = {
  pwm: (s, f) => line(s, f.line, l => { let o = l, i = 0, ch = false; while ((i = o.indexOf('analogWrite', i)) >= 0) { const p = o.indexOf('(', i), r = args(o, p); if (!r || r.a.length < 2) break; const [u, v] = r.a[1], e = o.slice(u, v).trim(); if (!/^(\d+|constrain\(.*\))$/.test(e)) { const w = ' constrain(' + e + ', 0, 255)'; o = o.slice(0, u) + w + o.slice(v); ch = true; i = u + w.length; } else i = v; } return ch ? o : null; }),
  oob: (s, f) => { const a = L(s); for (let k = f.line - 1; k >= Math.max(0, f.line - 12); k--) if (/for\s*\(.*<=/.test(a[k])) { a[k] = a[k].replace('<=', '<'); return J(a); } return null; },
  uninit: (s, f) => { const v = (/^'(\w+)'/.exec(f.title) || [])[1]; if (!v) return null; const a = L(s), re = new RegExp('^(\\s*(?:const\\s+)?(?:unsigned\\s+)?(?:int|long|float|double|byte|bool|boolean|char|u?int\\d+_t)\\s+(?:[^;(]*,\\s*)?)' + X(v) + '\\s*(?=[,;])'); for (let k = f.line - 1; k >= 0; k--) if (re.test(a[k])) { a[k] = a[k].replace(re, (_, p) => p + v + ' = 0'); return J(a); } return null; },
  divzero: (s, f) => line(s, f.line, l => { const m = /^(\s*)(\w+(?:\[\w+\])?)\s*=\s*([^;]*?)\/\s*(\w+)\s*;(.*)$/.exec(l); if (m && !/^\d/.test(m[4])) return m[1] + 'if (' + m[4] + ' != 0) ' + m[2] + ' = ' + m[3] + '/ ' + m[4] + ';' + m[5]; const d = /^(.*=\s*)([^;=]*?)\/\s*([A-Za-z_]\w*)\s*;(.*)$/.exec(l); return d ? d[1] + '(' + d[3] + ' != 0) ? ' + d[2] + '/ ' + d[3] + ' : 0;' + d[4] : null; }),
  overflow: (s, f) => { const l = L(s)[f.line - 1] || '', v = assigned(l); return (v && retype(s, v, 'long')) || line(s, f.line, z => z.replace(/=\s*([^=;][^;]*);/, '= (long)$1;')); },
  narrow: (s, f) => { const v = assigned(L(s)[f.line - 1] || ''); return v ? retype(s, v, 'int') || retype(s, v, 'long') : null; },
  nomode: (s, f) => { const m = /\((\w+)\)$/.exec(f.title); if (!m) return null; return s.replace(/(void\s+setup\s*\(\s*(?:void)?\s*\)\s*\{)/, '$1\n  pinMode(' + m[1] + ', OUTPUT);'); },
  nocal: s => { const o = (/(\w+)\.(?:readLine|readCalibrated)/.exec(s) || [])[1], a = /void\s+loop\s*\(/.exec(s); if (!o || !a) return null; const e = s.lastIndexOf('}', a.index); return s.slice(0, e) + '  for (int i = 0; i < 200; i++) { ' + o + '.calibrate(); delay(5); }\n' + s.slice(e); },
  asgcond: (s, f) => line(s, f.line, l => l.replace(/((?:if|while)\s*\(.*?[^=!<>+\-*\/&|^%])=(?!=)/, '$1==')),
  ifsemi: (s, f) => line(s, f.line, l => { const p = l.search(/\bif\s*\(/); const r = args(l, l.indexOf('(', p)); return r ? l.slice(0, r.end + 1) + l.slice(r.end + 1).replace(/^\s*;/, '') : null; }),
  forsemi: (s, f) => line(s, f.line, l => { const p = l.search(/\bfor\s*\(/); const r = args(l, l.indexOf('(', p)); return r ? l.slice(0, r.end + 1) + l.slice(r.end + 1).replace(/^\s*;/, '') : null; }),
  eqstmt: (s, f) => line(s, f.line, l => l.replace('==', '=')),
  nocall: (s, f) => { const n = (/^(\w+) is missing/.exec(f.title) || [])[1]; return n && line(s, f.line, l => l.replace(new RegExp('\\b' + n + '\\s*;'), n + '();')); },
  intdiv: (s, f) => line(s, f.line, l => l.replace(/\b(\d+)\s*\/\s*(\d+)\b(?!\.)/, '$1.0 / $2')),
  defsemi: (s, f) => line(s, f.line, l => l.replace(/;\s*((?:\/\/.*)?)$/, ' $1')),
  defeq: (s, f) => line(s, f.line, l => l.replace(/(#\s*define\s+\w+)\s*=\s*/, '$1 ')),
  serial: s => { const t = s.replace(/Serial\.begin\s*\(\s*\d+\s*\)/, 'Serial.begin(115200)'); if (t !== s) return t; const i = s.search(/void\s+loop\s*\(/); if (i < 0) return null; const u = s.slice(0, i) + s.slice(i).replace(/^([ \t]*)((?:Serial\.print(?:ln)?\([^;\n]*\);[ \t]*)+)$/gm, '$1// $2'); return u === s ? null : u; },
  delay: (s, f) => line(s, f.line, l => l.replace(/delay\s*\(\s*(\d+)\s*\)/, (_, n) => +n > 2 ? 'delay(' + (n > 60 ? Math.round(n / 4) : 1) + ')' : _))
};
P.blind = P.delay;
const NAME = { pwm: 'Kept PWM within 0-255', oob: 'Stopped reading past the array', uninit: 'Gave the variable a starting value', divzero: 'Prevented division by zero', overflow: 'Changed int to long', narrow: 'Used a larger type', nomode: 'Added pinMode', nocal: 'Added sensor calibration', asgcond: 'Changed = to ==', ifsemi: 'Removed ; after if', forsemi: 'Removed ; after for', eqstmt: 'Changed == to =', nocall: 'Added () to the function call', intdiv: 'Kept decimals in the division', defsemi: 'Removed ; from #define', defeq: 'Removed = from #define', serial: 'Reduced Serial delay', delay: 'Shortened delay', blind: 'Shortened delay' };

/* sketch-specific edits: [0] small and safe, [1] stronger; used only when every anchor is still in the code exactly once */
const EDITS = [
 [
  [
   "bool     centerHasWhite = false;",
   "bool     centerHasWhite = false;\nint      cornerSide = 0;      // side of the next arm at a sharp corner: 1 = right, 2 = left\nuint32_t cornerTime = 0;"
  ],
  [
   "\n  if (activeSensorsCount > 0) {",
   "\n  // Sharp corner memory: line under the center AND the next arm on one outer edge\n  bool centerOn  = digitalSensors[5] || digitalSensors[6] || digitalSensors[7] || digitalSensors[8];\n  bool leftEdge  = digitalSensors[0] || digitalSensors[1];\n  bool rightEdge = digitalSensors[12] || digitalSensors[13];\n  if (!isInverseMode && centerOn && leftEdge != rightEdge) {\n    cornerSide = leftEdge ? 2 : 1;\n    cornerTime = millis();\n  }\n\n  if (activeSensorsCount > 0) {"
  ],
  [
   "      uint32_t lostStartTime = millis();",
   "      uint32_t lostStartTime = millis();\n      if (cornerSide != 0 && millis() - cornerTime < 500) lastDirection = cornerSide; // turn toward the corner\n      cornerSide = 0;"
  ]
 ],
 [
  [
   "float    weightedPosition = 0.0f;\nint      lastDirection = 1; // 1 = Left, 2 = Right\nbool     isInverseMode = false;\nbool     centerHasWhite = false;",
   "float    weightedPosition = SENSOR_CENTER;\nint      linePosition = 65;     // last clear position of the line\nint      lastDirection = 1; // 1 = Left, 2 = Right\nbool     isInverseMode = false;\nbool     centerHasWhite = false;\nuint32_t inverseSince = 0;    // when the inverse pattern started (0 = not seen)\nint      cornerSide = 0;      // side of the next arm at a sharp corner: 1 = right, 2 = left\nuint32_t cornerTime = 0;"
  ],
  [
   "      isInverseMode = true;",
   "      // A sharp corner looks like this for a moment, so wait before switching\n      if (inverseSince == 0) inverseSince = millis();\n      if (millis() - inverseSince >= 25) { isInverseMode = true; inverseSince = 0; }\n    } else {\n      inverseSince = 0;"
  ],
  [
   "\n  for (int i = 0; i < NUM_SENSORS; i++) {\n    // Invert sensor readings when on a white-line / black-surface section\n    digitalSensors[i] = isInverseMode ? (1 - rawBlackSensors[i]) : rawBlackSensors[i];\n\n    if (digitalSensors[i]) {\n      activeSensorsCount++;\n      weightedSum += (i * 10);\n    }\n  }\n\n  if (activeSensorsCount > 0) {\n    weightedPosition = (float)weightedSum / activeSensorsCount;\n  }",
   "  int  groups = 0;\n  int  groupCount = 0;\n  int  bestGap = 9999;\n  int  runStart = -1;\n\n  for (int i = 0; i < NUM_SENSORS; i++) {\n    // Invert sensor readings when on a white-line / black-surface section\n    digitalSensors[i] = isInverseMode ? (1 - rawBlackSensors[i]) : rawBlackSensors[i];\n    if (digitalSensors[i]) activeSensorsCount++;\n  }\n\n  // Two lines under the array (sharp corner): follow only the one nearest to the last position\n  for (int i = 0; i <= NUM_SENSORS; i++) {\n    bool on = (i < NUM_SENSORS) && digitalSensors[i];\n    if (on && runStart < 0) runStart = i;\n    if (!on && runStart >= 0) {\n      int middle = (runStart + i - 1) * 5;\n      groups++;\n      int gap = 0;                                   // distance from the last position to this group\n      if (linePosition < runStart * 10) gap = runStart * 10 - linePosition;\n      else if (linePosition > (i - 1) * 10) gap = linePosition - (i - 1) * 10;\n      if (gap < bestGap) {\n        bestGap = gap;\n        groupCount = i - runStart;\n        weightedSum = (long)middle * groupCount;\n      }\n      runStart = -1;\n    }\n  }\n  if (groups > 1 && bestGap > 4) groupCount = 0;    // last position is between two groups (inverse edge): hold\n\n  // Sharp corner memory: line under the center AND the next arm on one outer edge\n  bool centerOn  = digitalSensors[5] || digitalSensors[6] || digitalSensors[7] || digitalSensors[8];\n  bool leftEdge  = digitalSensors[0] || digitalSensors[1];\n  bool rightEdge = digitalSensors[12] || digitalSensors[13];\n  if (!isInverseMode && centerOn && leftEdge != rightEdge) {\n    cornerSide = leftEdge ? 2 : 1;\n    cornerTime = millis();\n  }\n\n  if (groupCount > 0 && inverseSince == 0) {\n    weightedPosition = (float)weightedSum / groupCount;\n    if (groupCount <= 5) linePosition = (int)weightedPosition; // remember where the single line was\n  }"
  ],
  [
   "      uint32_t lostStartTime = millis();",
   "      uint32_t lostStartTime = millis();\n      if (cornerSide != 0 && millis() - cornerTime < 500) lastDirection = cornerSide; // turn toward the corner\n      cornerSide = 0;"
  ]
 ]
];
const corner = (s, k) => { let t = s.replace(/\r\n?/g, '\n'); for (const [a, b] of EDITS[k]) { if (t.split(a).length !== 2) return null; t = t.replace(a, () => b); } return t; };
const magic = s => { const m = /(#\s*define\s+\w*MAGIC\w*\s+)0x([0-9A-Fa-f]+)/.exec(s); if (!m) return null; const v = ((parseInt(m[2], 16) + 1) & (2 ** (4 * m[2].length) - 1)).toString(16).toUpperCase().padStart(m[2].length, '0'); return s.replace(m[0], m[1] + '0x' + v); };
function diff(s, t) { // changed blocks with line numbers in the new code
  let a = L(s), b = L(t), p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++; let q = 0; while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
  a = a.slice(p, a.length - q); b = b.slice(p, b.length - q); const n = a.length, m = b.length; if (n * m > 4e6) return [{ at: p + 1, del: a, add: b }];
  const W = m + 1, D = new Uint16Array((n + 1) * W); for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) D[i * W + j] = a[i] === b[j] ? D[(i + 1) * W + j + 1] + 1 : Math.max(D[(i + 1) * W + j], D[i * W + j + 1]);
  const H = []; let i = 0, j = 0; while (i < n || j < m) { if (i < n && j < m && a[i] === b[j]) { i++; j++; continue; } const h = { at: p + j + 1, del: [], add: [] }; while ((i < n || j < m) && !(i < n && j < m && a[i] === b[j])) { if (j >= m || (i < n && D[(i + 1) * W + j] >= D[i * W + j + 1])) h.del.push(a[i++]); else h.add.push(b[j++]); } H.push(h); } return H;
}
root.LFRFIX = { compile, P, NAME, corner, magic, diff };
})(typeof self !== 'undefined' ? self : globalThis);
if (typeof module !== 'undefined') module.exports = (typeof self !== 'undefined' ? self : globalThis).LFRFIX;

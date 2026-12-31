/* Things that must never be asked of a model: arithmetic, today's date, unit conversion.
   A model "remembers" 861*172 and was 160 off on 31 Dec 2026 (live test, gemini-flash). The same
   question must give the same number every time, so these are computed here and the model is not
   called at all. No eval, no Function(): a small recursive-descent parser.
   '%' is read as "percent of the value before it" (18% -> 0.18). */

function tokenize(src) {
  const out = [];
  const s = String(src || '').replace(/,/g, '');
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      let j = i;
      while (j < s.length && /[0-9.]/.test(s[j])) j++;
      const num = s.slice(i, j);
      if ((num.match(/\./g) || []).length > 1 || num === '.') return null;
      out.push({ t: 'num', v: parseFloat(num) });
      i = j;
      continue;
    }
    if ('+-*/^()%'.indexOf(c) >= 0) { out.push({ t: c }); i++; continue; }
    return null;
  }
  return out;
}

export function evalExpr(src) {
  const tk = tokenize(src);
  if (!tk || !tk.length) return { ok: false, error: 'no_expression' };
  let p = 0;
  const peek = () => tk[p] && tk[p].t;
  function expr() {
    let v = term();
    while (peek() === '+' || peek() === '-') { const op = tk[p++].t; const r = term(); v = op === '+' ? v + r : v - r; }
    return v;
  }
  function term() {
    let v = unary();
    while (peek() === '*' || peek() === '/') {
      const op = tk[p++].t; const r = unary();
      if (op === '/') { if (r === 0) throw new Error('divide_by_zero'); v = v / r; } else v = v * r;
    }
    return v;
  }
  function unary() {
    if (peek() === '-') { p++; return -unary(); }
    if (peek() === '+') { p++; return unary(); }
    return power();
  }
  function power() {
    const b = primary();
    if (peek() === '^') { p++; const e = unary(); if (Math.abs(e) > 64) throw new Error('exponent_too_large'); return Math.pow(b, e); }
    return b;
  }
  function primary() {
    if (peek() === '(') { p++; const v = expr(); if (peek() !== ')') throw new Error('unbalanced_bracket'); p++; return pct(v); }
    if (peek() !== 'num') throw new Error('expected_number');
    return pct(tk[p++].v);
  }
  function pct(v) { if (peek() === '%') { p++; return v / 100; } return v; }
  let value;
  try { value = expr(); } catch (e) { return { ok: false, error: String(e.message || e) }; }
  if (p !== tk.length) return { ok: false, error: 'trailing_tokens' };
  if (!isFinite(value)) return { ok: false, error: 'not_finite' };
  return { ok: true, value: round(value) };
}

function round(v) {
  const r = Math.round(v * 1e10) / 1e10;
  return Number.isInteger(r) ? r : r;
}

const OPS = [
  [/\b(guna|multiplied(?:\s+by)?|multiply|times|into)\b/gi, '*'],
  [/\b(bhag|divide|divided by)\b/gi, '/'],
  [/\b(plus|jod|jodo|add)\b/gi, '+'],
  [/\b(minus|ghata|ghatao|subtract)\b/gi, '-']
];

export function matchCalc(q) {
  let s = String(q || '');
  if (!/[0-9]/.test(s)) return null;
  if (!/[+\-*/^%()]|\b(guna|bhag|jod|ghata|multiplied|multiply|divide|percent|pratishat)\b/i.test(s)) return null;
  let m = /(\d[\d,]*(?:\.\d+)?)\s*(?:me se|mein se|me|mein|se)\s*(\d+(?:\.\d+)?)\s*(?:%|percent|pratishat)\s*(?:nikaal\w*|ghata\w*|kam)?/i.exec(s);
  if (m && /\b(bache|bachega|bachta|left|remaining)\b/i.test(s)) return { kind: 'percent_left', base: num(m[1]), pct: num(m[2]) };
  m = /(\d[\d,]*(?:\.\d+)?)\s*(?:ka|ki|of)\s*(\d+(?:\.\d+)?)\s*(?:%|percent|pratishat)/i.exec(s);
  if (m) return { kind: 'percent_of', base: num(m[1]), pct: num(m[2]) };
  let e = s;
  for (const [re, op] of OPS) e = e.replace(re, ' ' + op + ' ');
  e = e.replace(/\b(percent|pratishat)\b/gi, '%');
  const keep = e.replace(/[^0-9+\-*/^%().]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!/[0-9]/.test(keep)) return null;
  if (!/[+\-*/^%]/.test(keep) && !/[()]/.test(keep)) return null;
  if (!/[0-9]\s*[+\-*/^%]\s*[0-9(]/.test(keep) && !/[()]/.test(keep)) return null;
  const compact = keep.replace(/\s+/g, '').replace(/\.+$/, '');
  if (!evalExpr(compact).ok) return null;
  return { kind: 'expr', expr: compact };
}

function num(v) { return parseFloat(String(v).replace(/,/g, '')); }

export function runCalc(a) {
  if (a.kind === 'percent_of') {
    const v = round(a.base * a.pct / 100);
    return { ok: true, source: 'local calculator', data: { kind: a.kind, base: a.base, pct: a.pct, value: v, answer: a.base + ' ka ' + a.pct + '% = ' + v } };
  }
  if (a.kind === 'percent_left') {
    const cut = round(a.base * a.pct / 100);
    const v = round(a.base - cut);
    return { ok: true, source: 'local calculator', data: { kind: a.kind, base: a.base, pct: a.pct, cut, value: v, answer: a.base + ' me se ' + a.pct + '% (' + cut + ') nikaalne par ' + v + ' bachega' } };
  }
  const r = evalExpr(a.expr);
  if (!r.ok) return { ok: false, error: r.error, source: 'local calculator' };
  return { ok: true, source: 'local calculator', data: { kind: 'expr', expr: a.expr, value: r.value, answer: a.expr + ' = ' + r.value } };
}

const TZ = 'Asia/Kolkata';
export function todayIST(now) {
  const d = now ? new Date(now) : new Date();
  return {
    date: new Intl.DateTimeFormat('en-IN', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(d),
    time: new Intl.DateTimeFormat('en-IN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: true }).format(d)
  };
}
export function matchDate(q) {
  const s = String(q || '');
  if (!/\b(aaj|today|abhi|date|tareekh|tarikh|din|day|samay|time|waqt|baje)\b/i.test(s)) return null;
  if (!/\b(kya|kaun|kaunsi|kaun-?sa|hai|batao|bta|what|which|is)\b/i.test(s)) return null;
  const wantsTime = /\b(samay|time|waqt|baje)\b/i.test(s) && !/\b(date|tareekh|tarikh|din|day)\b/i.test(s);
  return { what: wantsTime ? 'time' : 'date' };
}
export function runDate(a) {
  const t = todayIST();
  const answer = a.what === 'time' ? 'Abhi ' + t.time + ' baje hain (IST).' : 'Aaj ' + t.date + ' hai (IST).';
  return { ok: true, source: 'system clock (Asia/Kolkata)', data: { date: t.date, time: t.time, what: a.what, answer } };
}

const UNITS = {
  length: { m: 1, metre: 1, meter: 1, km: 1000, kilometre: 1000, kilometer: 1000, cm: 0.01, mm: 0.001, mile: 1609.344, miles: 1609.344, ft: 0.3048, feet: 0.3048, foot: 0.3048, inch: 0.0254, inches: 0.0254, yard: 0.9144, yards: 0.9144 },
  mass: { kg: 1, kilo: 1, kilos: 1, kilogram: 1, g: 0.001, gram: 0.001, pound: 0.45359237, pounds: 0.45359237, lb: 0.45359237, lbs: 0.45359237, ounce: 0.028349523125, oz: 0.028349523125, ton: 1000, tonne: 1000 },
  time: { second: 1, seconds: 1, sec: 1, minute: 60, minutes: 60, min: 60, hour: 3600, hours: 3600, ghanta: 3600, ghante: 3600, day: 86400, days: 86400, din: 86400 }
};
function unitOf(u) {
  const k = String(u || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!k) return null;
  for (const fam of Object.keys(UNITS)) if (UNITS[fam][k] !== undefined) return { fam, key: k, f: UNITS[fam][k] };
  if (/^(c|celsius|degreec|celcius)$/.test(k)) return { fam: 'temp', key: 'c' };
  if (/^(f|fahrenheit|degreef)$/.test(k)) return { fam: 'temp', key: 'f' };
  return null;
}
export function matchUnits(q) {
  const s = String(q || '');
  const m = /(-?\d+(?:\.\d+)?)\s*°?\s*([a-zA-Z\u0900-\u097F]+)\s*(?:in|to|=|me|mein|how many|kitne|kitna|kitni)?\s*(?:kitne|kitna|kitni)?\s*([a-zA-Z\u0900-\u097F]+)/.exec(s);
  if (!m) return null;
  const from = unitOf(m[2]), to = unitOf(m[3]);
  if (!from || !to || from.fam !== to.fam || from.key === to.key) return null;
  return { n: parseFloat(m[1]), from: from.key, to: to.key, fam: from.fam };
}
export function runUnits(a) {
  let v;
  if (a.fam === 'temp') v = a.from === 'c' && a.to === 'f' ? a.n * 9 / 5 + 32 : (a.n - 32) * 5 / 9;
  else v = a.n * UNITS[a.fam][a.from] / UNITS[a.fam][a.to];
  v = Math.round(v * 1e4) / 1e4;
  const lab = (u) => (u === 'c' ? 'C' : u === 'f' ? 'F' : u);
  return { ok: true, source: 'local conversion table', data: { n: a.n, from: lab(a.from), to: lab(a.to), value: v, answer: a.n + ' ' + lab(a.from) + ' = ' + v + ' ' + lab(a.to) } };
}

/* The one entry point the gateway uses: text in, a finished answer out, or null when this is not a
   question the local tools own. */
export function answerLocal(text) {
  const q = String(text || '');
  const c = matchCalc(q);
  if (c) { const r = runCalc(c); if (r.ok) return { kind: 'calc', answer: r.data.answer, value: r.data.value, source: r.source }; }
  const u = matchUnits(q);
  if (u) { const r = runUnits(u); if (r.ok) return { kind: 'units', answer: r.data.answer, value: r.data.value, source: r.source }; }
  const d = matchDate(q);
  if (d) { const r = runDate(d); if (r.ok) return { kind: 'date', answer: r.data.answer, source: r.source }; }
  return null;
}

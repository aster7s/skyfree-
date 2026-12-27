// Nio toolkit: pure helpers used by tools and by the Nio Brain planner.
// No network, no DOM. Every function is safe to run in Node tests.

// ---------- case change ----------
export function caseChange(text, mode = 'upper') {
  const s = String(text ?? '');
  if (!s) return { ok: false, error: 'text is empty' };
  const m = String(mode || 'upper').toLowerCase();
  let out = s;
  if (m === 'upper') out = s.toUpperCase();
  else if (m === 'lower') out = s.toLowerCase();
  else if (m === 'title') out = s.replace(/\w\S*/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
  else if (m === 'sentence') out = s.toLowerCase().replace(/(^|[.!?]\s+)([a-z])/g, (_, p, c) => p + c.toUpperCase());
  else if (m === 'camel') out = s.toLowerCase().replace(/[^a-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : '')).replace(/^[A-Z]/, (c) => c.toLowerCase());
  else if (m === 'pascal') out = s.toLowerCase().replace(/(^|[^a-z0-9]+)(.)/g, (_, __, c) => c.toUpperCase()).replace(/[^a-zA-Z0-9]/g, '');
  else if (m === 'snake') out = s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  else if (m === 'kebab') out = s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  else if (m === 'slug') out = s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  else if (m === 'reverse') out = [...s].reverse().join('');
  else return { ok: false, error: 'unknown mode' };
  return { ok: true, mode: m, text: out };
}

export function reverseText(text, byWords = false) {
  const s = String(text ?? '');
  if (!s) return { ok: false, error: 'text is empty' };
  const out = byWords ? s.split(/(\s+)/).map((w) => (/[\s]/.test(w) ? w : [...w].reverse().join(''))).join('') : [...s].reverse().join('');
  return { ok: true, text: out };
}

// ---------- roman numerals ----------
const ROMAN_PAIRS = [['M',1000],['CM',900],['D',500],['CD',400],['C',100],['XC',90],['L',50],['XL',40],['X',10],['IX',9],['V',5],['IV',4],['I',1]];
export function toRoman(n) {
  const num = Number(n);
  if (!Number.isInteger(num) || num < 1 || num > 3999) return { ok: false, error: 'number must be 1-3999' };
  let out = '';
  let v = num;
  for (const [sym, val] of ROMAN_PAIRS) {
    while (v >= val) { out += sym; v -= val; }
  }
  return { ok: true, roman: out, number: num };
}
export function fromRoman(s) {
  const str = String(s ?? '').trim().toUpperCase();
  if (!str || !/^[IVXLCDM]+$/.test(str)) return { ok: false, error: 'not a roman numeral' };
  let total = 0, prev = 0;
  for (let i = str.length - 1; i >= 0; i--) {
    const val = { I:1, V:5, X:10, L:50, C:100, D:500, M:1000 }[str[i]];
    if (val < prev) total -= val; else total += val;
    prev = val;
  }
  // validate round-trip
  if (toRoman(total).roman !== str) return { ok: false, error: 'invalid roman numeral' };
  return { ok: true, number: total, roman: str };
}
export function romanConvert(input) {
  const s = String(input ?? '').trim();
  if (/^-?\d+$/.test(s)) return toRoman(Number(s));
  return fromRoman(s);
}

// ---------- password strength ----------
export function passwordStrength(pw) {
  const s = String(pw ?? '');
  if (!s) return { ok: false, error: 'password is empty' };
  let score = 0;
  const checks = {
    length8: s.length >= 8,
    length12: s.length >= 12,
    lower: /[a-z]/.test(s),
    upper: /[A-Z]/.test(s),
    digit: /[0-9]/.test(s),
    symbol: /[^A-Za-z0-9]/.test(s),
  };
  if (checks.length8) score += 1;
  if (checks.length12) score += 1;
  if (checks.lower) score += 1;
  if (checks.upper) score += 1;
  if (checks.digit) score += 1;
  if (checks.symbol) score += 1;
  if (s.length >= 16) score += 1;
  const label = score <= 2 ? 'Weak' : score <= 4 ? 'Fair' : score <= 6 ? 'Strong' : 'Excellent';
  // crude entropy estimate
  let pool = 0;
  if (checks.lower) pool += 26;
  if (checks.upper) pool += 26;
  if (checks.digit) pool += 10;
  if (checks.symbol) pool += 32;
  const entropy = pool > 0 ? Math.round(s.length * Math.log2(pool)) : 0;
  return { ok: true, score, max: 7, label, checks, entropy };
}

// ---------- age ----------
export function ageCalc(birthDate, now = Date.now()) {
  const bd = birthDate instanceof Date ? birthDate : parseDate(birthDate);
  if (!bd) return { ok: false, error: 'bad birth date (YYYY-MM-DD)' };
  const today = new Date(now);
  let age = today.getFullYear() - bd.getFullYear();
  const m = today.getMonth() - bd.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < bd.getDate())) age--;
  const nextBirthday = new Date(today.getFullYear(), bd.getMonth(), bd.getDate());
  if (nextBirthday < today) nextBirthday.setFullYear(today.getFullYear() + 1);
  const daysToBirthday = Math.round((nextBirthday - today) / 86400000);
  return { ok: true, age, daysToBirthday, nextBirthday: isoDate(nextBirthday) };
}

// ---------- discount ----------
export function discountCalc(price, percent, extra = 0) {
  const p = Number(price), d = Number(percent), e = Number(extra) || 0;
  if (!Number.isFinite(p) || p < 0) return { ok: false, error: 'price must be >= 0' };
  if (!Number.isFinite(d) || d < 0 || d > 100) return { ok: false, error: 'discount must be 0-100' };
  const off = p * (d / 100);
  const final = p - off + e;
  return { ok: true, original: p, discount: d, saved: Number(off.toFixed(2)), final: Number(final.toFixed(2)), extra: e };
}

// ---------- tip ----------
export function tipCalc(total, percent, people = 1) {
  const t = Number(total), p = Number(percent), n = Number(people);
  if (!Number.isFinite(t) || t < 0) return { ok: false, error: 'total must be >= 0' };
  if (!Number.isFinite(p) || p < 0) return { ok: false, error: 'tip percent must be >= 0' };
  if (!Number.isFinite(n) || n < 1) return { ok: false, error: 'people must be >= 1' };
  const tip = t * (p / 100);
  const grand = t + tip;
  return { ok: true, total: t, tipPercent: p, tip: Number(tip.toFixed(2)), grandTotal: Number(grand.toFixed(2)), perPerson: Number((grand / n).toFixed(2)) };
}

// ---------- calorie / BMR ----------
export function calorieCalc({ sex = 'm', age, heightCm, weightKg, activity = 1.2 } = {}) {
  const a = Number(age), h = Number(heightCm), w = Number(weightKg), act = Number(activity);
  if (!Number.isFinite(a) || a < 1 || a > 120) return { ok: false, error: 'age must be 1-120' };
  if (!Number.isFinite(h) || h < 50 || h > 260) return { ok: false, error: 'height must be 50-260 cm' };
  if (!Number.isFinite(w) || w < 20 || w > 400) return { ok: false, error: 'weight must be 20-400 kg' };
  const isMale = String(sex).toLowerCase().startsWith('m');
  const bmr = isMale ? 10 * w + 6.25 * h - 5 * a + 5 : 10 * w + 6.25 * h - 5 * a - 161;
  const tdee = bmr * (Number.isFinite(act) && act > 0 ? act : 1.2);
  return { ok: true, bmr: Math.round(bmr), tdee: Math.round(tdee), sex: isMale ? 'male' : 'female' };
}


const FUNCS = {
  sqrt: Math.sqrt,
  abs: Math.abs,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  log: Math.log10,
  ln: Math.log,
  exp: Math.exp,
};
const CONSTS = { pi: Math.PI, e: Math.E };

export function evalMath(input) {
  const src = String(input ?? '')
    .replace(/[×✕]/g, '*')
    .replace(/[÷]/g, '/')
    .replace(/−/g, '-')
    .replace(/\*\*/g, '^')
    .replace(/(\d)\s*x\s*(\d)/gi, '$1*$2')
    .replace(/,/g, '')
    .replace(/\b(?:what\s+is|what's|how\s+much\s+is|calculate|compute|solve|equals?)\b/gi, ' ')
    .replace(/[?.]+$/g, '')
    .trim();
  if (!src) return { ok: false, error: 'nothing to calculate' };
  if (src.length > 200) return { ok: false, error: 'expression is too long' };
  if (!/[0-9]/.test(src)) return { ok: false, error: 'no numbers found' };
  let pos = 0;

  function peek() {
    return src[pos];
  }
  function skip() {
    while (pos < src.length && /\s/.test(src[pos])) pos += 1;
  }
  function parseExpr() {
    let v = parseTerm();
    for (;;) {
      skip();
      const c = peek();
      if (c === '+') {
        pos += 1;
        v += parseTerm();
      } else if (c === '-') {
        pos += 1;
        v -= parseTerm();
      } else break;
    }
    return v;
  }
  function parseTerm() {
    let v = parsePower();
    for (;;) {
      skip();
      const c = peek();
      if (c === '*' || (c === 'x' && /[0-9(]/.test(src[pos - 1] || ''))) {
        pos += 1;
        v *= parsePower();
      } else if (c === '/') {
        pos += 1;
        v /= parsePower();
      } else if (c === '%') {
        // 50 % 10 means modulo only when followed by a number; "50%" ends the term.
        const next = src.slice(pos + 1).trimStart();
        if (/^[0-9(]/.test(next)) {
          pos += 1;
          v %= parsePower();
        } else {
          pos += 1;
          v /= 100;
        }
      } else break;
    }
    return v;
  }
  function parsePower() {
    const base = parseUnary();
    skip();
    if (peek() === '^') {
      pos += 1;
      return Math.pow(base, parsePower());
    }
    return base;
  }
  function parseUnary() {
    skip();
    if (peek() === '-') {
      pos += 1;
      return -parseUnary();
    }
    if (peek() === '+') {
      pos += 1;
      return parseUnary();
    }
    return parseAtom();
  }
  function parseAtom() {
    skip();
    const c = peek();
    if (c === '(') {
      pos += 1;
      const v = parseExpr();
      skip();
      if (peek() !== ')') throw new Error('missing )');
      pos += 1;
      return v;
    }
    const id = /^[a-z]+/i.exec(src.slice(pos));
    if (id) {
      const name = id[0].toLowerCase();
      pos += id[0].length;
      if (name in CONSTS) return CONSTS[name];
      const fn = FUNCS[name];
      if (!fn) throw new Error(`unknown name “${name}”`);
      skip();
      if (peek() !== '(') throw new Error(`${name} needs ( )`);
      pos += 1;
      const arg = parseExpr();
      skip();
      if (peek() !== ')') throw new Error('missing )');
      pos += 1;
      return fn(arg);
    }
    const num = /^\d+(?:\.\d+)?|^\.\d+/.exec(src.slice(pos));
    if (!num) throw new Error('unexpected symbol');
    pos += num[0].length;
    return Number(num[0]);
  }

  try {
    const value = parseExpr();
    skip();
    if (pos < src.length) return { ok: false, error: 'could not read the full expression' };
    if (!Number.isFinite(value)) return { ok: false, error: 'the result is not a finite number' };
    return { ok: true, value };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || 'bad expression') };
  }
}

export function formatNumber(value, digits = 6) {
  if (!Number.isFinite(value)) return '—';
  const rounded = Number(value.toPrecision(digits));
  if (Math.abs(rounded) >= 1e12 || (rounded !== 0 && Math.abs(rounded) < 1e-6)) return rounded.toExponential(4);
  return String(rounded);
}

// ---------- unit conversion ----------

const LENGTH = { mm: 0.001, cm: 0.01, m: 1, km: 1000, in: 0.0254, ft: 0.3048, yd: 0.9144, mi: 1609.344, nmi: 1852 };
const MASS = { mg: 0.001, g: 1, kg: 1000, t: 1e6, oz: 28.349523125, lb: 453.59237, st: 6350.29318 };
const VOLUME = { ml: 0.001, cl: 0.01, l: 1, gal: 3.785411784, qt: 0.946352946, pt: 0.473176473, cup: 0.2365882365, floz: 0.0295735295625, tbsp: 0.01478676478125, tsp: 0.00492892159375 };
const SPEED = { ms: 1, kmh: 0.2777777778, mph: 0.44704, kn: 0.5144444444 };
const DATA = { b: 1, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12 };
const TIME = { s: 1, min: 60, h: 3600, day: 86400, week: 604800 };
const AREA = { m2: 1, cm2: 0.0001, km2: 1e6, ft2: 0.09290304, yd2: 0.83612736, acre: 4046.8564224, ha: 10000, mi2: 2589988.110336 };
const TEMP = { c: 'c', f: 'f', k: 'k' };

const UNIT_ALIASES = {
  mm: ['mm', 'millimeter', 'millimeters', 'millimetre', 'millimetres'],
  cm: ['cm', 'centimeter', 'centimeters', 'centimetre', 'centimetres'],
  m: ['m', 'meter', 'meters', 'metre', 'metres'],
  km: ['km', 'kilometer', 'kilometers', 'kilometre', 'kilometres'],
  in: ['in', 'inch', 'inches', '"'],
  ft: ['ft', 'foot', 'feet', "'"],
  yd: ['yd', 'yard', 'yards'],
  mi: ['mi', 'mile', 'miles'],
  nmi: ['nmi', 'nautical mile', 'nautical miles'],
  mg: ['mg', 'milligram', 'milligrams'],
  g: ['g', 'gram', 'grams'],
  kg: ['kg', 'kilogram', 'kilograms', 'kilo', 'kilos'],
  t: ['t', 'tonne', 'tonnes', 'ton', 'tons'],
  oz: ['oz', 'ounce', 'ounces'],
  lb: ['lb', 'lbs', 'pound', 'pounds'],
  st: ['st', 'stone', 'stones'],
  c: ['c', '°c', 'celsius', 'centigrade'],
  f: ['f', '°f', 'fahrenheit'],
  k: ['k', 'kelvin'],
  ml: ['ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres'],
  cl: ['cl', 'centiliter', 'centilitre'],
  l: ['l', 'liter', 'liters', 'litre', 'litres'],
  gal: ['gal', 'gallon', 'gallons'],
  qt: ['qt', 'quart', 'quarts'],
  pt: ['pt', 'pint', 'pints'],
  cup: ['cup', 'cups'],
  floz: ['floz', 'fl oz', 'fluid ounce', 'fluid ounces'],
  tbsp: ['tbsp', 'tablespoon', 'tablespoons'],
  tsp: ['tsp', 'teaspoon', 'teaspoons'],
  ms: ['m/s', 'mps', 'ms', 'meter per second'],
  kmh: ['km/h', 'kph', 'kmh'],
  mph: ['mph', 'mi/h'],
  kn: ['kn', 'kt', 'knot', 'knots'],
  b: ['b', 'byte', 'bytes'],
  kb: ['kb', 'kilobyte', 'kilobytes'],
  mb: ['mb', 'megabyte', 'megabytes'],
  gb: ['gb', 'gigabyte', 'gigabytes'],
  tb: ['tb', 'terabyte', 'terabytes'],
  s: ['s', 'sec', 'secs', 'second', 'seconds'],
  min: ['min', 'mins', 'minute', 'minutes'],
  h: ['h', 'hr', 'hrs', 'hour', 'hours'],
  day: ['day', 'days'],
  week: ['week', 'weeks'],
  m2: ['m2', 'sqm', 'square meter', 'square meters', 'sq m'],
  cm2: ['cm2', 'sqcm'],
  km2: ['km2', 'sqkm', 'sq km'],
  ft2: ['ft2', 'sqft', 'sq ft', 'square feet', 'square foot'],
  yd2: ['yd2', 'sqyd'],
  acre: ['acre', 'acres'],
  ha: ['ha', 'hectare', 'hectares'],
  mi2: ['mi2', 'sqmi', 'square mile', 'square miles'],
};

const UNIT_INDEX = (() => {
  const idx = new Map();
  for (const [key, names] of Object.entries(UNIT_ALIASES)) for (const n of names) idx.set(n, key);
  return idx;
})();

export function normalizeUnit(raw) {
  const s = String(raw ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return null;
  if (UNIT_INDEX.has(s)) return UNIT_INDEX.get(s);
  const noDot = s.replace(/\.$/, '');
  return UNIT_INDEX.get(noDot) || null;
}

export function unitCategory(u) {
  if (u in LENGTH) return 'length';
  if (u in MASS) return 'mass';
  if (u in TEMP) return 'temp';
  if (u in VOLUME) return 'volume';
  if (u in SPEED) return 'speed';
  if (u in DATA) return 'data';
  if (u in TIME) return 'time';
  if (u in AREA) return 'area';
  return null;
}

const TABLES = { length: LENGTH, mass: MASS, volume: VOLUME, speed: SPEED, data: DATA, time: TIME, area: AREA };

export function convertUnit(value, fromRaw, toRaw) {
  const n = Number(value);
  if (!Number.isFinite(n)) return { ok: false, error: 'value must be a number' };
  const from = normalizeUnit(fromRaw);
  const to = normalizeUnit(toRaw);
  if (!from) return { ok: false, error: `unknown unit “${fromRaw}”` };
  if (!to) return { ok: false, error: `unknown unit “${toRaw}”` };
  const cat = unitCategory(from);
  if (cat !== unitCategory(to)) return { ok: false, error: `cannot convert ${from} to ${to}` };
  let out;
  if (cat === 'temp') {
    const celsius = from === 'c' ? n : from === 'f' ? ((n - 32) * 5) / 9 : n - 273.15;
    out = to === 'c' ? celsius : to === 'f' ? (celsius * 9) / 5 + 32 : celsius + 273.15;
  } else {
    const table = TABLES[cat];
    out = (n * table[from]) / table[to];
  }
  return { ok: true, value: out, from, to, category: cat };
}

// ---------- currency names ----------

export const CURRENCY_ALIASES = {
  usd: ['usd', 'dollar', 'dollars', 'buck', 'bucks', '$'],
  eur: ['eur', 'euro', 'euros', '€'],
  gbp: ['gbp', 'pound sterling', '£'],
  jpy: ['jpy', 'yen', '¥'],
  cny: ['cny', 'yuan', 'rmb'],
  inr: ['inr', 'rupee', 'rupees', '₹'],
  cad: ['cad', 'canadian dollar', 'canadian dollars'],
  aud: ['aud', 'australian dollar', 'australian dollars'],
  chf: ['chf', 'swiss franc', 'swiss francs'],
  try: ['try', 'lira'],
  aed: ['aed', 'dirham', 'dirhams'],
  sar: ['sar', 'riyal', 'riyals'],
  bdt: ['bdt', 'taka'],
  pkr: ['pkr', 'rupee pkr'],
  idr: ['idr', 'rupiah'],
  myr: ['myr', 'ringgit'],
  sgd: ['sgd', 'singapore dollar'],
  hkd: ['hkd', 'hong kong dollar'],
  krw: ['krw', 'won'],
  sek: ['sek', 'swedish krona'],
  nok: ['nok', 'norwegian krone'],
  dkk: ['dkk', 'danish krone'],
  pln: ['pln', 'zloty'],
  czk: ['czk', 'koruna'],
  huf: ['huf', 'forint'],
  rub: ['rub', 'ruble', 'rubles'],
  brl: ['brl', 'real', 'reais'],
  mxn: ['mxn', 'peso', 'pesos'],
  zar: ['zar', 'rand'],
  ngn: ['ngn', 'naira'],
  egp: ['egp', 'egyptian pound'],
  thb: ['thb', 'baht'],
  vnd: ['vnd', 'dong'],
  php: ['php', 'philippine peso'],
  nzd: ['nzd', 'new zealand dollar'],
  ils: ['ils', 'shekel', 'shekels'],
};

const CURRENCY_INDEX = (() => {
  const idx = new Map();
  for (const [code, names] of Object.entries(CURRENCY_ALIASES)) for (const n of names) idx.set(n, code);
  return idx;
})();

export function normalizeCurrency(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return null;
  return CURRENCY_INDEX.get(s) || null;
}

// ---------- text tools ----------

export function textStats(text) {
  const s = String(text ?? '');
  const words = (s.match(/[A-Za-z0-9\u00C0-\u024F'’-]+/g) || []).length;
  const sentences = (s.match(/[.!?]+(?:\s|$)/g) || []).length || (s.trim() ? 1 : 0);
  const lines = s.trim() ? s.trim().split(/\r?\n/).length : 0;
  return {
    chars: s.length,
    charsNoSpace: s.replace(/\s/g, '').length,
    words,
    sentences,
    lines,
    readMinutes: Math.max(1, Math.round(words / 200)),
  };
}

export function base64Encode(text) {
  const bytes = new TextEncoder().encode(String(text ?? ''));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function base64Decode(text) {
  const clean = String(text ?? '').replace(/\s+/g, '');
  if (!clean || clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) {
    return { ok: false, error: 'not valid base64' };
  }
  let bin;
  try {
    bin = atob(clean);
  } catch {
    return { ok: false, error: 'not valid base64' };
  }
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { ok: true, text };
  } catch {
    return { ok: true, text: bin };
  }
}

export function formatJson(text) {
  try {
    const value = JSON.parse(String(text ?? ''));
    return { ok: true, text: JSON.stringify(value, null, 2) };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || 'invalid JSON') };
  }
}

// ---------- dates and calendar ----------

function pad(n) {
  return String(n).padStart(2, '0');
}

// Accepts "YYYY-MM-DD" with an optional "HH:MM" and returns a local Date.
export function parseDate(input) {
  const s = String(input ?? '').trim();
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const h = m[4] ? Number(m[4]) : 0;
  const mi = m[5] ? Number(m[5]) : 0;
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const date = new Date(y, mo - 1, d, h, mi, 0, 0);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
  return date;
}

export function isoDate(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Whole days from date a to date b (b - a). Both "YYYY-MM-DD" or Date.
export function daysBetween(a, b) {
  const da = a instanceof Date ? a : parseDate(a);
  const db = b instanceof Date ? b : parseDate(b);
  if (!da || !db) return null;
  const ua = Date.UTC(da.getFullYear(), da.getMonth(), da.getDate());
  const ub = Date.UTC(db.getFullYear(), db.getMonth(), db.getDate());
  return Math.round((ub - ua) / 86400000);
}

export function addDays(date, days) {
  const d = date instanceof Date ? new Date(date.getTime()) : parseDate(date);
  if (!d || !Number.isFinite(Number(days))) return null;
  d.setDate(d.getDate() + Math.round(Number(days)));
  return d;
}

function icsText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function icsStamp(date) {
  return (
    date.getUTCFullYear() +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    'T' +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    'Z'
  );
}

export function buildIcs({ title, start, minutes = 60, location = '', description = '', uid = 'nio-event' }) {
  const s = start instanceof Date ? start : parseDate(start);
  if (!s) return null;
  const mins = Math.min(7 * 24 * 60, Math.max(5, Math.round(Number(minutes) || 60)));
  const end = new Date(s.getTime() + mins * 60000);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Skyfree//Skyfree 1.1//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${uid}@nio.local`,
    `DTSTAMP:${icsStamp(new Date())}`,
    `DTSTART:${icsStamp(s)}`,
    `DTEND:${icsStamp(end)}`,
    `SUMMARY:${icsText(title || 'Event')}`,
  ];
  if (location) lines.push(`LOCATION:${icsText(location)}`);
  if (description) lines.push(`DESCRIPTION:${icsText(description)}`);
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

// ---------- randomness ----------

export function secureInt(maxExclusive) {
  if (!Number.isFinite(maxExclusive) || maxExclusive <= 0) return 0;
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % maxExclusive;
  }
}

const PW_SETS = {
  lower: 'abcdefghijkmnopqrstuvwxyz',
  upper: 'ABCDEFGHJKLMNPQRSTUVWXYZ',
  digits: '23456789',
  symbols: '!@#$%^&*-_=+?',
};

export function generatePassword({ length = 20, symbols = true } = {}) {
  const len = Math.min(128, Math.max(8, Math.round(Number(length) || 20)));
  const sets = [PW_SETS.lower, PW_SETS.upper, PW_SETS.digits];
  if (symbols) sets.push(PW_SETS.symbols);
  const all = sets.join('');
  const chars = sets.map((set) => set[secureInt(set.length)]);
  while (chars.length < len) chars.push(all[secureInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = secureInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export function makeUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function randomPick(items) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return null;
  return list[secureInt(list.length)];
}


// ---------- new phone utilities (offline, pure) ----------

export function percentCalc({ mode = 'of', a, b } = {}) {
  const x = Number(a), y = Number(b);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, error: 'numbers must be finite' };
  if (mode === 'of') return { ok: true, mode, value: (x / 100) * y, percent: x, of: y };
  if (mode === 'is') {
    if (y === 0) return { ok: false, error: 'base cannot be zero' };
    return { ok: true, mode, value: (x / y) * 100, part: x, whole: y };
  }
  if (mode === 'change') {
    if (x === 0) return { ok: false, error: 'base cannot be zero' };
    return { ok: true, mode, value: ((y - x) / x) * 100, from: x, to: y };
  }
  return { ok: false, error: 'unknown mode' };
}

export function baseConvert(input) {
  const s = String(input ?? '').trim();
  if (!s) return { ok: false, error: 'value is empty' };
  let n;
  if (/^0x[0-9a-f]+$/i.test(s)) n = parseInt(s, 16);
  else if (/^0b[01]+$/i.test(s)) n = parseInt(s.slice(2), 2);
  else if (/^0o[0-7]+$/i.test(s)) n = parseInt(s.slice(2), 8);
  else {
    if (!/^-?\d+$/.test(s)) return { ok: false, error: 'not an integer' };
    n = Number(s);
  }
  if (!Number.isSafeInteger(n)) return { ok: false, error: 'number too large' };
  const u = n >>> 0;
  return {
    ok: true,
    decimal: n,
    hex: '0x' + u.toString(16),
    binary: u.toString(2),
    octal: '0o' + u.toString(8),
  };
}

export function epochConvert(input) {
  const s = String(input ?? '').trim().toLowerCase();
  if (!s || s === 'now') {
    const ms = Date.now();
    return { ok: true, epoch: Math.floor(ms / 1000), ms, iso: new Date(ms).toISOString() };
  }
  if (/^-?\d+$/.test(s)) {
    const n = Number(s);
    const ms = s.length >= 13 ? n : n * 1000;
    const d = new Date(ms);
    if (isNaN(d.getTime())) return { ok: false, error: 'bad timestamp' };
    return { ok: true, epoch: Math.floor(ms / 1000), ms, iso: d.toISOString() };
  }
  const d = new Date(s);
  if (isNaN(d.getTime())) return { ok: false, error: 'not a date or timestamp' };
  const ms = d.getTime();
  return { ok: true, epoch: Math.floor(ms / 1000), ms, iso: d.toISOString() };
}

export function timeSum(text) {
  const s = String(text ?? '').trim();
  if (!s) return { ok: false, error: 'no times given' };
  const parts = s.split(/[\s,;]+/).filter(Boolean);
  let total = 0;
  for (const p of parts) {
    const m = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(p);
    if (!m) return { ok: false, error: `bad time “${p}” (use h:m or h:m:s)` };
    const h = Number(m[1]), mi = Number(m[2]), se = m[3] ? Number(m[3]) : 0;
    if (mi > 59 || se > 59) return { ok: false, error: 'minutes/seconds must be 0-59' };
    total += h * 3600 + mi * 60 + se;
  }
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  return { ok: true, totalSeconds: total, formatted: `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`, hours: total / 3600 };
}

export function urlInspect(input) {
  const s = String(input ?? '').trim();
  if (!s) return { ok: false, error: 'url is empty' };
  let u;
  try { u = new URL(s); } catch { return { ok: false, error: 'not a valid url' }; }
  const params = [];
  for (const [k, v] of u.searchParams.entries()) params.push({ key: k, value: v });
  const TRACKING = new Set(['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid', 'ref', 'mc_cid', 'mc_eid']);
  const clean = new URL(u.href);
  for (const k of [...clean.searchParams.keys()]) if (TRACKING.has(k.toLowerCase())) clean.searchParams.delete(k);
  return { ok: true, protocol: u.protocol, host: u.hostname, path: u.pathname, hash: u.hash, params, cleaned: clean.href };
}

export function textEscape(text) {
  const s = String(text ?? '');
  if (!s) return { ok: false, error: 'text is empty' };
  const bytes = new TextEncoder().encode(s);
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(' ');
  const codePoints = [...s].map((c) => 'U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')).join(' ');
  const entities = s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]));
  return { ok: true, hex, codePoints, entities, normalized: s.normalize('NFC'), length: s.length, bytes: bytes.length };
}

export function colorConvert(input) {
  const s = String(input ?? '').trim();
  if (!s) return { ok: false, error: 'color is empty' };
  let r, g, b;
  const hex = s.replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    r = parseInt(hex[0] + hex[0], 16); g = parseInt(hex[1] + hex[1], 16); b = parseInt(hex[2] + hex[2], 16);
  } else if (/^[0-9a-f]{6}$/i.test(hex)) {
    r = parseInt(hex.slice(0, 2), 16); g = parseInt(hex.slice(2, 4), 16); b = parseInt(hex.slice(4, 6), 16);
  } else {
    const m = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i.exec(s);
    if (!m) return { ok: false, error: 'use #rgb, #rrggbb or rgb(r,g,b)' };
    r = Number(m[1]); g = Number(m[2]); b = Number(m[3]);
  }
  if ([r, g, b].some((v) => v < 0 || v > 255)) return { ok: false, error: 'rgb values 0-255' };
  const toHex = (v) => v.toString(16).padStart(2, '0');
  const hex6 = '#' + toHex(r) + toHex(g) + toHex(b);
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  let h = 0, sat = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) { case rn: h = (gn - bn) / d + (gn < bn ? 6 : 0); break; case gn: h = (bn - rn) / d + 2; break; case bn: h = (rn - gn) / d + 4; break; }
    h *= 60;
  }
  const lin = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const contrastWhite = (1.05) / (L + 0.05);
  const contrastBlack = (L + 0.05) / 0.05;
  return { ok: true, hex: hex6, rgb: `rgb(${r}, ${g}, ${b})`, hsl: `hsl(${Math.round(h)}, ${Math.round(sat * 100)}%, ${Math.round(l * 100)}%)`, luminance: Number(L.toFixed(4)), contrastWhite: Number(contrastWhite.toFixed(2)), contrastBlack: Number(contrastBlack.toFixed(2)) };
}

export function bmiCalc(weightKg, heightCm) {
  const w = Number(weightKg), h = Number(heightCm);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return { ok: false, error: 'weight (kg) and height (cm) must be positive numbers' };
  const hm = h / 100;
  const bmi = w / (hm * hm);
  let category = 'Normal';
  if (bmi < 18.5) category = 'Underweight';
  else if (bmi < 25) category = 'Normal';
  else if (bmi < 30) category = 'Overweight';
  else category = 'Obese';
  const lowW = 18.5 * hm * hm;
  const highW = 24.9 * hm * hm;
  return { ok: true, bmi: Number(bmi.toFixed(1)), category, healthyRange: `${lowW.toFixed(1)}–${highW.toFixed(1)} kg` };
}

export function loanCalc(principal, aprPercent, months, extra = 0) {
  const p = Number(principal), apr = Number(aprPercent), m = Number(months), e = Number(extra) || 0;
  if (!Number.isFinite(p) || p <= 0) return { ok: false, error: 'principal must be positive' };
  if (!Number.isFinite(apr) || apr < 0) return { ok: false, error: 'APR must be >= 0' };
  if (!Number.isFinite(m) || m < 1 || m > 600) return { ok: false, error: 'months must be 1-600' };
  if (e < 0) return { ok: false, error: 'extra must be >= 0' };
  const r = apr / 100 / 12;
  let payment;
  if (r === 0) payment = p / m;
  else payment = (p * r * Math.pow(1 + r, m)) / (Math.pow(1 + r, m) - 1);
  let balance = p;
  let totalInterest = 0;
  let monthsPaid = 0;
  const monthly = payment + e;
  while (balance > 0.005 && monthsPaid < m + 120) {
    const interest = balance * r;
    const principalPaid = Math.min(balance, monthly - interest);
    if (principalPaid <= 0) break;
    balance -= principalPaid;
    totalInterest += interest;
    monthsPaid++;
  }
  const totalPaid = p + totalInterest;
  return { ok: true, monthlyPayment: Number(payment.toFixed(2)), totalInterest: Number(totalInterest.toFixed(2)), totalPaid: Number(totalPaid.toFixed(2)), monthsPaid, withExtra: e > 0 };
}

export function billSplit(total, people, tipPercent = 0) {
  const t = Number(total), n = Number(people), tip = Number(tipPercent) || 0;
  if (!Number.isFinite(t) || t < 0) return { ok: false, error: 'total must be >= 0' };
  if (!Number.isFinite(n) || n < 1 || n > 100) return { ok: false, error: 'people must be 1-100' };
  if (tip < 0 || tip > 100) return { ok: false, error: 'tip must be 0-100' };
  const grand = t * (1 + tip / 100);
  const per = grand / n;
  return { ok: true, grandTotal: Number(grand.toFixed(2)), perPerson: Number(per.toFixed(2)), tipAmount: Number((grand - t).toFixed(2)) };
}


// ---------- more phone utilities (offline, pure) ----------

export function lineFix({ text = '', trim = true, collapse = true, dedupe = false, sort = false, number = false, stripBullets = false } = {}) {
  let lines = String(text).split(/\r?\n/);
  if (stripBullets) lines = lines.map((l) => l.replace(/^\s*[-*•]+|\s*\d+[.)]\s*/g, (m) => (m.trim().match(/^\d/) ? '' : '')).trimStart());
  if (trim) lines = lines.map((l) => l.trim());
  if (collapse) {
    const out = [];
    for (const l of lines) {
      if (l === '' && out.length && out[out.length - 1] === '') continue;
      out.push(l);
    }
    lines = out;
  }
  if (dedupe) {
    const seen = new Set();
    lines = lines.filter((l) => { if (seen.has(l)) return false; seen.add(l); return true; });
  }
  if (sort) lines = [...lines].sort((a, b) => a.localeCompare(b));
  if (number) lines = lines.map((l, i) => `${i + 1}. ${l}`);
  return { ok: true, lines, count: lines.length, text: lines.join('\n') };
}

export function textDiff(a, b) {
  const la = String(a ?? '').split(/\r?\n/);
  const lb = String(b ?? '').split(/\r?\n/);
  const setA = new Set(la);
  const setB = new Set(lb);
  const removed = la.filter((l) => !setB.has(l));
  const added = lb.filter((l) => !setA.has(l));
  const common = la.filter((l) => setB.has(l)).length;
  return { ok: true, added, removed, common, changed: added.length + removed.length, summary: `+${added.length} -${removed.length} (common ${common})` };
}

export function invisibleClean(text) {
  const s = String(text ?? '');
  if (!s) return { ok: false, error: 'text is empty' };
  const issues = [];
  const zw = (s.match(/[\u200B-\u200D\uFEFF\u2060]/g) || []).length;
  if (zw) issues.push(`zero-width chars: ${zw}`);
  const nbsp = (s.match(/\u00A0/g) || []).length;
  if (nbsp) issues.push(`non-breaking spaces: ${nbsp}`);
  const smart = (s.match(/[\u2018\u2019\u201C\u201D]/g) || []).length;
  if (smart) issues.push(`smart quotes: ${smart}`);
  const bom = (s.match(/\uFEFF/g) || []).length;
  if (bom) issues.push(`BOM: ${bom}`);
  const cleaned = s
    .replace(/[\u200B-\u200D\uFEFF\u2060]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"');
  return { ok: true, issues, cleaned, changed: cleaned !== s };
}

export function zoneCompare(timeStr, zones) {
  const s = String(timeStr ?? '').trim();
  const d = (!s || s.toLowerCase() === 'now') ? new Date() : new Date(s);
  if (isNaN(d.getTime())) return { ok: false, error: 'bad time' };
  const list = (Array.isArray(zones) ? zones : String(zones || '').split(/[,\s]+/)).map((z) => String(z).trim()).filter(Boolean);
  if (!list.length) return { ok: false, error: 'no zones given' };
  const out = [];
  for (const z of list) {
    try {
      const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: z, dateStyle: 'medium', timeStyle: 'short' });
      out.push({ zone: z, text: fmt.format(d) });
    } catch {
      out.push({ zone: z, text: 'unknown zone' });
    }
  }
  return { ok: true, iso: d.toISOString(), zones: out };
}

export function paceCalc({ distance, time, pace, unit = 'km' } = {}) {
  const d = Number(distance);
  const u = unit === 'mi' ? 'mi' : 'km';
  let totalSec;
  if (time != null && String(time).trim() !== '') {
    const t = String(time).trim();
    if (/^\d+(\.\d+)?$/.test(t)) totalSec = Number(t);
    else {
      const m = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(t);
      if (!m) return { ok: false, error: 'time must be seconds or h:m:s' };
      totalSec = Number(m[1]) * (m[3] ? 3600 : 60) + Number(m[2]) * (m[3] ? 60 : 1) + (m[3] ? Number(m[3]) : 0);
    }
  } else if (pace != null) {
    const pm = /^(\d+):(\d{1,2})$/.exec(String(pace).trim());
    if (!pm) return { ok: false, error: 'pace must be m:ss' };
    const paceSec = Number(pm[1]) * 60 + Number(pm[2]);
    if (!Number.isFinite(d) || d <= 0) return { ok: false, error: 'distance must be > 0' };
    totalSec = paceSec * d;
  } else {
    return { ok: false, error: 'needs time or pace' };
  }
  if (!Number.isFinite(d) || d <= 0) return { ok: false, error: 'distance must be > 0' };
  if (!Number.isFinite(totalSec) || totalSec <= 0) return { ok: false, error: 'time must be > 0' };
  const paceSec = totalSec / d;
  const pm = Math.floor(paceSec / 60);
  const ps = Math.round(paceSec % 60);
  const speed = (d / totalSec) * 3600;
  // splits every 1 unit
  const splits = [];
  for (let i = 1; i <= Math.floor(d); i++) {
    const sec = paceSec * i;
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.round(sec % 60);
    splits.push({ at: i, time: `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` });
  }
  const th = Math.floor(totalSec / 3600), tm = Math.floor((totalSec % 3600) / 60), ts = Math.round(totalSec % 60);
  return { ok: true, unit: u, distance: d, totalTime: `${th}:${String(tm).padStart(2, '0')}:${String(ts).padStart(2, '0')}`, pace: `${pm}:${String(ps).padStart(2, '0')} per ${u}`, speed: Number(speed.toFixed(2)), splits };
}

export function plateLoad(target, bar = 20, plates) {
  const t = Number(target), b = Number(bar);
  if (!Number.isFinite(t) || !Number.isFinite(b) || t < b) return { ok: false, error: 'target must be >= bar' };
  const avail = (Array.isArray(plates) && plates.length) ? plates.map(Number).filter(Number.isFinite) : [20, 15, 10, 5, 2.5, 1.25];
  const sorted = [...avail].sort((a, c) => c - a);
  let remaining = (t - b) / 2;
  const used = [];
  for (const p of sorted) {
    while (remaining >= p - 1e-9) { used.push(p); remaining -= p; }
  }
  const achieved = b + 2 * used.reduce((s, x) => s + x, 0);
  // warm-up ramp (approx 50%, 70%, 85%)
  const ramp = [0.5, 0.7, 0.85].map((f) => Math.round((b + (t - b) * f) / 2.5) * 2.5);
  return { ok: true, platesPerSide: used, achieved: Number(achieved.toFixed(2)), target: t, bar: b, remainder: Number(remaining.toFixed(2)), warmup: ramp };
}

export function tripCost({ distance, consumption, price, people = 1, fees = 0, mpg = false } = {}) {
  const d = Number(distance), c = Number(consumption), p = Number(price), n = Number(people), f = Number(fees) || 0;
  if (!Number.isFinite(d) || d <= 0) return { ok: false, error: 'distance must be > 0' };
  if (!Number.isFinite(c) || c <= 0) return { ok: false, error: 'consumption must be > 0' };
  if (!Number.isFinite(p) || p < 0) return { ok: false, error: 'price must be >= 0' };
  if (!Number.isFinite(n) || n < 1) return { ok: false, error: 'people must be >= 1' };
  const lPer100 = mpg ? 235.214 / c : c;
  const liters = d * lPer100 / 100;
  const fuelCost = liters * p;
  const total = fuelCost + f;
  return { ok: true, liters: Number(liters.toFixed(2)), fuelCost: Number(fuelCost.toFixed(2)), total: Number(total.toFixed(2)), perPerson: Number((total / n).toFixed(2)), perKm: Number((total / d).toFixed(3)), unit: mpg ? 'mpg' : 'L/100km' };
}

const MORSE = { a:'.-', b:'-...', c:'-.-.', d:'-..', e:'.', f:'..-.', g:'--.', h:'....', i:'..', j:'.---', k:'-.-', l:'.-..', m:'--', n:'-.', o:'---', p:'.--.', q:'--.-', r:'.-.', s:'...', t:'-', u:'..-', v:'...-', w:'.--', x:'-..-', y:'-.--', z:'--..', '0':'-----', '1':'.----', '2':'..---', '3':'...--', '4':'....-', '5':'.....', '6':'-....', '7':'--...', '8':'---..', '9':'----.', '.':'.-.-.-', ',':'--..--', '?':'..--..', "'":'.----.', '!':'-.-.--', '/':'-..-.', '(': '-.--.', ')':'-.--.-', '&':'.-...', ':':'---...', ';':'-.-.-.', '=':'-...-', '+':'.-.-.', '-':'-....-', '_':'..--.-', '"':'.-..-.', '$':'...-..-', '@':'.--.-.' };

export function morseEncode(text) {
  const s = String(text ?? '');
  if (!s.trim()) return { ok: false, error: 'text is empty' };
  const out = s.toLowerCase().split('').map((c) => {
    if (c === ' ') return '/';
    return MORSE[c] || '?';
  }).join(' ');
  return { ok: true, morse: out, chars: s.length };
}

export function packingList({ nights = 1, type = 'city', laundry = false, people = 1 } = {}) {
  const n = Math.max(1, Number(nights) || 1);
  const p = Math.max(1, Number(people) || 1);
  const t = String(type || 'city').toLowerCase();
  const items = new Set(['passport / id', 'phone + charger', 'toothbrush', 'toothpaste', 'deodorant', 'underwear', 'socks', 't-shirt', 'pants', 'shoes', 'sleepwear']);
  if (t === 'beach') { items.add('swimsuit'); items.add('sunscreen'); items.add('towel'); items.add('sunglasses'); items.add('hat'); }
  if (t === 'camping') { items.add('tent'); items.add('sleeping bag'); items.add('headlamp'); items.add('water bottle'); items.add('first-aid kit'); }
  if (t === 'business') { items.add('suit / formal wear'); items.add('dress shoes'); items.add('laptop'); items.add('notebook'); }
  if (t === 'city') { items.add('comfortable walking shoes'); items.add('day bag'); }
  const underwearCount = laundry ? Math.min(n, 3) : n;
  const sockCount = laundry ? Math.min(n, 3) : n;
  const shirtCount = laundry ? Math.min(n + 1, 4) : n + 1;
  return {
    ok: true,
    items: [...items].sort(),
    counts: { underwear: underwearCount * p, socks: sockCount * p, shirts: shirtCount * p, nights: n, people: p },
    laundry: !!laundry,
  };
}

// ---------- new tools (round 2) ----------

export async function weatherCurrent(place) {
  const q = String(place ?? '').trim();
  if (!q) return { ok: false, error: 'place is empty' };
  try {
    const geo = await fetch('https://geocoding-api.open-meteo.com/v1/search?name=' + encodeURIComponent(q) + '&count=1&language=en&format=json');
    if (!geo.ok) return { ok: false, error: 'geocoding failed' };
    const gj = await geo.json();
    const loc = gj && Array.isArray(gj.results) && gj.results[0];
    if (!loc) return { ok: false, error: 'place not found' };
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + loc.latitude + '&longitude=' + loc.longitude + '&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&timezone=auto';
    const res = await fetch(url);
    if (!res.ok) return { ok: false, error: 'weather failed' };
    const data = await res.json();
    const c = data && data.current;
    if (!c) return { ok: false, error: 'no weather data' };
    return { ok: true, place: loc.name + (loc.country ? ', ' + loc.country : ''), temperature: c.temperature_2m, feelsLike: c.apparent_temperature, humidity: c.relative_humidity_2m, wind: c.wind_speed_10m, code: c.weather_code };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

export async function translateText(text, from, to) {
  const t = String(text ?? '').trim();
  if (!t) return { ok: false, error: 'text is empty' };
  const src = String(from || 'auto').trim() || 'auto';
  const dst = String(to || 'en').trim() || 'en';
  const pair = (src === 'auto' ? 'en' : src) + '|' + dst;
  try {
    const url = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(t.slice(0, 450)) + '&langpair=' + encodeURIComponent(pair);
    const res = await fetch(url);
    if (!res.ok) return { ok: false, error: 'HTTP ' + res.status };
    const data = await res.json();
    const tr = data && data.responseData && data.responseData.translatedText;
    if (!tr) return { ok: false, error: 'no translation' };
    return { ok: true, text: tr, from: src, to: dst, match: (data.responseData && data.responseData.match) || 0 };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

export async function dictionaryLookup(word) {
  const w = String(word ?? '').trim();
  if (!w) return { ok: false, error: 'word is empty' };
  try {
    const res = await fetch('https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(w));
    if (!res.ok) return { ok: false, error: 'word not found' };
    const data = await res.json();
    const entry = Array.isArray(data) ? data[0] : null;
    if (!entry) return { ok: false, error: 'no entry' };
    const meanings = Array.isArray(entry.meanings) ? entry.meanings : [];
    const defs = meanings.flatMap((m) => (Array.isArray(m.definitions) ? m.definitions : []).map((d) => (m.partOfSpeech ? m.partOfSpeech + ': ' : '') + (d.definition || '')));
    const phonetic = entry.phonetic || (Array.isArray(entry.phonetics) && entry.phonetics[0] && entry.phonetics[0].text) || '';
    return { ok: true, word: entry.word || w, phonetic, definitions: defs.slice(0, 6), synonyms: (meanings[0] && meanings[0].synonyms) || [] };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

export async function newsHeadlines(topic) {
  const t = String(topic ?? '').trim().toLowerCase();
  try {
    // Spaceflight News API (keyless, CORS) as a general headline source.
    const url = t ? 'https://api.spaceflightnewsapi.net/v4/articles/?search=' + encodeURIComponent(t) + '&limit=8' : 'https://api.spaceflightnewsapi.net/v4/articles/?limit=8';
    const res = await fetch(url);
    if (!res.ok) return { ok: false, error: 'HTTP ' + res.status };
    const data = await res.json();
    const items = Array.isArray(data && data.results) ? data.results : [];
    if (!items.length) return { ok: false, error: 'no headlines' };
    return { ok: true, items: items.map((a) => ({ title: a.title, url: a.url, source: a.news_site, date: a.published_at })) };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

export function diceRoll(sides, count) {
  const s = Math.max(2, Math.min(1000, Number(sides) || 6));
  const c = Math.max(1, Math.min(20, Number(count) || 1));
  const rolls = [];
  let total = 0;
  for (let i = 0; i < c; i++) {
    const r = 1 + Math.floor(Math.random() * s);
    rolls.push(r);
    total += r;
  }
  return { ok: true, sides: s, count: c, rolls, total };
}

export function coinFlip() {
  return { ok: true, result: Math.random() < 0.5 ? 'heads' : 'tails' };
}

export function randomNumber(min, max, count) {
  const lo = Number.isFinite(Number(min)) ? Number(min) : 1;
  const hi = Number.isFinite(Number(max)) ? Number(max) : 100;
  const c = Math.max(1, Math.min(20, Number(count) || 1));
  if (hi < lo) return { ok: false, error: 'max must be >= min' };
  const out = [];
  for (let i = 0; i < c; i++) out.push(Math.floor(Math.random() * (hi - lo + 1)) + lo);
  return { ok: true, min: lo, max: hi, numbers: out };
}

export function loremIpsum(paragraphs, words) {
  const p = Math.max(1, Math.min(10, Number(paragraphs) || 1));
  const w = Math.max(1, Math.min(200, Number(words) || 40));
  const vocab = ['lorem','ipsum','dolor','sit','amet','consectetur','adipiscing','elit','sed','do','eiusmod','tempor','incididunt','ut','labore','et','dolore','magna','aliqua','enim','ad','minim','veniam','quis','nostrud','exercitation','ullamco','laboris','nisi','aliquip','ex','ea','commodo','consequat','duis','aute','irure','in','reprehenderit','voluptate','velit','esse','cillum','eu','fugiat','nulla','pariatur'];
  const sentences = [];
  for (let i = 0; i < p; i++) {
    const parts = [];
    let n = 0;
    while (n < w) {
      const len = 5 + Math.floor(Math.random() * 8);
      const chunk = [];
      for (let j = 0; j < len && n < w; j++) { chunk.push(vocab[Math.floor(Math.random() * vocab.length)]); n++; }
      parts.push(chunk.join(' ') + '.');
    }
    sentences.push(parts.join(' '));
  }
  return { ok: true, text: sentences.join('\n\n'), paragraphs: p };
}

export function regexTest(pattern, text, flags) {
  const p = String(pattern ?? '');
  if (!p) return { ok: false, error: 'pattern is empty' };
  let re;
  try { re = new RegExp(p, String(flags || '')); } catch (e) { return { ok: false, error: 'bad regex: ' + e.message }; }
  const t = String(text ?? '');
  const m = t.match(re);
  return { ok: true, matched: !!m, match: m ? m[0] : '', groups: m ? m.slice(1) : [], flags: re.flags };
}

export function jsonValidate(text) {
  const s = String(text ?? '').trim();
  if (!s) return { ok: false, error: 'text is empty' };
  try {
    const v = JSON.parse(s);
    return { ok: true, valid: true, type: Array.isArray(v) ? 'array' : (v === null ? 'null' : typeof v), pretty: JSON.stringify(v, null, 2) };
  } catch (e) {
    return { ok: false, valid: false, error: e.message };
  }
}

export function countdownTo(date) {
  const s = String(date ?? '').trim();
  if (!s) return { ok: false, error: 'date is empty' };
  const t = Date.parse(s);
  if (!Number.isFinite(t)) return { ok: false, error: 'bad date' };
  const ms = t - Date.now();
  const days = Math.floor(ms / 86400000);
  const hours = Math.floor((ms % 86400000) / 3600000);
  return { ok: true, date: new Date(t).toISOString().slice(0, 10), days, hours, past: ms < 0, ms };
}

export function convertTemperature(value, from, to) {
  const v = Number(value);
  if (!Number.isFinite(v)) return { ok: false, error: 'value must be a number' };
  const f = String(from || 'c').toLowerCase();
  const t = String(to || 'f').toLowerCase();
  let c;
  if (f === 'c') c = v;
  else if (f === 'f') c = (v - 32) * 5 / 9;
  else if (f === 'k') c = v - 273.15;
  else return { ok: false, error: 'unknown from unit' };
  let out;
  if (t === 'c') out = c;
  else if (t === 'f') out = c * 9 / 5 + 32;
  else if (t === 'k') out = c + 273.15;
  else return { ok: false, error: 'unknown to unit' };
  return { ok: true, value: v, from: f, to: t, result: Number(out.toFixed(4)) };
}

export function convertWeight(value, from, to) {
  const v = Number(value);
  if (!Number.isFinite(v)) return { ok: false, error: 'value must be a number' };
  const factors = { kg: 1, g: 0.001, lb: 0.45359237, oz: 0.0283495231, ton: 1000, mg: 0.000001 };
  const f = String(from || 'kg').toLowerCase();
  const t = String(to || 'lb').toLowerCase();
  if (!factors[f] || !factors[t]) return { ok: false, error: 'unknown unit' };
  const base = v * factors[f];
  return { ok: true, value: v, from: f, to: t, result: Number((base / factors[t]).toFixed(6)) };
}

export function convertSpeed(value, from, to) {
  const v = Number(value);
  if (!Number.isFinite(v)) return { ok: false, error: 'value must be a number' };
  const factors = { 'm/s': 1, 'km/h': 0.2777777778, 'mph': 0.44704, 'kn': 0.514444, 'ft/s': 0.3048 };
  const f = String(from || 'km/h').toLowerCase();
  const t = String(to || 'mph').toLowerCase();
  if (!factors[f] || !factors[t]) return { ok: false, error: 'unknown unit' };
  const base = v * factors[f];
  return { ok: true, value: v, from: f, to: t, result: Number((base / factors[t]).toFixed(6)) };
}

export function convertDataSize(value, from, to) {
  const v = Number(value);
  if (!Number.isFinite(v)) return { ok: false, error: 'value must be a number' };
  const factors = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4, bit: 1 / 8 };
  const f = String(from || 'mb').toLowerCase();
  const t = String(to || 'gb').toLowerCase();
  if (!factors[f] || !factors[t]) return { ok: false, error: 'unknown unit' };
  const base = v * factors[f];
  return { ok: true, value: v, from: f, to: t, result: Number((base / factors[t]).toFixed(6)) };
}

export function convertArea(value, from, to) {
  const v = Number(value);
  if (!Number.isFinite(v)) return { ok: false, error: 'value must be a number' };
  const factors = { 'm2': 1, 'km2': 1e6, 'ft2': 0.09290304, 'mi2': 2589988.110336, 'acre': 4046.8564224, 'hectare': 10000 };
  const f = String(from || 'm2').toLowerCase();
  const t = String(to || 'ft2').toLowerCase();
  if (!factors[f] || !factors[t]) return { ok: false, error: 'unknown unit' };
  const base = v * factors[f];
  return { ok: true, value: v, from: f, to: t, result: Number((base / factors[t]).toFixed(6)) };
}

export function convertVolume(value, from, to) {
  const v = Number(value);
  if (!Number.isFinite(v)) return { ok: false, error: 'value must be a number' };
  const factors = { ml: 0.001, l: 1, gal: 3.785411784, qt: 0.946352946, pt: 0.473176473, cup: 0.2365882365, fl_oz: 0.02957352956 };
  const f = String(from || 'l').toLowerCase();
  const t = String(to || 'gal').toLowerCase();
  if (!factors[f] || !factors[t]) return { ok: false, error: 'unknown unit' };
  const base = v * factors[f];
  return { ok: true, value: v, from: f, to: t, result: Number((base / factors[t]).toFixed(6)) };
}

export function batteryStatus() {
  // navigator.getBattery is not in all browsers; return what we can synchronously.
  const nav = navigator || {};
  return { ok: true, online: nav.onLine, userAgent: nav.userAgent, cores: nav.hardwareConcurrency || null, memory: nav.deviceMemory || null };
}

export function networkStatus() {
  const c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (!c) return { ok: true, supported: false, online: navigator.onLine };
  return { ok: true, supported: true, online: navigator.onLine, effectiveType: c.effectiveType, downlink: c.downlink, rtt: c.rtt, saveData: c.saveData };
}

export function imageCompressDims(width, height, maxWidth) {
  const w = Number(width), h = Number(height), m = Number(maxWidth);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return { ok: false, error: 'bad dimensions' };
  if (!Number.isFinite(m) || m <= 0) return { ok: true, width: w, height: h, scale: 1 };
  if (w <= m) return { ok: true, width: w, height: h, scale: 1 };
  const scale = m / w;
  return { ok: true, width: Math.round(w * scale), height: Math.round(h * scale), scale };
}


const MORSE_REV = Object.fromEntries(Object.entries(MORSE).map(([k, v]) => [v, k]));

export function morseDecode(code) {
  const c = String(code || '').trim();
  if (!c) return { ok: false, error: 'code required' };
  const words = c.split(' / ');
  const text = words.map((w) => w.split(' ').map((tok) => MORSE_REV[tok] || '?').join('')).join(' ');
  return { ok: true, text };
}

export function textToBinary(text) {
  const t = String(text || '');
  if (!t) return { ok: false, error: 'text required' };
  const out = Array.from(t).map((ch) => ch.charCodeAt(0).toString(2).padStart(8, '0')).join(' ');
  return { ok: true, text: out };
}

export function binaryToText(code) {
  const c = String(code || '').trim();
  if (!c) return { ok: false, error: 'code required' };
  try {
    const text = c.split(/\s+/).map((b) => String.fromCharCode(parseInt(b, 2))).join('');
    return { ok: true, text };
  } catch {
    return { ok: false, error: 'invalid binary' };
  }
}

export function textToHex(text) {
  const t = String(text || '');
  if (!t) return { ok: false, error: 'text required' };
  const out = Array.from(t).map((ch) => ch.charCodeAt(0).toString(16).padStart(2, '0')).join(' ');
  return { ok: true, text: out };
}

export function hexToText(code) {
  const c = String(code || '').trim();
  if (!c) return { ok: false, error: 'code required' };
  try {
    const text = c.split(/\s+/).map((h) => String.fromCharCode(parseInt(h, 16))).join('');
    return { ok: true, text };
  } catch {
    return { ok: false, error: 'invalid hex' };
  }
}

// ---------- round 4: local helpers ----------

export function numberToWords(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || Math.abs(num) > 1e15) return { ok: false, error: 'number out of range' };
  const ones = ['','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
  const tens = ['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
  function chunk(x) {
    if (x === 0) return '';
    if (x < 20) return ones[x];
    if (x < 100) return tens[Math.floor(x/10)] + (x%10 ? '-' + ones[x%10] : '');
    return ones[Math.floor(x/100)] + ' hundred' + (x%100 ? ' ' + chunk(x%100) : '');
  }
  const scales = ['','thousand','million','billion','trillion'];
  if (num === 0) return { ok: true, text: 'zero' };
  const neg = num < 0;
  let v = Math.abs(Math.round(num));
  const parts = [];
  let i = 0;
  while (v > 0) {
    const c = v % 1000;
    if (c) parts.unshift(chunk(c) + (i ? ' ' + scales[i] : ''));
    v = Math.floor(v / 1000);
    i++;
  }
  const out = parts.join(' ').trim();
  return { ok: true, text: (neg ? 'negative ' : '') + out };
}

export function sleepCycle(wakeOrBed, mode = 'bedtime') {
  const s = String(wakeOrBed || '').trim();
  const m = /^(\d{1,2})(?::(\d{2}))?$/.exec(s);
  if (!m) return { ok: false, error: 'time must be HH:MM' };
  let h = Number(m[1]), min = Number(m[2] || 0);
  if (h > 23 || min > 59) return { ok: false, error: 'bad time' };
  const base = h * 60 + min;
  const cycles = [4,5,6].map((c) => c * 90 + 15); // 15 min to fall asleep
  if (mode === 'bedtime') {
    // given wake time, compute bedtimes
    const res = cycles.map((c) => {
      let t = base - c;
      if (t < 0) t += 1440;
      const hh = Math.floor(t/60), mm = t%60;
      return `${String(hh).padStart(2,'0')}:${String(mm).padStart(2,'0')} (${Math.round(c/60*10)/10}h sleep)`;
    });
    return { ok: true, mode: 'bedtime', times: res };
  }
  const res = cycles.map((c) => {
    let t = base + c;
    if (t >= 1440) t -= 1440;
    const hh = Math.floor(t/60), mm = t%60;
    return `${String(hh).padStart(2,'0')}:${String(mm).padStart(2,'0')} (${Math.round(c/60*10)/10}h sleep)`;
  });
  return { ok: true, mode: 'waketime', times: res };
}

export function waterIntake(weightKg) {
  const w = Number(weightKg);
  if (!Number.isFinite(w) || w < 20 || w > 300) return { ok: false, error: 'weight 20-300 kg' };
  const ml = Math.round(w * 35);
  const glasses = Math.round(ml / 250);
  return { ok: true, ml, glasses, liters: (ml/1000).toFixed(2) };
}

export function workoutPlan(minutes, level = 'beginner') {
  const m = Number(minutes);
  if (!Number.isFinite(m) || m < 5 || m > 180) return { ok: false, error: 'minutes 5-180' };
  const lvl = String(level || 'beginner').toLowerCase();
  const warmup = Math.min(5, Math.round(m*0.1));
  const cooldown = Math.min(5, Math.round(m*0.1));
  const main = m - warmup - cooldown;
  const blocks = lvl === 'advanced'
    ? ['HIIT intervals 40/20', 'Strength compound lifts', 'Core circuit']
    : lvl === 'intermediate'
      ? ['Brisk cardio', 'Bodyweight strength', 'Mobility flow']
      : ['Easy walk/jog', 'Basic bodyweight moves', 'Gentle stretch'];
  return { ok: true, minutes: m, level: lvl, warmup, main, cooldown, blocks };
}

export function studyPlan(days, topic = 'general') {
  const d = Number(days);
  if (!Number.isFinite(d) || d < 1 || d > 365) return { ok: false, error: 'days 1-365' };
  const phases = [];
  const review = Math.max(1, Math.round(d * 0.2));
  phases.push(`Days 1-${d - review}: learn ${topic} in small chunks (25 min focus + 5 min break).`);
  phases.push(`Days ${d - review + 1}-${d}: review and self-test.`);
  phases.push('Daily: 10 flashcards, 1 mini quiz, 1 summary in your own words.');
  return { ok: true, days: d, topic, phases };
}

export function flashcardsFromText(text) {
  const s = String(text || '').trim();
  if (!s) return { ok: false, error: 'text empty' };
  const lines = s.split(/\n|;|\./).map((x) => x.trim()).filter(Boolean);
  const cards = [];
  for (const line of lines) {
    const m = /^(.+?)\s*[:\-]\s*(.+)$/.exec(line);
    if (m) cards.push({ q: m[1].trim(), a: m[2].trim() });
    else cards.push({ q: line, a: '' });
  }
  return { ok: true, cards: cards.slice(0, 40) };
}

export function quizFromText(text) {
  const s = String(text || '').trim();
  if (!s) return { ok: false, error: 'text empty' };
  const items = s.split(/\n|;/).map((x) => x.trim()).filter(Boolean);
  const qs = items.map((item, i) => ({ q: `What is: ${item}?`, a: item, n: i + 1 }));
  return { ok: true, questions: qs.slice(0, 20) };
}

export function rewriteText(text, mode = 'simple') {
  const s = String(text || '').trim();
  if (!s) return { ok: false, error: 'text empty' };
  const m = String(mode || 'simple').toLowerCase();
  let out = s;
  if (m === 'simple') out = s.replace(/\b(utilize|utilise)\b/gi, 'use').replace(/\b(therefore|hence|thus)\b/gi, 'so').replace(/\s+/g, ' ');
  if (m === 'formal') out = s.charAt(0).toUpperCase() + s.slice(1);
  if (m === 'shorter') out = s.split(/\s+/).slice(0, Math.max(5, Math.round(s.split(/\s+/).length * 0.6))).join(' ') + (s.split(/\s+/).length > 10 ? '…' : '');
  return { ok: true, mode: m, text: out };
}

export function changeTone(text, tone = 'formal') {
  const s = String(text || '').trim();
  if (!s) return { ok: false, error: 'text empty' };
  const t = String(tone || 'formal').toLowerCase();
  let out = s;
  if (t === 'formal') out = s.replace(/\bhi\b/gi, 'Hello').replace(/\bthanks\b/gi, 'Thank you').replace(/\bpls\b/gi, 'please');
  if (t === 'casual') out = s.replace(/\bHello\b/g, 'Hi').replace(/\bThank you\b/g, 'Thanks');
  if (t === 'friendly') out = s + (/[.!?]$/.test(s) ? '' : '!');
  return { ok: true, tone: t, text: out };
}

export function makeCaption(text) {
  const s = String(text || '').trim();
  if (!s) return { ok: false, error: 'text empty' };
  const tags = s.toLowerCase().split(/\W+/).filter((w) => w.length > 3).slice(0, 5).map((w) => '#' + w);
  return { ok: true, caption: s + '\n\n' + tags.join(' ') };
}

export function makeBio(text) {
  const s = String(text || '').trim();
  if (!s) return { ok: false, error: 'text empty' };
  return { ok: true, bio: `${s}. Building, learning, sharing.` };
}

export function explainCode(code) {
  const s = String(code || '').trim();
  if (!s) return { ok: false, error: 'code empty' };
  const lines = s.split(/\n/).length;
  const hasFunc = /\bfunction\b|\b=>\b|\bdef\b/.test(s);
  const hasLoop = /\bfor\b|\bwhile\b/.test(s);
  const hasIf = /\bif\b/.test(s);
  const parts = [`This snippet has ${lines} line(s).`];
  if (hasFunc) parts.push('It defines a function.');
  if (hasLoop) parts.push('It uses a loop.');
  if (hasIf) parts.push('It has conditional logic.');
  if (!hasFunc && !hasLoop && !hasIf) parts.push('It looks like simple statements.');
  return { ok: true, explanation: parts.join(' ') };
}

export function formatCode(code) {
  const s = String(code || '').trim();
  if (!s) return { ok: false, error: 'code empty' };
  // very light: indent after braces
  let out = '', depth = 0;
  for (const raw of s.split(/\n/)) {
    const line = raw.trim();
    if (!line) { out += '\n'; continue; }
    if (line.startsWith('}')) depth = Math.max(0, depth - 1);
    out += '  '.repeat(depth) + line + '\n';
    if (line.endsWith('{')) depth++;
  }
  return { ok: true, code: out.trim() };
}

export function draftEmailFromNotes(notes) {
  const s = String(notes || '').trim();
  if (!s) return { ok: false, error: 'notes empty' };
  return { ok: true, subject: 'Quick note', body: `Hi,\n\n${s}\n\nBest regards` };
}

export function draftMessageFromNotes(notes) {
  const s = String(notes || '').trim();
  if (!s) return { ok: false, error: 'notes empty' };
  return { ok: true, text: s.length > 120 ? s.slice(0, 117) + '…' : s };
}

export function textToChecklist(text) {
  const s = String(text || '').trim();
  if (!s) return { ok: false, error: 'text empty' };
  const items = s.split(/\n|;|,/).map((x) => x.trim()).filter(Boolean);
  return { ok: true, items: items.map((x) => '- [ ] ' + x) };
}

export function budgetForGoal(income, days) {
  const inc = Number(income), d = Number(days);
  if (!Number.isFinite(inc) || inc < 0) return { ok: false, error: 'income needed' };
  if (!Number.isFinite(d) || d < 1) return { ok: false, error: 'days needed' };
  const perDay = inc / d;
  return { ok: true, perDay: Number(perDay.toFixed(2)), total: inc, days: d };
}

export function dayTripPlan(city) {
  const c = String(city || '').trim();
  if (!c) return { ok: false, error: 'city needed' };
  return { ok: true, city: c, plan: [`Morning: arrive in ${c}, coffee and walk.`, 'Midday: lunch and a top sight.', 'Afternoon: museum or park.', 'Evening: dinner and sunset.'] };
}

export function readingTime(text) {
  const s = String(text || '').trim();
  if (!s) return { ok: false, error: 'text empty' };
  const words = s.split(/\s+/).filter(Boolean).length;
  const minutes = Math.max(1, Math.round(words / 200));
  return { ok: true, words, minutes };
}

export function resizeDims(w, h, max) {
  const W = Number(w), H = Number(h), M = Number(max);
  if (!Number.isFinite(W) || !Number.isFinite(H) || W <= 0 || H <= 0) return { ok: false, error: 'bad dims' };
  const m = Number.isFinite(M) && M > 0 ? M : 800;
  if (W <= m && H <= m) return { ok: true, width: W, height: H, scale: 1 };
  const scale = Math.min(m / W, m / H);
  return { ok: true, width: Math.round(W * scale), height: Math.round(H * scale), scale: Number(scale.toFixed(4)) };
}

export function luckyNumbers(count = 6, max = 49) {
  const c = Math.min(20, Math.max(1, Number(count) || 6));
  const m = Math.max(2, Number(max) || 49);
  const set = new Set();
  let guard = 0;
  while (set.size < c && guard < 1000) { set.add(Math.floor(Math.random() * m) + 1); guard++; }
  return { ok: true, numbers: [...set] };
}

export function nameIdeas(kind = 'pet') {
  const k = String(kind || 'pet').toLowerCase();
  const pet = ['Milo','Ash','Smokey','Luna','Nova','Pip','Biscuit','Mochi'];
  const baby = ['Ava','Liam','Mia','Noah','Zoe','Eli','Ivy','Leo'];
  const brand = ['Nova','Lumen','Aether','Verve','Kite','Bloom','Drift','Sage'];
  const list = k.includes('baby') ? baby : k.includes('brand') ? brand : pet;
  const out = [];
  for (let i = 0; i < 6; i++) out.push(list[Math.floor(Math.random() * list.length)]);
  return { ok: true, ideas: [...new Set(out)] };
}

export function storyStarter(genre = 'mystery') {
  const g = String(genre || 'mystery').toLowerCase();
  const openers = {
    mystery: 'The letter arrived with no return address, and the handwriting was hers.',
    scifi: 'When the second sun rose, the city finally went quiet.',
    romance: 'They met again in the rain, at the same cafe, ten years later.',
    fantasy: 'The map showed a door where no door had ever been.',
  };
  const base = openers[g] || openers.mystery;
  return { ok: true, starter: base };
}

export function colorPalette(seed = '#3366ff') {
  const s = String(seed || '#3366ff').trim();
  const hex = /^#?[0-9a-f]{6}$/i.test(s) ? s.replace('#','') : '3366ff';
  const r = parseInt(hex.slice(0,2),16), g = parseInt(hex.slice(2,4),16), b = parseInt(hex.slice(4,6),16);
  const hsl = (r,g,b) => {
    r/=255;g/=255;b/=255;
    const max=Math.max(r,g,b),min=Math.min(r,g,b);
    let h=0,s=0,l=(max+min)/2;
    if (max!==min){const d=max-min;s=l>0.5?d/(2-max-min):d/(max+min);
      switch(max){case r:h=(g-b)/d+(g<b?6:0);break;case g:h=(b-r)/d+2;break;case b:h=(r-g)/d+4;break;}}
    return [Math.round(h*60), Math.round(s*100), Math.round(l*100)];
  };
  const [h,ss,ll] = hsl(r,g,b);
  const pals = [0,30,60,180,210].map((dh) => `hsl(${(h+dh)%360}, ${ss}%, ${ll}%)`);
  return { ok: true, base: `#${hex}`, palette: pals };
}

export function numberToRomanExt(n) { return numberToWords(n); }

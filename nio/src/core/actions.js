// Nio tool registry: validation, risk level, human summary, actions and executor.
// Every action from the model, the on-device mind or the Nio Brain passes
// through normalizeAction(). Low-risk tools run right away. "confirm" tools
// wait for a user tap.

import { convertUnit, normalizeCurrency, parseDate, isoDate, percentCalc, baseConvert, epochConvert, timeSum, urlInspect, textEscape, colorConvert, bmiCalc, loanCalc, billSplit, lineFix, textDiff, invisibleClean, zoneCompare, paceCalc, plateLoad, tripCost, morseEncode, morseDecode, textToBinary, binaryToText, textToHex, hexToText, packingList, caseChange, reverseText, romanConvert, passwordStrength, ageCalc, discountCalc, tipCalc, calorieCalc, weatherCurrent, translateText, dictionaryLookup, newsHeadlines, diceRoll, coinFlip, randomNumber, loremIpsum, regexTest, jsonValidate, countdownTo, convertTemperature, convertWeight, convertSpeed, convertDataSize, convertArea, convertVolume, batteryStatus, networkStatus, imageCompressDims, numberToWords, sleepCycle, waterIntake, workoutPlan, studyPlan, flashcardsFromText, quizFromText, rewriteText, changeTone, makeCaption, makeBio, explainCode, formatCode, draftEmailFromNotes, draftMessageFromNotes, textToChecklist, budgetForGoal, dayTripPlan, readingTime, resizeDims, luckyNumbers, nameIdeas, storyStarter, colorPalette } from './toolkit.js';

export const RISK_LOW = 'low';
export const RISK_CONFIRM = 'confirm';

const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const EMAIL_RE = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export function shorten(value, max = 60) {
  const s = String(value ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, Math.max(1, max - 1)) + '…' : s;
}

export function cleanText(value, max, { multiline = true } = {}) {
  if (typeof value !== 'string') return '';
  let s = value.replace(CONTROL_RE, '');
  if (!multiline) s = s.replace(/\s+/g, ' ');
  s = s.trim();
  if (s.length > max) s = s.slice(0, max);
  return s;
}

// Allowlist only. javascript:, data:, blob:, intent:, file: and http: are rejected.
export function safeUrl(input) {
  if (typeof input !== 'string') return null;
  if (input.length === 0 || input.length > 2048) return null;
  if (/[\u0000-\u0020\u007F]/.test(input)) return null;
  let u;
  try {
    u = new URL(input);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (!u.hostname || !u.hostname.includes('.')) return null;
  return u;
}

export function normalizeEmail(to) {
  const s = cleanText(to, 254, { multiline: false });
  if (!s || s.includes('..') || !EMAIL_RE.test(s)) return null;
  return s;
}

export function normalizePhone(to) {
  if (typeof to !== 'string') return null;
  const s = to.replace(/[\s().-]/g, '');
  if (!/^\+?\d{5,15}$/.test(s)) return null;
  return s;
}

// Build mailto/sms with encoding so an address or body cannot inject extra fields.
export function buildMailto({ to, subject = '', body = '' }) {
  const addr = normalizeEmail(to);
  if (!addr) return null;
  const params = new URLSearchParams();
  const subj = cleanText(subject, 200, { multiline: false });
  const text = cleanText(body, 2000);
  if (subj) params.set('subject', subj);
  if (text) params.set('body', text);
  const qs = params.toString();
  return `mailto:${addr}${qs ? '?' + qs : ''}`;
}

export function buildSms({ to, body = '' }) {
  const phone = normalizePhone(to);
  if (!phone) return null;
  const text = cleanText(body, 1000);
  return `sms:${phone}${text ? '?body=' + encodeURIComponent(text) : ''}`;
}

export function buildTel({ to }) {
  const phone = normalizePhone(to);
  return phone ? `tel:${phone}` : null;
}

export function buildWhatsApp({ to, text = '' }) {
  const phone = normalizePhone(to);
  if (!phone) return null;
  const digits = phone.replace(/^\+/, '');
  const msg = cleanText(text, 1000);
  return `https://wa.me/${digits}${msg ? '?text=' + encodeURIComponent(msg) : ''}`;
}

export function buildMaps(query) {
  const q = cleanText(query, 200, { multiline: false });
  if (!q) return null;
  return 'https://www.openstreetmap.org/search?query=' + encodeURIComponent(q);
}

function ok(args) {
  return { ok: true, args };
}
function fail(error) {
  return { ok: false, error };
}

function cuid(v) {
  return cleanText(v, 60, { multiline: false }).toLowerCase();
}

// Each tool: risk, ai (may the model call it?), cat, desc, example, normalize(args).
export const TOOLS = {
  'note.create': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Vault',
    desc: 'Save a note in your vault.',
    example: 'note: buy milk',
    normalize(a) {
      const text = cleanText(a.text, 5000);
      if (!text) return fail('note text is empty');
      return ok({ title: cleanText(a.title, 80, { multiline: false }), text });
    },
    summary: (a) => `Save note${a.title ? ` “${shorten(a.title, 40)}”` : ''}: “${shorten(a.text, 70)}”`,
  },
  'note.search': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Vault',
    desc: 'Search your notes and lists.',
    example: 'find in my notes milk',
    normalize(a) {
      const query = cleanText(a.query, 80, { multiline: false });
      if (!query) return fail('search needs a word');
      return ok({ query });
    },
    summary: (a) => `Search your vault for “${shorten(a.query, 50)}”`,
  },
  'todo.add': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Vault',
    desc: 'Add a task to your list.',
    example: 'add call the bank to my list',
    normalize(a) {
      const text = cleanText(a.text, 300, { multiline: false });
      if (!text) return fail('todo text is empty');
      return ok({ text });
    },
    summary: (a) => `Add task: “${shorten(a.text, 70)}”`,
  },
  'timer.set': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Vault',
    desc: 'Start a countdown timer (1 second to 24 hours).',
    example: 'timer 10 minutes',
    normalize(a) {
      const seconds = Number(a.seconds);
      if (!Number.isFinite(seconds)) return fail('timer needs seconds');
      const s = Math.round(seconds);
      if (s < 1 || s > 86400) return fail('timer must be 1 second to 24 hours');
      return ok({ seconds: s, label: cleanText(a.label, 60, { multiline: false }) || 'Timer' });
    },
    summary: (a) => `Set timer: ${formatDuration(a.seconds)} (${a.label})`,
  },
  'reminder.set': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Vault',
    desc: 'Remind you about something later.',
    example: 'remind me to stretch in 30 minutes',
    normalize(a) {
      const text = cleanText(a.text, 300, { multiline: false });
      if (!text) return fail('reminder text is empty');
      const minutes = Number(a.inMinutes);
      if (!Number.isFinite(minutes)) return fail('reminder needs inMinutes');
      const m = Math.round(minutes);
      if (m < 1 || m > 10080) return fail('reminder must be 1 minute to 7 days');
      return ok({ text, inMinutes: m });
    },
    summary: (a) => `Remind in ${formatDuration(a.inMinutes * 60)}: “${shorten(a.text, 70)}”`,
  },
  'clipboard.copy': {
    risk: RISK_CONFIRM,
    ai: true,
    cat: 'System',
    desc: 'Copy text to the clipboard.',
    example: 'copy hello world',
    normalize(a) {
      const text = cleanText(a.text, 5000);
      if (!text) return fail('nothing to copy');
      return ok({ text });
    },
    summary: (a) => `Copy ${a.text.length} characters to the clipboard`,
  },
  'clipboard.read': {
    risk: RISK_LOW,
    ai: false, // only the Nio Brain or the user can ask for this
    cat: 'System',
    desc: 'Show what is on the clipboard.',
    example: 'paste',
    normalize() {
      return ok({});
    },
    summary: () => 'Read the clipboard and show it',
  },
  'share.text': {
    risk: RISK_CONFIRM,
    ai: true,
    cat: 'System',
    desc: 'Send text to another app with the share sheet.',
    example: 'share hello world',
    normalize(a) {
      const text = cleanText(a.text, 2000);
      if (!text) return fail('nothing to share');
      return ok({ title: cleanText(a.title, 80, { multiline: false }), text });
    },
    summary: (a) => `Share “${shorten(a.text, 70)}” with another app`,
  },
  'open.url': {
    risk: RISK_CONFIRM,
    ai: true,
    cat: 'System',
    desc: 'Open a secure https link in a new tab.',
    example: 'open example.com',
    normalize(a) {
      const u = safeUrl(a.url);
      if (!u) return fail('only https links are allowed');
      return ok({ url: u.href, host: u.hostname });
    },
    summary: (a) => `Open ${a.host} (${shorten(a.url, 80)})`,
  },
  'open.app': {
    risk: RISK_CONFIRM,
    ai: true,
    cat: 'System',
    desc: 'Open an installed app by name (hand-off to the system).',
    example: 'open tiktok',
    normalize(a) {
      const name = cleanText(a.name || a.app || a.target, 60, { multiline: false });
      if (!name) return fail('app name is empty');
      const query = cleanText(a.query || a.search || a.q || '', 200, { multiline: false });
      return ok(query ? { name, query } : { name });
    },
    summary: (a) => a.query ? `Open the app “${shorten(a.name, 50)}” for “${shorten(a.query, 50)}”` : `Open the app “${shorten(a.name, 50)}”`,
  },
  'search.web': {
    risk: RISK_LOW,
    ai: true,
    cat: 'System',
    desc: 'Search the web with DuckDuckGo in a new tab.',
    example: 'search for rain tomorrow',
    normalize(a) {
      const query = cleanText(a.query, 300, { multiline: false });
      if (!query) return fail('search needs a query');
      return ok({ query });
    },
    summary: (a) => `Search the web for “${shorten(a.query, 70)}”`,
  },
  'draft.email': {
    risk: RISK_CONFIRM,
    ai: true,
    cat: 'System',
    desc: 'Open a ready email draft in your mail app.',
    example: 'email bob@example.com about dinner',
    normalize(a) {
      const to = normalizeEmail(a.to);
      if (!to) return fail('bad email address');
      return ok({
        to,
        subject: cleanText(a.subject, 200, { multiline: false }),
        body: cleanText(a.body, 2000),
      });
    },
    summary: (a) => `Open an email draft to ${a.to}${a.subject ? ` about “${shorten(a.subject, 50)}”` : ''}`,
  },
  'draft.sms': {
    risk: RISK_CONFIRM,
    ai: true,
    cat: 'System',
    desc: 'Open a ready text message draft.',
    example: 'text +15551234567 saying I am late',
    normalize(a) {
      const to = normalizePhone(a.to);
      if (!to) return fail('bad phone number');
      return ok({ to, body: cleanText(a.body, 1000) });
    },
    summary: (a) => `Open a text draft to ${a.to}${a.body ? `: “${shorten(a.body, 50)}”` : ''}`,
  },
  'call.dial': {
    risk: RISK_CONFIRM,
    ai: true,
    cat: 'System',
    desc: 'Open the phone dialer with a number.',
    example: 'call +15551234567',
    normalize(a) {
      const to = normalizePhone(a.to);
      if (!to) return fail('bad phone number');
      return ok({ to });
    },
    summary: (a) => `Open the dialer for ${a.to}`,
  },
  'maps.search': {
    risk: RISK_CONFIRM,
    ai: true,
    cat: 'System',
    desc: 'Open a place search in OpenStreetMap.',
    example: 'maps coffee near me',
    normalize(a) {
      const query = cleanText(a.query, 200, { multiline: false });
      if (!query) return fail('maps needs a place or address');
      return ok({ query });
    },
    summary: (a) => `Open maps for “${shorten(a.query, 60)}”`,
  },
  'whatsapp.message': {
    risk: RISK_CONFIRM,
    ai: true,
    cat: 'System',
    desc: 'Open a WhatsApp chat draft (wa.me).',
    example: 'whatsapp +15551234567 I am late',
    normalize(a) {
      const to = normalizePhone(a.to);
      if (!to) return fail('bad phone number');
      return ok({ to, text: cleanText(a.text, 1000) });
    },
    summary: (a) => `Open a WhatsApp draft to ${a.to}${a.text ? `: “${shorten(a.text, 50)}”` : ''}`,
  },
  'calendar.event': {
    risk: RISK_CONFIRM,
    ai: true,
    cat: 'System',
    desc: 'Make a calendar event file (.ics) to add to your calendar.',
    example: 'event: Dentist on 2026-12-31 at 15:00 for 60 minutes',
    normalize(a) {
      const title = cleanText(a.title, 120, { multiline: false });
      if (!title) return fail('event needs a title');
      const date = parseDate(a.start);
      if (!date) return fail('event needs a start like 2026-12-31 15:00');
      const minutes = Math.round(Number(a.minutes) || 60);
      if (minutes < 5 || minutes > 10080) return fail('event length must be 5 minutes to 7 days');
      const start = `${isoDate(date)} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
      return ok({ title, start, minutes });
    },
    summary: (a) => `Add event “${shorten(a.title, 40)}” on ${a.start} for ${formatDuration(a.minutes * 60)}`,
  },
  'calc.eval': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Do exact math: + - * / % ^ ( ) and sqrt, sin, cos, log.',
    example: 'what is 15% of 80',
    normalize(a) {
      const expression = cleanText(a.expression, 200, { multiline: false });
      if (!expression) return fail('math needs an expression');
      return ok({ expression });
    },
    summary: (a) => `Calculate ${a.expression}`,
  },
  'convert.unit': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Convert units: length, mass, temperature, volume, speed, data, time, area.',
    example: 'convert 10 km to miles',
    normalize(a) {
      const value = Number(a.value);
      if (!Number.isFinite(value)) return fail('value must be a number');
      const res = convertUnit(value, a.from, a.to);
      if (!res.ok) return fail(res.error);
      return ok({ value, from: res.from, to: res.to });
    },
    summary: (a) => `Convert ${a.value} ${a.from} to ${a.to}`,
  },
  'fx.convert': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Convert money with live rates (European Central Bank data, needs internet).',
    example: '20 usd to eur',
    normalize(a) {
      const amount = Number(a.amount);
      if (!Number.isFinite(amount) || amount < 0 || amount > 1e12) return fail('amount must be a number');
      const from = normalizeCurrency(a.from);
      const to = normalizeCurrency(a.to);
      if (!from || !to) return fail('unknown currency code');
      if (from === to) return fail('pick two different currencies');
      return ok({ amount, from, to });
    },
    summary: (a) => `Convert ${a.amount} ${a.from.toUpperCase()} to ${a.to.toUpperCase()}`,
  },
  'wiki.lookup': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Read a short Wikipedia summary (needs internet).',
    example: 'wikipedia Mercury',
    normalize(a) {
      const query = cleanText(a.query, 120, { multiline: false });
      if (!query) return fail('wikipedia needs a topic');
      return ok({ query });
    },
    summary: (a) => `Look up “${shorten(a.query, 50)}” on Wikipedia`,
  },
  'date.calc': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Days until a date, days between two dates, or a date plus days.',
    example: 'days until 2027-01-01',
    normalize(a) {
      const op = a.op === 'between' || a.op === 'add' ? a.op : 'until';
      const d1 = parseDate(a.date);
      if (!d1) return fail('date must look like 2026-12-31');
      if (op === 'until') return ok({ op, date: isoDate(d1) });
      if (op === 'between') {
        const d2 = parseDate(a.date2);
        if (!d2) return fail('second date must look like 2027-01-01');
        return ok({ op, date: isoDate(d1), date2: isoDate(d2) });
      }
      const days = Math.round(Number(a.days));
      if (!Number.isFinite(days) || Math.abs(days) > 36500) return fail('days must be -36500 to 36500');
      return ok({ op, date: isoDate(d1), days });
    },
    summary: (a) =>
      a.op === 'until'
        ? `Days until ${a.date}`
        : a.op === 'between'
          ? `Days between ${a.date} and ${a.date2}`
          : `Date ${a.days} days from ${a.date}`,
  },
  'text.stats': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Count words, characters, sentences and reading time.',
    example: 'word count: the quick brown fox',
    normalize(a) {
      const text = cleanText(a.text, 5000);
      if (!text) return fail('text is empty');
      return ok({ text });
    },
    summary: (a) => `Count words in ${a.text.length} characters of text`,
  },
  'json.format': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Check and pretty-print JSON.',
    example: 'format json {"a":1}',
    normalize(a) {
      const text = cleanText(a.text, 4000);
      if (!text) return fail('json text is empty');
      return ok({ text });
    },
    summary: () => 'Format JSON',
  },
  'qr.create': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Create',
    desc: 'Draw a QR code on screen for a link or text.',
    example: 'qr https://example.com',
    normalize(a) {
      const text = cleanText(a.text, 500);
      if (!text) return fail('qr needs text or a link');
      return ok({ text });
    },
    summary: (a) => `Draw a QR code for “${shorten(a.text, 60)}”`,
  },
  'speak.text': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Create',
    desc: 'Read text aloud with the phone voice (free, offline on many phones).',
    example: 'say good morning',
    normalize(a) {
      const text = cleanText(a.text, 500);
      if (!text) return fail('nothing to say');
      return ok({ text });
    },
    summary: (a) => `Say: “${shorten(a.text, 60)}”`,
  },
  'password.generate': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Create',
    desc: 'Make a strong random password on this device.',
    example: 'password 20',
    normalize(a) {
      const length = Math.round(Number(a.length) || 20);
      if (length < 8 || length > 128) return fail('password length must be 8 to 128');
      return ok({ length, symbols: a.symbols !== false });
    },
    summary: (a) => `Make a ${a.length}-character password`,
  },
  'hash.text': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Create',
    desc: 'Hash text with SHA-256, SHA-1 or SHA-512 on this device.',
    example: 'sha256 of hello',
    normalize(a) {
      const text = cleanText(a.text, 5000);
      if (!text) return fail('text is empty');
      const algo = a.algo === 'sha1' || a.algo === 'sha512' ? a.algo : 'sha256';
      return ok({ text, algo });
    },
    summary: (a) => `Hash ${a.text.length} characters with ${a.algo.replace('sha', 'SHA-')}`,
  },
  'base64': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Create',
    desc: 'Encode text to base64 or decode base64 back to text.',
    example: 'base64 encode hello',
    normalize(a) {
      const mode = a.mode === 'decode' ? 'decode' : 'encode';
      const text = cleanText(a.text, 5000);
      if (!text) return fail('text is empty');
      return ok({ mode, text });
    },
    summary: (a) => `${a.mode === 'decode' ? 'Decode' : 'Encode'} base64 (${a.text.length} characters)`,
  },
  'uuid.generate': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Create',
    desc: 'Make a random UUID (v4).',
    example: 'new uuid',
    normalize() {
      return ok({});
    },
    summary: () => 'Make a random UUID',
  },
  'random.pick': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Create',
    desc: 'Pick one option at random, flip a coin or roll a die.',
    example: 'pick one: tea, coffee, water',
    normalize(a) {
      let list = [];
      if (Array.isArray(a.options)) list = a.options.map((x) => cleanText(String(x), 80, { multiline: false }));
      else if (typeof a.options === 'string') list = a.options.split(',').map((x) => cleanText(x, 80, { multiline: false }));
      list = list.filter(Boolean).slice(0, 20);
      if (list.length === 0) return fail('give at least one option');
      return ok({ options: list });
    },
    summary: (a) => `Pick one of ${a.options.length} options at random`,
  },
  'percent.calc': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Percent: X% of Y, what percent X is of Y, or percent change.',
    example: '15% of 200',
    normalize(a) {
      const mode = a.mode === 'is' || a.mode === 'change' ? a.mode : 'of';
      const aNum = Number(a.a ?? a.percent ?? a.part ?? a.from);
      const bNum = Number(a.b ?? a.of ?? a.whole ?? a.to);
      if (!Number.isFinite(aNum) || !Number.isFinite(bNum)) return fail('needs two numbers');
      const res = percentCalc({ mode, a: aNum, b: bNum });
      if (!res.ok) return fail(res.error);
      return ok({ mode, a: aNum, b: bNum });
    },
    summary: (a) => `Percent ${a.mode}: ${a.a} and ${a.b}`,
  },
  'base.convert': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Convert a number to hex, binary and octal.',
    example: 'base 255',
    normalize(a) {
      const value = cleanText(a.value, 60, { multiline: false });
      if (!value) return fail('value is empty');
      return ok({ value });
    },
    summary: (a) => `Convert ${a.value} to other bases`,
  },
  'time.epoch': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Convert a Unix timestamp or date to ISO time.',
    example: 'epoch now',
    normalize(a) {
      const value = cleanText(a.value ?? 'now', 80, { multiline: false }) || 'now';
      return ok({ value });
    },
    summary: (a) => `Convert epoch “${shorten(a.value, 40)}”`,
  },
  'time.sum': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Add up times like 1:30 2:45 into a total.',
    example: 'sum times 1:30 2:45',
    normalize(a) {
      const times = cleanText(a.times ?? a.text, 200, { multiline: false });
      if (!times) return fail('times are empty');
      return ok({ times });
    },
    summary: (a) => `Sum times “${shorten(a.times, 60)}”`,
  },
  'url.inspect': {
    risk: RISK_LOW,
    ai: true,
    cat: 'System',
    desc: 'Break a link into parts and strip tracking params.',
    example: 'inspect url https://example.com?a=1',
    normalize(a) {
      const url = cleanText(a.url, 2048, { multiline: false });
      if (!url) return fail('url is empty');
      // Allow http/https for inspection (does not open anything).
      let u;
      try { u = new URL(url); } catch { return fail('not a valid url'); }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return fail('only http(s) links');
      return ok({ url: u.href });
    },
    summary: (a) => `Inspect ${shorten(a.url, 60)}`,
  },
  'text.escape': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Show text as hex, code points, HTML entities.',
    example: 'escape hello',
    normalize(a) {
      const text = cleanText(a.text, 2000);
      if (!text) return fail('text is empty');
      return ok({ text });
    },
    summary: (a) => `Escape ${a.text.length} characters`,
  },
  'morse.decode': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Create',
    desc: 'Decode Morse code to text.',
    example: 'morse decode .... . .-.. .-.. ---',
    normalize(a) {
      const code = cleanText(a.code || a.text, 2000);
      if (!code) return fail('code is empty');
      return ok({ code });
    },
    summary: (a) => 'Morse decode',
  },
  'text.binary': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Create',
    desc: 'Convert text to binary.',
    example: 'binary hello',
    normalize(a) {
      const text = cleanText(a.text, 500);
      if (!text) return fail('text is empty');
      return ok({ text });
    },
    summary: (a) => `Binary ${a.text.length} characters`,
  },
  'text.frombinary': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Create',
    desc: 'Convert binary to text.',
    example: 'frombinary 01101000 01101001',
    normalize(a) {
      const code = cleanText(a.code || a.text, 4000);
      if (!code) return fail('code is empty');
      return ok({ code });
    },
    summary: (a) => 'Binary to text',
  },
  'text.hex': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Create',
    desc: 'Convert text to hexadecimal.',
    example: 'hex hello',
    normalize(a) {
      const text = cleanText(a.text, 500);
      if (!text) return fail('text is empty');
      return ok({ text });
    },
    summary: (a) => `Hex ${a.text.length} characters`,
  },
  'text.fromhex': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Create',
    desc: 'Convert hexadecimal to text.',
    example: 'fromhex 68 65 6c 6c 6f',
    normalize(a) {
      const code = cleanText(a.code || a.text, 4000);
      if (!code) return fail('code is empty');
      return ok({ code });
    },
    summary: (a) => 'Hex to text',
  },
  'color.convert': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Create',
    desc: 'Convert a color (#hex or rgb) to hex, rgb, hsl + contrast.',
    example: 'color #ff0000',
    normalize(a) {
      const color = cleanText(a.color, 60, { multiline: false });
      if (!color) return fail('color is empty');
      return ok({ color });
    },
    summary: (a) => `Convert color ${a.color}`,
  },
  'health.bmi': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Body mass index from weight (kg) and height (cm).',
    example: 'bmi 70 175',
    normalize(a) {
      const w = Number(a.weight ?? a.w);
      const h = Number(a.height ?? a.h);
      if (!Number.isFinite(w) || !Number.isFinite(h)) return fail('needs weight and height');
      return ok({ weight: w, height: h });
    },
    summary: (a) => `BMI for ${a.weight} kg, ${a.height} cm`,
  },
  'money.loan': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Loan payment, total interest and payoff months.',
    example: 'loan 10000 5 36',
    normalize(a) {
      const principal = Number(a.principal ?? a.p);
      const apr = Number(a.apr ?? a.rate);
      const months = Number(a.months ?? a.m);
      const extra = Number(a.extra ?? 0);
      if (!Number.isFinite(principal) || !Number.isFinite(apr) || !Number.isFinite(months)) return fail('needs principal, apr, months');
      return ok({ principal, apr, months, extra: Number.isFinite(extra) ? extra : 0 });
    },
    summary: (a) => `Loan ${a.principal} at ${a.apr}% for ${a.months} months`,
  },
  'money.split': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Split a bill among people, with optional tip.',
    example: 'split 100 4',
    normalize(a) {
      const total = Number(a.total ?? a.t);
      const people = Number(a.people ?? a.n);
      const tip = Number(a.tip ?? 0);
      if (!Number.isFinite(total) || !Number.isFinite(people)) return fail('needs total and people');
      return ok({ total, people, tip: Number.isFinite(tip) ? tip : 0 });
    },
    summary: (a) => `Split ${a.total} among ${a.people}`,
  },
  'text.lines': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Text',
    desc: 'Clean up a pasted list: trim, collapse blanks, dedupe, sort, number.',
    example: 'lines hello world',
    normalize(a) {
      const text = cleanText(a.text, 5000);
      return ok({
        text,
        trim: a.trim !== false,
        collapse: a.collapse !== false,
        dedupe: !!a.dedupe,
        sort: !!a.sort,
        number: !!a.number,
        stripBullets: !!a.stripBullets,
      });
    },
    summary: (a) => `Clean ${a.text.length} characters`,
  },
  'text.diff': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Text',
    desc: 'Compare two texts and show added and removed lines.',
    example: 'diff a vs b',
    normalize(a) {
      const aText = cleanText(a.a ?? a.left, 5000);
      const bText = cleanText(a.b ?? a.right, 5000);
      if (!aText && !bText) return fail('needs two texts');
      return ok({ a: aText, b: bText });
    },
    summary: (a) => `Diff two texts`,
  },
  'text.invisible': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Text',
    desc: 'Find and remove invisible characters that break text.',
    example: 'invisible hello',
    normalize(a) {
      const text = cleanText(a.text, 5000);
      if (!text) return fail('text is empty');
      return ok({ text });
    },
    summary: (a) => `Clean invisible chars`,
  },
  'time.zones': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Show one time in several time zones.',
    example: 'zones now Europe/London America/New_York',
    normalize(a) {
      const time = cleanText(a.time ?? 'now', 80, { multiline: false }) || 'now';
      const zones = cleanText(a.zones, 200, { multiline: false });
      if (!zones) return fail('needs time zones');
      return ok({ time, zones });
    },
    summary: (a) => `Compare zones`,
  },
  'run.pace': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Running pace, speed and splits from distance and time.',
    example: 'pace 5 25:00',
    normalize(a) {
      const distance = Number(a.distance ?? a.d);
      if (!Number.isFinite(distance)) return fail('needs distance');
      return ok({ distance, time: a.time ?? a.t, pace: a.pace, unit: a.unit === 'mi' ? 'mi' : 'km' });
    },
    summary: (a) => `Pace for ${a.distance} ${a.unit || 'km'}`,
  },
  'gym.plates': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Which plates to load on a barbell for a target weight.',
    example: 'plates 100 20',
    normalize(a) {
      const target = Number(a.target ?? a.t);
      const bar = Number(a.bar ?? a.b ?? 20);
      if (!Number.isFinite(target)) return fail('needs target weight');
      return ok({ target, bar });
    },
    summary: (a) => `Load plates to ${a.target}`,
  },
  'money.trip': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Trip fuel cost and cost per person.',
    example: 'trip 300 7 1.5 4',
    normalize(a) {
      const distance = Number(a.distance ?? a.d);
      const consumption = Number(a.consumption ?? a.c);
      const price = Number(a.price ?? a.p);
      const people = Number(a.people ?? a.n ?? 1);
      const fees = Number(a.fees ?? 0);
      if (!Number.isFinite(distance) || !Number.isFinite(consumption) || !Number.isFinite(price)) return fail('needs distance, consumption, price');
      return ok({ distance, consumption, price, people: Number.isFinite(people) ? people : 1, fees: Number.isFinite(fees) ? fees : 0, mpg: !!a.mpg });
    },
    summary: (a) => `Trip cost for ${a.distance}`,
  },
  'text.morse': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Text',
    desc: 'Encode text as Morse code.',
    example: 'morse hello',
    normalize(a) {
      const text = cleanText(a.text, 500);
      if (!text) return fail('text is empty');
      return ok({ text });
    },
    summary: (a) => `Morse encode`,
  },
  'travel.packing': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Generate a packing list from trip details.',
    example: 'packing 5 beach',
    normalize(a) {
      const nights = Number(a.nights ?? a.n ?? 1);
      const type = cleanText(a.type ?? a.t ?? 'city', 20, { multiline: false }) || 'city';
      const people = Number(a.people ?? a.p ?? 1);
      const laundry = !!a.laundry;
      return ok({ nights: Number.isFinite(nights) ? nights : 1, type, people: Number.isFinite(people) ? people : 1, laundry });
    },
    summary: (a) => `Packing list`,
  },
  'text.case': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Text',
    desc: 'Change text case: upper, lower, title, sentence, camel, snake, kebab, slug.',
    example: 'upper case hello world',
    normalize(a) {
      const mode = cleanText(a.mode, 20, { multiline: false }) || 'upper';
      const text = cleanText(a.text, 5000);
      if (!text) return fail('text is empty');
      const allowed = ['upper','lower','title','sentence','camel','pascal','snake','kebab','slug','reverse'];
      if (!allowed.includes(mode)) return fail('unknown mode');
      return ok({ mode, text });
    },
    summary: (a) => `Change case to ${a.mode} (${a.text.length} chars)`,
  },
  'text.reverse': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Text',
    desc: 'Reverse text (characters or words).',
    example: 'reverse hello world',
    normalize(a) {
      const text = cleanText(a.text, 5000);
      if (!text) return fail('text is empty');
      const byWords = !!a.byWords;
      return ok({ text, byWords });
    },
    summary: (a) => `Reverse ${a.text.length} characters`,
  },
  'roman.convert': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Convert between numbers and Roman numerals (1-3999).',
    example: 'roman 2026',
    normalize(a) {
      const value = cleanText(a.value, 20, { multiline: false });
      if (!value) return fail('value is empty');
      return ok({ value });
    },
    summary: (a) => `Roman numeral for ${a.value}`,
  },
  'password.strength': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Score a password for strength and estimate entropy.',
    example: 'password strength hunter2',
    normalize(a) {
      const text = cleanText(a.text ?? a.password, 200, { multiline: false });
      if (!text) return fail('password is empty');
      return ok({ text });
    },
    summary: (a) => `Score password (${a.text.length} chars)`,
  },
  'age.calc': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Age in years from a birth date, plus days to next birthday.',
    example: 'age 1990-05-12',
    normalize(a) {
      const date = cleanText(a.date ?? a.birthdate ?? a.birthday, 20, { multiline: false });
      if (!date) return fail('birth date is empty');
      return ok({ date });
    },
    summary: (a) => `Age from ${a.date}`,
  },
  'discount.calc': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Final price after a discount percent (and optional extra fee).',
    example: 'discount 100 20',
    normalize(a) {
      const price = Number(a.price ?? a.p);
      const percent = Number(a.percent ?? a.d);
      if (!Number.isFinite(price) || !Number.isFinite(percent)) return fail('needs price and percent');
      const extra = Number(a.extra ?? 0);
      return ok({ price, percent, extra: Number.isFinite(extra) ? extra : 0 });
    },
    summary: (a) => `Discount ${a.percent}% on ${a.price}`,
  },
  'tip.calc': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Tip amount and total, split among people.',
    example: 'tip 50 15 2',
    normalize(a) {
      const total = Number(a.total ?? a.t);
      const percent = Number(a.percent ?? a.p);
      const people = Number(a.people ?? a.n ?? 1);
      if (!Number.isFinite(total) || !Number.isFinite(percent)) return fail('needs total and percent');
      return ok({ total, percent, people: Number.isFinite(people) ? people : 1 });
    },
    summary: (a) => `Tip ${a.percent}% on ${a.total}`,
  },
  'calorie.calc': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Daily calories (BMR/TDEE) from sex, age, height, weight, activity.',
    example: 'calories m 30 175 70 1.55',
    normalize(a) {
      const sex = cleanText(a.sex, 10, { multiline: false }) || 'm';
      const age = Number(a.age);
      const height = Number(a.height);
      const weight = Number(a.weight);
      const activity = Number(a.activity ?? 1.2);
      if (!Number.isFinite(age) || !Number.isFinite(height) || !Number.isFinite(weight)) return fail('needs sex, age, height, weight');
      return ok({ sex, age, height, weight, activity: Number.isFinite(activity) ? activity : 1.2 });
    },
    summary: (a) => `Calories for ${a.sex} ${a.age}y ${a.height}cm ${a.weight}kg`,
  },
  'device.info': {
    risk: RISK_LOW,
    ai: true,
    cat: 'System',
    desc: 'Show browser, device, screen and battery info.',
    example: 'device info',
    normalize() { return ok({}); },
    summary: () => 'Show device info',
  },
  'web.search': {
    risk: RISK_LOW,
    ai: true,
    cat: 'Answers',
    desc: 'Search the live web and cite links (Tavily, no key).',
    example: 'web search skyfree app',
    normalize(a) {
      const query = cleanText(a.query, 300, { multiline: false });
      if (!query) return fail('search needs a query');
      return ok({ query });
    },
    summary: (a) => `Web search: ${shorten(a.query, 60)}`,
  },
  'weather.current': {
    risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Current weather for a place (Open-Meteo, no key).',
    example: 'weather London',
    normalize(a) { const place = cleanText(a.place || a.query || a.city, 120, { multiline: false }); if (!place) return fail('place needed'); return ok({ place }); },
    summary: (a) => `Weather: ${shorten(a.place, 40)}`,
  },
  'translate.text': {
    risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Translate text (MyMemory, no key).',
    example: 'translate hello to es',
    normalize(a) {
      const text = cleanText(a.text, 400, { multiline: false });
      const to = cleanText(a.to || a.target || 'en', 8, { multiline: false });
      const from = cleanText(a.from || 'auto', 8, { multiline: false });
      if (!text) return fail('text needed');
      return ok({ text, to, from });
    },
    summary: (a) => `Translate to ${a.to}`,
  },
  'dictionary.lookup': {
    risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Dictionary definition (no key).',
    example: 'define serendipity',
    normalize(a) { const word = cleanText(a.word || a.query, 60, { multiline: false }); if (!word) return fail('word needed'); return ok({ word }); },
    summary: (a) => `Define: ${shorten(a.word, 40)}`,
  },
  'news.headlines': {
    risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Latest headlines (Spaceflight News, no key).',
    example: 'news space',
    normalize(a) { const topic = cleanText(a.topic || a.query || '', 120, { multiline: false }); return ok({ topic }); },
    summary: (a) => `News: ${shorten(a.topic || 'top', 40)}`,
  },
  'dice.roll': {
    risk: RISK_LOW, ai: true, cat: 'Create', desc: 'Roll dice.',
    example: 'dice 6 2',
    normalize(a) { return ok({ sides: a.sides || a.die || 6, count: a.count || a.n || 1 }); },
    summary: (a) => `Roll ${a.count || 1}d${a.sides || 6}`,
  },
  'coin.flip': {
    risk: RISK_LOW, ai: true, cat: 'Create', desc: 'Flip a coin.',
    example: 'coin flip',
    normalize() { return ok({}); },
    summary: () => 'Coin flip',
  },
  'random.number': {
    risk: RISK_LOW, ai: true, cat: 'Create', desc: 'Random number in a range.',
    example: 'random 1 100 3',
    normalize(a) { return ok({ min: a.min || a.from || 1, max: a.max || a.to || 100, count: a.count || a.n || 1 }); },
    summary: (a) => `Random ${a.min || 1}-${a.max || 100}`,
  },
  'lorem.ipsum': {
    risk: RISK_LOW, ai: true, cat: 'Text', desc: 'Generate lorem ipsum text.',
    example: 'lorem 2 40',
    normalize(a) { return ok({ paragraphs: a.paragraphs || a.p || 1, words: a.words || a.w || 40 }); },
    summary: (a) => 'Lorem ipsum',
  },
  'regex.test': {
    risk: RISK_LOW, ai: true, cat: 'Text', desc: 'Test a regular expression.',
    example: 'regex \d+ abc123',
    normalize(a) {
      const pattern = cleanText(a.pattern, 200, { multiline: false });
      const text = cleanText(a.text, 2000, { multiline: true });
      const flags = cleanText(a.flags || '', 10, { multiline: false });
      if (!pattern) return fail('pattern needed');
      return ok({ pattern, text, flags });
    },
    summary: (a) => `Regex: ${shorten(a.pattern, 40)}`,
  },
  'json.validate': {
    risk: RISK_LOW, ai: true, cat: 'Text', desc: 'Validate and pretty-print JSON.',
    example: 'json validate {"a":1}',
    normalize(a) { const text = cleanText(a.text || a.json, 8000, { multiline: true }); if (!text) return fail('json needed'); return ok({ text }); },
    summary: () => 'Validate JSON',
  },
  'countdown.calc': {
    risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Countdown to a date.',
    example: 'countdown 2027-01-01',
    normalize(a) { const date = cleanText(a.date, 40, { multiline: false }); if (!date) return fail('date needed'); return ok({ date }); },
    summary: (a) => `Countdown to ${a.date}`,
  },
  'convert.temperature': {
    risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Convert temperature units.',
    example: 'temp 100 c f',
    normalize(a) { return ok({ value: a.value, from: a.from || 'c', to: a.to || 'f' }); },
    summary: (a) => `Temp ${a.from || 'c'} to ${a.to || 'f'}`,
  },
  'convert.weight': {
    risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Convert weight units.',
    example: 'weight 10 kg lb',
    normalize(a) { return ok({ value: a.value, from: a.from || 'kg', to: a.to || 'lb' }); },
    summary: (a) => `Weight ${a.from || 'kg'} to ${a.to || 'lb'}`,
  },
  'convert.speed': {
    risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Convert speed units.',
    example: 'speed 100 km/h mph',
    normalize(a) { return ok({ value: a.value, from: a.from || 'km/h', to: a.to || 'mph' }); },
    summary: (a) => `Speed ${a.from || 'km/h'} to ${a.to || 'mph'}`,
  },
  'convert.data': {
    risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Convert data sizes.',
    example: 'data 1 gb mb',
    normalize(a) { return ok({ value: a.value, from: a.from || 'gb', to: a.to || 'mb' }); },
    summary: (a) => `Data ${a.from || 'gb'} to ${a.to || 'mb'}`,
  },
  'convert.area': {
    risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Convert area units.',
    example: 'area 100 m2 ft2',
    normalize(a) { return ok({ value: a.value, from: a.from || 'm2', to: a.to || 'ft2' }); },
    summary: (a) => `Area ${a.from || 'm2'} to ${a.to || 'ft2'}`,
  },
  'convert.volume': {
    risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Convert volume units.',
    example: 'volume 1 l gal',
    normalize(a) { return ok({ value: a.value, from: a.from || 'l', to: a.to || 'gal' }); },
    summary: (a) => `Volume ${a.from || 'l'} to ${a.to || 'gal'}`,
  },
  'battery.status': {
    risk: RISK_LOW, ai: true, cat: 'System', desc: 'Battery and device status (what the browser can read).',
    example: 'battery status',
    normalize() { return ok({}); },
    summary: () => 'Battery status',
  },
  'network.status': {
    risk: RISK_LOW, ai: true, cat: 'System', desc: 'Network connection status.',
    example: 'network status',
    normalize() { return ok({}); },
    summary: () => 'Network status',
  },
  'location.whereami': {
    risk: RISK_CONFIRM, ai: true, cat: 'System', desc: 'Get current location (asks permission).',
    example: 'where am i',
    normalize() { return ok({}); },
    summary: () => 'Get location',
  },
  'notify.send': {
    risk: RISK_CONFIRM, ai: true, cat: 'System', desc: 'Send a local notification.',
    example: 'notify hello',
    normalize(a) { const text = cleanText(a.text || a.message, 200, { multiline: false }); if (!text) return fail('text needed'); return ok({ text }); },
    summary: (a) => `Notify: ${shorten(a.text, 40)}`,
  },
  'vibrate': {
    risk: RISK_LOW, ai: true, cat: 'System', desc: 'Vibrate the phone (if supported).',
    example: 'vibrate',
    normalize(a) { return ok({ ms: a.ms || a.duration || 200 }); },
    summary: (a) => `Vibrate ${a.ms || 200}ms`,
  },
  'image.compress': {
    risk: RISK_LOW, ai: true, cat: 'Create', desc: 'Calculate compressed image dimensions (canvas).',
    example: 'image compress 1920 1080 800',
    normalize(a) { return ok({ width: a.width, height: a.height, maxWidth: a.maxWidth || a.max || 800 }); },
    summary: (a) => `Compress image to ${a.maxWidth || 800}px`,
  },
  'number.words': { risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Say a number in words.', example: 'number words 1234', normalize(a) { const v = cleanText(a.value ?? a.number ?? '', 40, { multiline: false }); if (!v) return fail('number needed'); return ok({ value: v }); }, summary: (a) => `Number to words: ${a.value}` },
  'lucky.numbers': { risk: RISK_LOW, ai: true, cat: 'Create', desc: 'Pick lucky numbers.', example: 'lucky numbers 6', normalize(a) { return ok({ count: a.count || a.n || 6, max: a.max || 49 }); }, summary: (a) => `Lucky numbers ${a.count || 6}` },
  'color.palette': { risk: RISK_LOW, ai: true, cat: 'Create', desc: 'Make a color palette from a seed color.', example: 'palette #3366ff', normalize(a) { const color = cleanText(a.color || a.seed || '#3366ff', 20, { multiline: false }); return ok({ color }); }, summary: (a) => `Palette from ${a.color}` },
  'name.ideas': { risk: RISK_LOW, ai: true, cat: 'Create', desc: 'Name ideas for a pet, baby or brand.', example: 'name ideas for a cat', normalize(a) { const kind = cleanText(a.kind || a.type || 'pet', 20, { multiline: false }); return ok({ kind }); }, summary: (a) => `Name ideas: ${a.kind}` },
  'story.starter': { risk: RISK_LOW, ai: true, cat: 'Create', desc: 'A story or poem starter in a chosen style.', example: 'story starter mystery', normalize(a) { const genre = cleanText(a.genre || a.style || 'mystery', 20, { multiline: false }); return ok({ genre }); }, summary: (a) => `Story starter: ${a.genre}` },
  'sleep.calc': { risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Sleep cycle calculator: bedtimes or wake times.', example: 'sleep 07:00', normalize(a) { const time = cleanText(a.time, 10, { multiline: false }); const mode = a.mode === 'wake' ? 'waketime' : 'bedtime'; return ok({ time, mode }); }, summary: (a) => `Sleep cycles for ${a.time}` },
  'water.calc': { risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Daily water intake from body weight.', example: 'water 70', normalize(a) { const weight = Number(a.weight ?? a.w); if (!Number.isFinite(weight)) return fail('weight needed'); return ok({ weight }); }, summary: (a) => `Water for ${a.weight} kg` },
  'workout.plan': { risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'A simple workout plan.', example: 'workout 30 beginner', normalize(a) { return ok({ minutes: a.minutes || a.m || 30, level: a.level || 'beginner' }); }, summary: (a) => `Workout ${a.minutes || 30} min` },
  'study.plan': { risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'A study plan for a topic.', example: 'study plan 7 math', normalize(a) { return ok({ days: a.days || a.d || 7, topic: a.topic || 'general' }); }, summary: (a) => `Study plan ${a.days || 7} days` },
  'study.flashcards': { risk: RISK_LOW, ai: true, cat: 'Text', desc: 'Make flashcards from notes (term: def).', example: 'flashcards: term: def', normalize(a) { const text = cleanText(a.text || a.notes, 5000); if (!text) return fail('text needed'); return ok({ text }); }, summary: () => 'Flashcards from notes' },
  'study.quiz': { risk: RISK_LOW, ai: true, cat: 'Text', desc: 'Make a quiz from notes.', example: 'quiz: a b c', normalize(a) { const text = cleanText(a.text || a.notes, 5000); if (!text) return fail('text needed'); return ok({ text }); }, summary: () => 'Quiz from notes' },
  'writing.rewrite': { risk: RISK_LOW, ai: true, cat: 'Text', desc: 'Rewrite text in a simpler way.', example: 'rewrite: hello world', normalize(a) { const text = cleanText(a.text, 5000); if (!text) return fail('text needed'); return ok({ text, mode: a.mode || 'simple' }); }, summary: () => 'Rewrite text' },
  'writing.shorten': { risk: RISK_LOW, ai: true, cat: 'Text', desc: 'Shorten text.', example: 'shorten: long text here', normalize(a) { const text = cleanText(a.text, 5000); if (!text) return fail('text needed'); return ok({ text }); }, summary: () => 'Shorten text' },
  'writing.tone': { risk: RISK_LOW, ai: true, cat: 'Text', desc: 'Change the tone of text.', example: 'tone formal: hi there', normalize(a) { const text = cleanText(a.text, 5000); if (!text) return fail('text needed'); return ok({ text, tone: a.tone || 'formal' }); }, summary: (a) => `Tone: ${a.tone || 'formal'}` },
  'writing.caption': { risk: RISK_LOW, ai: true, cat: 'Text', desc: 'Write a social caption with hashtags.', example: 'caption: sunset beach', normalize(a) { const text = cleanText(a.text, 500); if (!text) return fail('text needed'); return ok({ text }); }, summary: () => 'Caption' },
  'writing.bio': { risk: RISK_LOW, ai: true, cat: 'Text', desc: 'Write a short bio.', example: 'bio: developer', normalize(a) { const text = cleanText(a.text, 200); if (!text) return fail('text needed'); return ok({ text }); }, summary: () => 'Bio' },
  'code.explain': { risk: RISK_LOW, ai: true, cat: 'Text', desc: 'Explain a code snippet.', example: 'explain code: x = 1', normalize(a) { const code = cleanText(a.code || a.text, 5000); if (!code) return fail('code needed'); return ok({ code }); }, summary: () => 'Explain code' },
  'code.format': { risk: RISK_LOW, ai: true, cat: 'Text', desc: 'Format code with indentation.', example: 'format code: x=1;y=2', normalize(a) { const code = cleanText(a.code || a.text, 5000); if (!code) return fail('code needed'); return ok({ code }); }, summary: () => 'Format code' },
  'doc.email': { risk: RISK_LOW, ai: true, cat: 'Text', desc: 'Draft an email from notes.', example: 'draft email about meeting', normalize(a) { const notes = cleanText(a.notes || a.text, 2000); if (!notes) return fail('notes needed'); return ok({ notes }); }, summary: () => 'Draft email' },
  'doc.message': { risk: RISK_LOW, ai: true, cat: 'Text', desc: 'Draft a short message from notes.', example: 'draft message hi', normalize(a) { const notes = cleanText(a.notes || a.text, 1000); if (!notes) return fail('notes needed'); return ok({ notes }); }, summary: () => 'Draft message' },
  'doc.checklist': { risk: RISK_LOW, ai: true, cat: 'Text', desc: 'Turn notes into a checklist.', example: 'checklist: buy milk; call bank', normalize(a) { const text = cleanText(a.text || a.notes, 5000); if (!text) return fail('text needed'); return ok({ text }); }, summary: () => 'Checklist' },
  'money.expense': { risk: RISK_LOW, ai: true, cat: 'Vault', desc: 'Log a simple expense as a note.', example: 'expense 5 coffee', normalize(a) { const text = cleanText(a.text || a.note, 200, { multiline: false }); if (!text) return fail('text needed'); return ok({ text }); }, summary: () => 'Log expense' },
  'money.budget': { risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Budget a total over days.', example: 'budget 1000 30', normalize(a) { return ok({ income: a.income || a.total || a.amount, days: a.days || a.d || 30 }); }, summary: () => 'Budget' },
  'travel.daytrip': { risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Plan a simple day trip.', example: 'daytrip Paris', normalize(a) { const city = cleanText(a.city || a.place || a.text, 80, { multiline: false }); if (!city) return fail('city needed'); return ok({ city }); }, summary: (a) => `Day trip: ${a.city}` },
  'reading.time': { risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Estimate reading time for text.', example: 'reading time: long text here', normalize(a) { const text = cleanText(a.text, 5000); if (!text) return fail('text needed'); return ok({ text }); }, summary: () => 'Reading time' },
  'image.resize': { risk: RISK_LOW, ai: true, cat: 'Create', desc: 'Calculate resized image dimensions.', example: 'resize 1920 1080 800', normalize(a) { return ok({ width: a.width, height: a.height, max: a.max || a.maxWidth || 800 }); }, summary: () => 'Resize image' },
  'voice.record': { risk: RISK_LOW, ai: true, cat: 'System', desc: 'Voice recorder (browser).', example: 'record voice', normalize() { return ok({}); }, summary: () => 'Voice recorder' },
  'sound.level': { risk: RISK_LOW, ai: true, cat: 'System', desc: 'Show sound level from the microphone.', example: 'sound level', normalize() { return ok({}); }, summary: () => 'Sound level' },
  'screen.info': { risk: RISK_LOW, ai: true, cat: 'System', desc: 'Screen size and info.', example: 'screen info', normalize() { return ok({}); }, summary: () => 'Screen info' },
  'clipboard.history': { risk: RISK_LOW, ai: true, cat: 'System', desc: 'Show recent clipboard history.', example: 'clipboard history', normalize() { return ok({}); }, summary: () => 'Clipboard history' },
  'speech.toText': { risk: RISK_LOW, ai: true, cat: 'System', desc: 'Speech to text with the browser engine.', example: 'speech to text', normalize() { return ok({}); }, summary: () => 'Speech to text' },
  'qr.read': { risk: RISK_LOW, ai: true, cat: 'System', desc: 'Read a QR code from an image.', example: 'qr read', normalize() { return ok({}); }, summary: () => 'Read QR code' },
  'crypto.price': { risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Crypto price (Coinbase, no key).', example: 'crypto btc usd', normalize(a) { const coin = cleanText(a.coin || a.symbol || a.base || 'btc', 10, { multiline: false }).toUpperCase(); const quote = cleanText(a.quote || a.currency || 'usd', 10, { multiline: false }).toUpperCase(); return ok({ coin, quote }); }, summary: (a) => `Crypto ${a.coin}/${a.quote}` },
  'gold.price': { risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Gold spot price (no key).', example: 'gold price', normalize() { return ok({}); }, summary: () => 'Gold price' },
  'tv.search': { risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Search TV shows (TVMaze, no key).', example: 'tv search friends', normalize(a) { const query = cleanText(a.query || a.q, 120, { multiline: false }); if (!query) return fail('query needed'); return ok({ query }); }, summary: (a) => `TV search: ${a.query}` },
  'book.search': { risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Search books (Open Library, no key).', example: 'book search hobbit', normalize(a) { const query = cleanText(a.query || a.q, 120, { multiline: false }); if (!query) return fail('query needed'); return ok({ query }); }, summary: (a) => `Book search: ${a.query}` },
  'recipe.search': { risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Search recipes (TheMealDB, no key).', example: 'recipe pasta', normalize(a) { const query = cleanText(a.query || a.q, 120, { multiline: false }); if (!query) return fail('query needed'); return ok({ query }); }, summary: (a) => `Recipe: ${a.query}` },
  'joke.random': { risk: RISK_LOW, ai: true, cat: 'Create', desc: 'A random joke (JokeAPI, no key).', example: 'joke', normalize() { return ok({}); }, summary: () => 'Random joke' },
  'quote.random': { risk: RISK_LOW, ai: true, cat: 'Create', desc: 'A random quote (no key).', example: 'quote', normalize() { return ok({}); }, summary: () => 'Random quote' },
  'bible.verse': { risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'A Bible verse (no key).', example: 'verse John 3:16', normalize(a) { const ref = cleanText(a.ref || a.reference || a.verse, 80, { multiline: false }); if (!ref) return fail('reference needed'); return ok({ ref }); }, summary: (a) => `Verse: ${a.ref}` },
  'sun.times': { risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Sunrise and sunset for a location.', example: 'sun times 52.5 13.4', normalize(a) { return ok({ lat: a.lat, lng: a.lng || a.lon }); }, summary: () => 'Sun times' },
  'air.quality': { risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Air quality for a place.', example: 'air quality Berlin', normalize(a) { const place = cleanText(a.place || a.city || a.query, 120, { multiline: false }); if (!place) return fail('place needed'); return ok({ place }); }, summary: (a) => `Air quality: ${a.place}` },
  'ip.info': { risk: RISK_LOW, ai: true, cat: 'System', desc: 'Your IP and location info.', example: 'ip info', normalize() { return ok({}); }, summary: () => 'IP info' },
  'holidays.list': { risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Public holidays for a country and year.', example: 'holidays US 2026', normalize(a) { const country = cleanText(a.country || a.cc, 5, { multiline: false }).toUpperCase(); const year = Number(a.year) || new Date().getFullYear(); return ok({ country, year }); }, summary: (a) => `Holidays ${a.country} ${a.year}` },
  'url.summarize': { risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Summarize a web page from a URL.', example: 'summarize https://example.com', normalize(a) { const url = cleanText(a.url, 2048, { multiline: false }); if (!url) return fail('url needed'); return ok({ url }); }, summary: (a) => `Summarize: ${a.url}` },
  'knowledge.country': { risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Country facts.', example: 'country Germany', normalize(a) { const name = cleanText(a.name || a.country || a.query, 80, { multiline: false }); if (!name) return fail('country needed'); return ok({ name }); }, summary: (a) => `Country: ${a.name}` },
  'knowledge.rhymes': { risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Find rhymes for a word.', example: 'rhyme time', normalize(a) { const word = cleanText(a.word || a.text, 40, { multiline: false }); if (!word) return fail('word needed'); return ok({ word }); }, summary: (a) => `Rhymes: ${a.word}` },
  'knowledge.synonyms': { risk: RISK_LOW, ai: true, cat: 'Answers', desc: 'Synonyms for a word.', example: 'synonyms happy', normalize(a) { const word = cleanText(a.word || a.text, 40, { multiline: false }); if (!word) return fail('word needed'); return ok({ word }); }, summary: (a) => `Synonyms: ${a.word}` },
  'quiz.trivia': { risk: RISK_LOW, ai: true, cat: 'Create', desc: 'A trivia quiz question (Open Trivia DB).', example: 'trivia', normalize() { return ok({}); }, summary: () => 'Trivia' },
};

// Order used by the Tools tab and by prompts.
export const CATEGORIES = ['Vault', 'System', 'Answers', 'Create', 'Text'];

export function toolCatalog() {
  return Object.entries(TOOLS).map(([id, def]) => ({
    id,
    cat: def.cat,
    risk: def.risk,
    desc: def.desc,
    example: def.example,
  }));
}

function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  if (s < 60) return `${s} sec`;
  if (s < 3600) {
    const m = Math.floor(s / 60);
    const r = s % 60;
    return r ? `${m} min ${r} sec` : `${m} min`;
  }
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function normalizeAction(raw, { fromAI = false } = {}) {
  if (!raw || typeof raw !== 'object' || typeof raw.tool !== 'string') {
    return { ok: false, error: 'not an action' };
  }
  // Alias: app.open is the same tool as open.app.
  const toolName = raw.tool === 'app.open' ? 'open.app' : raw.tool;
  const def = TOOLS[toolName];
  if (!def) return { ok: false, error: `unknown tool “${shorten(raw.tool, 40)}”` };
  if (fromAI && !def.ai) return { ok: false, error: `the model may not use ${raw.tool}` };
  const argsIn = raw.args && typeof raw.args === 'object' && !Array.isArray(raw.args) ? raw.args : {};
  const res = def.normalize(argsIn);
  if (!res.ok) return { ok: false, error: `${toolName}: ${res.error}` };
  const action = { tool: toolName, args: res.args, risk: def.risk, summary: def.summary(res.args) };
  return { ok: true, action };
}

// Run one normalized action with the UI adapter. Never throws.
export async function executeAction(action, env) {
  const a = action.args || {};
  try {
    switch (action.tool) {
      case 'note.create':
        return await env.createNote(a);
      case 'note.search':
        return await env.searchNotes(a);
      case 'todo.add':
        return await env.addTodo(a);
      case 'timer.set':
        return await env.setTimer(a);
      case 'reminder.set':
        return await env.setReminder(a);
      case 'clipboard.copy':
        return await env.copyText(a);
      case 'clipboard.read':
        return await env.readClipboard(a);
      case 'share.text':
        return await env.share(a);
      case 'open.url':
        return await env.openUrl(a.url);
      case 'open.app':
        return await env.openApp(a.name, a.query);
      case 'search.web':
        return await env.openSearch(a.query);
      case 'draft.email': {
        const href = buildMailto(a);
        return href ? await env.openMailto(href) : { ok: false, message: 'Bad email draft.' };
      }
      case 'draft.sms': {
        const href = buildSms(a);
        return href ? await env.openSms(href) : { ok: false, message: 'Bad text draft.' };
      }
      case 'call.dial': {
        const href = buildTel(a);
        return href ? await env.dial(href, a.to) : { ok: false, message: 'Bad phone number.' };
      }
      case 'maps.search': {
        const href = buildMaps(a.query);
        return href ? await env.openMaps(href, a.query) : { ok: false, message: 'Bad place.' };
      }
      case 'whatsapp.message': {
        const href = buildWhatsApp(a);
        return href ? await env.openWhatsapp(href, a.to) : { ok: false, message: 'Bad WhatsApp draft.' };
      }
      case 'calendar.event':
        return await env.addEvent(a);
      case 'calc.eval':
        return await env.calc(a);
      case 'convert.unit':
        return await env.convert(a);
      case 'fx.convert':
        return await env.fxConvert(a);
      case 'wiki.lookup':
        return await env.wikiLookup(a);
      case 'date.calc':
        return await env.dateCalc(a);
      case 'text.stats':
        return await env.textStats(a);
      case 'json.format':
        return await env.formatJson(a);
      case 'qr.create':
        return await env.showQr(a);
      case 'speak.text':
        return await env.speak(a);
      case 'password.generate':
        return await env.makePassword(a);
      case 'hash.text':
        return await env.hashText(a);
      case 'base64':
        return await env.encodeBase64(a);
      case 'uuid.generate':
        return await env.makeUuid(a);
      case 'random.pick':
        return await env.pickRandom(a);
      case 'percent.calc':
        return await env.percentCalc(a);
      case 'base.convert':
        return await env.baseConvert(a);
      case 'time.epoch':
        return await env.epochConvert(a);
      case 'time.sum':
        return await env.timeSum(a);
      case 'url.inspect':
        return await env.urlInspect(a);
      case 'text.escape':
        return await env.textEscape(a);
      case 'morse.decode':
        return await env.morseDecode(a);
      case 'text.binary':
        return await env.textToBinary(a);
      case 'text.frombinary':
        return await env.binaryToText(a);
      case 'text.hex':
        return await env.textToHex(a);
      case 'text.fromhex':
        return await env.hexToText(a);
      case 'color.convert':
        return await env.colorConvert(a);
      case 'health.bmi':
        return await env.bmiCalc(a);
      case 'money.loan':
        return await env.loanCalc(a);
      case 'money.split':
        return await env.billSplit(a);
      case 'text.lines':
        return await env.lineFix(a);
      case 'text.diff':
        return await env.textDiff(a);
      case 'text.invisible':
        return await env.invisibleClean(a);
      case 'time.zones':
        return await env.zoneCompare(a);
      case 'run.pace':
        return await env.paceCalc(a);
      case 'gym.plates':
        return await env.plateLoad(a);
      case 'money.trip':
        return await env.tripCost(a);
      case 'text.morse':
        return await env.morseEncode(a);
      case 'travel.packing':
        return await env.packingList(a);
      case 'text.case':
        return await env.caseChange(a);
      case 'text.reverse':
        return await env.reverseText(a);
      case 'roman.convert':
        return await env.romanConvert(a);
      case 'password.strength':
        return await env.passwordStrength(a);
      case 'age.calc':
        return await env.ageCalc(a);
      case 'discount.calc':
        return await env.discountCalc(a);
      case 'tip.calc':
        return await env.tipCalc(a);
      case 'calorie.calc':
        return await env.calorieCalc(a);
      case 'device.info':
        return await env.deviceInfo(a);
      case 'web.search':
        return await env.webSearch(a);
      case 'weather.current':
        return await env.weatherCurrent(a);
      case 'translate.text':
        return await env.translateText(a);
      case 'dictionary.lookup':
        return await env.dictionaryLookup(a);
      case 'news.headlines':
        return await env.newsHeadlines(a);
      case 'dice.roll':
        return await env.diceRoll(a);
      case 'coin.flip':
        return await env.coinFlip(a);
      case 'random.number':
        return await env.randomNumber(a);
      case 'lorem.ipsum':
        return await env.loremIpsum(a);
      case 'regex.test':
        return await env.regexTest(a);
      case 'json.validate':
        return await env.jsonValidate(a);
      case 'countdown.calc':
        return await env.countdownCalc(a);
      case 'convert.temperature':
        return await env.convertTemperature(a);
      case 'convert.weight':
        return await env.convertWeight(a);
      case 'convert.speed':
        return await env.convertSpeed(a);
      case 'convert.data':
        return await env.convertData(a);
      case 'convert.area':
        return await env.convertArea(a);
      case 'convert.volume':
        return await env.convertVolume(a);
      case 'battery.status':
        return await env.batteryStatus(a);
      case 'network.status':
        return await env.networkStatus(a);
      case 'location.whereami':
        return await env.locationWhereami(a);
      case 'notify.send':
        return await env.notifySend(a);
      case 'vibrate':
        return await env.vibrate(a);
      case 'image.compress':
        return await env.imageCompress(a);
      case 'number.words': return await env.numberWords(a);
      case 'lucky.numbers': return await env.luckyNumbers(a);
      case 'color.palette': return await env.colorPalette(a);
      case 'name.ideas': return await env.nameIdeas(a);
      case 'story.starter': return await env.storyStarter(a);
      case 'sleep.calc': return await env.sleepCalc(a);
      case 'water.calc': return await env.waterCalc(a);
      case 'workout.plan': return await env.workoutPlan(a);
      case 'study.plan': return await env.studyPlan(a);
      case 'study.flashcards': return await env.studyFlashcards(a);
      case 'study.quiz': return await env.studyQuiz(a);
      case 'writing.rewrite': return await env.writingRewrite(a);
      case 'writing.shorten': return await env.writingShorten(a);
      case 'writing.tone': return await env.writingTone(a);
      case 'writing.caption': return await env.writingCaption(a);
      case 'writing.bio': return await env.writingBio(a);
      case 'code.explain': return await env.codeExplain(a);
      case 'code.format': return await env.codeFormat(a);
      case 'doc.email': return await env.docEmail(a);
      case 'doc.message': return await env.docMessage(a);
      case 'doc.checklist': return await env.docChecklist(a);
      case 'money.expense': return await env.moneyExpense(a);
      case 'money.budget': return await env.moneyBudget(a);
      case 'travel.daytrip': return await env.travelDaytrip(a);
      case 'reading.time': return await env.readingTime(a);
      case 'image.resize': return await env.imageResize(a);
      case 'voice.record': return await env.voiceRecord(a);
      case 'sound.level': return await env.soundLevel(a);
      case 'screen.info': return await env.screenInfo(a);
      case 'clipboard.history': return await env.clipboardHistory(a);
      case 'speech.toText': return await env.speechToText(a);
      case 'qr.read': return await env.qrRead(a);
      case 'crypto.price': return await env.cryptoPrice(a);
      case 'gold.price': return await env.goldPrice(a);
      case 'tv.search': return await env.tvSearch(a);
      case 'book.search': return await env.bookSearch(a);
      case 'recipe.search': return await env.recipeSearch(a);
      case 'joke.random': return await env.jokeRandom(a);
      case 'quote.random': return await env.quoteRandom(a);
      case 'bible.verse': return await env.bibleVerse(a);
      case 'sun.times': return await env.sunTimes(a);
      case 'air.quality': return await env.airQuality(a);
      case 'ip.info': return await env.ipInfo(a);
      case 'holidays.list': return await env.holidaysList(a);
      case 'url.summarize': return await env.urlSummarize(a);
      case 'knowledge.country': return await env.knowledgeCountry(a);
      case 'knowledge.rhymes': return await env.knowledgeRhymes(a);
      case 'knowledge.synonyms': return await env.knowledgeSynonyms(a);
      case 'quiz.trivia': return await env.quizTrivia(a);
      default:
        return { ok: false, message: 'Unknown action.' };
    }
  } catch (err) {
    return { ok: false, message: 'Action failed: ' + shorten(err && err.message ? err.message : String(err), 80) };
  }
}

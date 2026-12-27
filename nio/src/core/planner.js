// Nio Brain: the built-in planner. No key, no network, no download.
// Turns short commands into tool actions. It runs when the on-device mind is
// not loaded, when the user picks "Brain only", or when every model fails.

import { shorten } from './actions.js';
import { evalMath, convertUnit, normalizeCurrency, formatNumber } from './toolkit.js';

const DURATION_RE = /(\d+(?:\.\d+)?)\s*(seconds?|secs?|sec|s|minutes?|mins?|min|m|hours?|hrs?|hr|h)\b/i;
const PHONE = '\\+?\\d[\\d\\s().\\-]{3,}\\d';

export function parseDurationSeconds(text) {
  if (typeof text !== 'string') return null;
  const m = DURATION_RE.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = m[2].toLowerCase();
  if (unit.startsWith('h')) return Math.round(n * 3600);
  if (unit.startsWith('m')) return Math.round(n * 60);
  return Math.round(n);
}

// Returns minutes from now (1..10080) or null.
export function parseWhenMinutes(text, now = Date.now()) {
  const s = String(text ?? '').trim().toLowerCase();
  const inMatch = /^in\s+(.+)$/.exec(s);
  if (inMatch) {
    const secs = parseDurationSeconds(inMatch[1]);
    if (!secs) return null;
    return Math.min(10080, Math.max(1, Math.round(secs / 60)));
  }
  const atMatch = /^(?:at\s+|@\s*)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(s);
  if (atMatch) {
    let hour = Number(atMatch[1]);
    const minute = atMatch[2] ? Number(atMatch[2]) : 0;
    const suffix = atMatch[3];
    if (hour > 23 || minute > 59) return null;
    if (suffix === 'pm' && hour < 12) hour += 12;
    if (suffix === 'am' && hour === 12) hour = 0;
    if (!suffix && hour <= 7) hour += 12; // "at 7" usually means 7 pm
    const d = new Date(now);
    d.setHours(hour, minute, 0, 0);
    if (d.getTime() <= now) d.setDate(d.getDate() + 1);
    const mins = Math.max(1, Math.round((d.getTime() - now) / 60000));
    return Math.min(10080, mins);
  }
  return null;
}

const HELP = [
  'Nio Brain needs no key and no internet. Try:',
  '• note: buy milk · add book a table to my list',
  '• timer 10 minutes · remind me to stretch in 30 minutes',
  '• what is 15% of 80 · convert 10 km to miles · 20 usd to eur',
  '• days until 2027-01-01 · password 20 · sha256 of hello · new uuid',
  '• qr https://example.com · say good morning · word count: …',
  '• wikipedia Mercury · find in my notes milk',
  '• email, text, call, whatsapp, maps, event: Dentist on 2026-12-31 at 15:00',
  '• open example.com · search for rain tomorrow · copy / share / paste / help',
  'Load Nio Mind in Settings for open questions. It runs on this phone.',
].join('\n');

const FALLBACK = [
  'I am offline right now, but I can still run simple commands.',
  'Try “note: …”, “timer 5 minutes”, or “help”.',
].join('\n');

function say(text, actions = []) {
  return { say: text, actions, mode: 'local' };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function parseEvent(text) {
  const m = /^(?:event|calendar(?:\s+event)?)\s*[:\-]\s*(.+?)\s+on\s+(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?(?:\s+for\s+(\d+)\s*(min|minutes?|m|h|hours?))?$/i.exec(text.trim());
  if (!m) return null;
  const title = m[1].trim();
  let hour = m[5] ? Number(m[5]) : 9;
  const minute = m[6] ? Number(m[6]) : 0;
  const suffix = (m[7] || '').toLowerCase();
  if (suffix === 'pm' && hour < 12) hour += 12;
  if (suffix === 'am' && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  const months = [m[2], pad2(Number(m[3])), pad2(Number(m[4]))];
  const start = `${months[0]}-${months[1]}-${months[2]} ${pad2(hour)}:${pad2(minute)}`;
  const unit = (m[9] || 'min').toLowerCase();
  const n = Number(m[8] || 60);
  const minutes = unit.startsWith('h') ? n * 60 : n;
  return { title, start, minutes };
}

function isDate(s) {
  return /^\d{4}-\d{1,2}-\d{1,2}$/.test(s);
}

function normalizeMathWords(text) {
  return text
    .replace(/(\d+(?:\.\d+)?)\s*%\s*of\s+/gi, '$1/100*')
    .replace(/\bplus\b/gi, '+')
    .replace(/\bminus\b/gi, '-')
    .replace(/\b(?:times|multiplied by)\b/gi, '*')
    .replace(/\bdivided by\b/gi, '/')
    .replace(/\bsquare root of\s+/gi, 'sqrt');
}

export function planLocal(input, { now = Date.now() } = {}) {
  const text = String(input ?? '').trim();
  if (!text) return say(FALLBACK);
  const low = text.toLowerCase();

  if (/^(help|what can you do\??|commands\??|tools\??)$/i.test(low)) {
    return say(HELP);
  }

  // Timer
  if (/^(?:set\s+|start\s+)?(?:a\s+)?timer\b/i.test(low)) {
    const secs = parseDurationSeconds(text);
    if (!secs) return say('Tell me how long, for example: “timer 10 minutes”.');
    if (secs > 86400) return say('The longest timer is 24 hours.');
    return say(`Timer set for ${shorten(text.replace(/^.*?timer\s*/i, '') || `${secs} seconds`, 40)}.`, [
      { tool: 'timer.set', args: { seconds: secs, label: 'Timer' } },
    ]);
  }

  // Reminder
  const remind = /^remind me (?:to\s+)?(.+)$/i.exec(text);
  if (remind) {
    const body = remind[1].trim();
    const split = /^(.*?)\s+(in\s+.+|at\s+.+|@\s*.+)$/i.exec(body);
    if (split) {
      const what = split[1].trim().replace(/[,.]+$/, '');
      const mins = parseWhenMinutes(split[2], now);
      if (mins && what) {
        return say(`Reminder set for ${mins} minute${mins === 1 ? '' : 's'} from now: “${shorten(what, 60)}”.`, [
          { tool: 'reminder.set', args: { text: what, inMinutes: mins } },
        ]);
      }
    }
    return say('Tell me when, for example: “remind me to call mom in 30 minutes” or “remind me to stretch at 3pm”.');
  }

  // Note
  const note = /^(?:new\s+)?note\s*[:\-]?\s+(.+)$/i.exec(text) || /^(?:write down|take a note|save (?:a )?note)\s*[:\-]?\s*(.+)$/i.exec(text);
  if (note) {
    const body = note[1].trim();
    if (!body) return say('What should the note say?');
    return say(`Saved a note: “${shorten(body, 60)}”.`, [{ tool: 'note.create', args: { text: body } }]);
  }

  // Search the vault
  const vaultSearch = /^(?:find|search|look(?:\s+up)?)\s+(?:in\s+)?(?:my\s+)?(?:notes?|vault|lists?)(?:\s+for)?\s+(.+)$/i.exec(text);
  if (vaultSearch) {
    return say(`Searching your vault for “${shorten(vaultSearch[1], 50)}”.`, [
      { tool: 'note.search', args: { query: vaultSearch[1].trim() } },
    ]);
  }

  // Todo
  const todoToList = /^(?:add\s+)?(.+?)\s+to\s+(?:my\s+)?(?:to-?do\s*|shopping\s*|task\s*)?list$/i.exec(text);
  const todoShort = /^(?:todo|task)\s*[:\-]?\s+(.+)$/i.exec(text);
  const todoBody = todoToList ? todoToList[1].trim() : todoShort ? todoShort[1].trim() : '';
  if (todoBody) {
    return say(`Added to your list: “${shorten(todoBody, 60)}”.`, [{ tool: 'todo.add', args: { text: todoBody } }]);
  }

  // Clipboard
  const copy = /^(?:copy|copy this)\s*[:\-]?\s+(.+)$/i.exec(text);
  if (copy) return say(`Ready to copy ${copy[1].length} characters. Confirm to write to the clipboard.`, [{ tool: 'clipboard.copy', args: { text: copy[1].trim() } }]);
  if (/^(?:paste|read (?:the )?clipboard|show (?:the )?clipboard)$/i.test(low)) {
    return say('Reading the clipboard…', [{ tool: 'clipboard.read', args: {} }]);
  }
  const share = /^share\s*[:\-]?\s+(.+)$/i.exec(text);
  if (share) return say(`Ready to share “${shorten(share[1], 50)}”. Confirm to open the share sheet.`, [{ tool: 'share.text', args: { text: share[1].trim() } }]);

  // WhatsApp (before sms: "message" is also sms)
  const wa = new RegExp(`^whatsapp\\s+(${PHONE})(?:\\s+(.+))?$`, 'i').exec(text);
  if (wa) {
    return say(`WhatsApp draft to ${wa[1].trim()}. Confirm to open it.`, [
      { tool: 'whatsapp.message', args: { to: wa[1].trim(), text: (wa[2] || '').trim() } },
    ]);
  }

  // Email, SMS, call
  const email = /^(?:email|mail)\s+(\S+@\S+)(?:\s+(?:about|saying|re:?)\s+(.+))?$/i.exec(text);
  if (email) {
    return say(`Email draft to ${email[1]}. I will open it so you can check and send.`, [
      { tool: 'draft.email', args: { to: email[1], subject: (email[2] || '').trim(), body: '' } },
    ]);
  }
  const sms = new RegExp(`^(?:text|sms|message)\\s+(${PHONE})(?:\\s+(?:saying|about|that)?\\s*(.+))?$`, 'i').exec(text);
  if (sms) {
    return say(`Text draft to ${sms[1].trim()}. I will open it so you can check and send.`, [
      { tool: 'draft.sms', args: { to: sms[1].trim(), body: (sms[2] || '').trim() } },
    ]);
  }
  const call = new RegExp(`^(?:call|dial)\\s+(${PHONE})$`, 'i').exec(text);
  if (call) {
    return say(`Ready to call ${call[1].trim()}. Confirm to open the dialer.`, [{ tool: 'call.dial', args: { to: call[1].trim() } }]);
  }

  // Maps
  const maps = /^(?:maps?|directions?|find on map|map of)\s+(?:for\s+|to\s+)?(.+)$/i.exec(text);
  if (maps) {
    return say(`Ready to open maps for “${shorten(maps[1], 50)}”. Confirm to open it.`, [
      { tool: 'maps.search', args: { query: maps[1].trim() } },
    ]);
  }

  // Calendar event
  const event = parseEvent(text);
  if (event) {
    return say(`Event ready: “${shorten(event.title, 50)}” on ${event.start}. Confirm to save the calendar file.`, [
      { tool: 'calendar.event', args: event },
    ]);
  }
  if (/^(?:event|calendar)\b/i.test(low)) {
    return say('Write events like this: “event: Dentist on 2026-12-31 at 15:00 for 60 minutes”.');
  }

  // Math
  const mathInput = normalizeMathWords(text);
  const mathTrigger = /^(?:calculate|calc|what is|what's|how much is|solve|compute|equals?)\b/i.test(text) || /^[\d\s+\-*/^().%×÷x,]+$/i.test(text);
  if (mathTrigger && /[0-9]/.test(mathInput) && /[+\-*/^%]|sqrt|sin|cos|tan|log|ln|exp/.test(mathInput)) {
    const expression = mathInput.replace(/^(?:calculate|calc|what\s+is|what's|how\s+much\s+is|solve|compute|equals?)\b/i, '').trim();
    const res = evalMath(expression);
    if (res.ok) {
      return say(`${shorten(expression, 60)} = ${formatNumber(res.value)}`, [
        { tool: 'calc.eval', args: { expression } },
      ]);
    }
  }

  // Money conversion
  const fx = /^(?:convert\s+|exchange\s+)?(\d+(?:\.\d+)?)\s+([a-z$€£¥₹]+)\s+(?:to|in|into)\s+([a-z]+)$/i.exec(text);
  if (fx) {
    const from = normalizeCurrency(fx[2]);
    const to = normalizeCurrency(fx[3]);
    if (from && to) {
      return say(`Converting ${fx[1]} ${from.toUpperCase()} to ${to.toUpperCase()}…`, [
        { tool: 'fx.convert', args: { amount: Number(fx[1]), from, to } },
      ]);
    }
  }

  // Unit conversion
  const unit = /^(?:convert\s+|how many\s+)?(-?\d+(?:\.\d+)?)\s*([a-z°/"' ]+?)\s+(?:to|in|into|as)\s+([a-z0-9°/"']+)$/i.exec(text);
  if (unit) {
    const res = convertUnit(Number(unit[1]), unit[2], unit[3]);
    if (res.ok) {
      return say(`${unit[1]} ${unit[2].trim()} = ${formatNumber(res.value)} ${res.to}`, [
        { tool: 'convert.unit', args: { value: Number(unit[1]), from: unit[2].trim(), to: unit[3].trim() } },
      ]);
    }
  }

  // Dates
  let m = /^(?:how many\s+)?days\s+until\s+(\d{4}-\d{1,2}-\d{1,2})$/i.exec(text);
  if (m && isDate(m[1])) {
    return say(`Counting days until ${m[1]}…`, [{ tool: 'date.calc', args: { op: 'until', date: m[1] } }]);
  }
  m = /^days\s+between\s+(\d{4}-\d{1,2}-\d{1,2})\s+and\s+(\d{4}-\d{1,2}-\d{1,2})$/i.exec(text);
  if (m) {
    return say(`Counting days between ${m[1]} and ${m[2]}…`, [{ tool: 'date.calc', args: { op: 'between', date: m[1], date2: m[2] } }]);
  }
  m = /^(?:what\s+date\s+is\s+)?(?:date\s+)?(?:in\s+(\d+)\s+days?|(\d+)\s+days?\s+from\s+(?:now|today))$/i.exec(text);
  if (m) {
    const today = new Date(now);
    const days = Number(m[1] || m[2]);
    return say(`${days} days from today…`, [
      { tool: 'date.calc', args: { op: 'add', date: `${today.getFullYear()}-${pad2(today.getMonth() + 1)}-${pad2(today.getDate())}`, days } },
    ]);
  }
  m = /^(?:date\s+)?(-?\d+)\s+days?\s+from\s+(\d{4}-\d{1,2}-\d{1,2})$/i.exec(text);
  if (m) {
    return say('Working out the date…', [{ tool: 'date.calc', args: { op: 'add', date: m[2], days: Number(m[1]) } }]);
  }

  // Text stats
  m = /^(?:word count|count words?|text stats)(?:\s+(?:in|of|for))?\s*[:\-]?\s*([\s\S]+)$/i.exec(text);
  if (m) {
    return say('Counting…', [{ tool: 'text.stats', args: { text: m[1].trim() } }]);
  }

  // JSON
  m = /^(?:format|validate|prettify)\s+json\s*[:\-]?\s*([\s\S]+)$/i.exec(text);
  if (m) {
    return say('Checking the JSON…', [{ tool: 'json.format', args: { text: m[1].trim() } }]);
  }

  // QR
  if (/^qr read$/i.test(text)) return say('Read QR.', [{ tool: 'qr.read', args: {} }]);
  m = /^qr(?:\s+code)?(?:\s+for)?\s*[:\-]?\s*([\s\S]+)$/i.exec(text);
  if (m) {
    return say('Drawing a QR code…', [{ tool: 'qr.create', args: { text: m[1].trim() } }]);
  }

  // Speak
  m = /^(?:say|read(?:\s+this)?(?:\s+aloud)?|speak(?:\s+this)?)\s*[:\-]?\s+([\s\S]+)$/i.exec(text);
  if (m) {
    return say('Reading it aloud.', [{ tool: 'speak.text', args: { text: m[1].trim() } }]);
  }

  // Password
  m = /^(?:(?:make|generate|create|give me)\s+)?(?:me\s+)?(?:a\s+)?(?:strong\s+|random\s+|secure\s+)?password(?:\s+(\d{1,3}))?$/i.exec(low);
  if (m) {
    const length = m[1] ? Number(m[1]) : 20;
    return say(`Making a ${length}-character password on this device…`, [{ tool: 'password.generate', args: { length } }]);
  }

  // Hash
  m = /^(sha-?256|sha-?1|sha-?512)\s+(?:of|for)?\s*[:\-]?\s*([\s\S]+)$/i.exec(text);
  if (m) {
    const algo = 'sha' + m[1].replace(/[^0-9]/g, '');
    return say(`Hashing with ${algo.replace('sha', 'SHA-')}…`, [{ tool: 'hash.text', args: { text: m[2].trim(), algo } }]);
  }
  m = /^hash\s*[:\-]?\s*([\s\S]+)$/i.exec(text);
  if (m) {
    return say('Hashing with SHA-256…', [{ tool: 'hash.text', args: { text: m[1].trim(), algo: 'sha256' } }]);
  }

  // Base64
  m = /^(?:base64\s+)?(encode|decode)\s+(?:base64\s*[:\-]?\s*)?([\s\S]+)$/i.exec(text);
  if (m) {
    return say(`${m[1].toLowerCase() === 'decode' ? 'Decoding' : 'Encoding'} base64…`, [
      { tool: 'base64', args: { mode: m[1].toLowerCase(), text: m[2].trim() } },
    ]);
  }

  // UUID
  if (/^(?:new\s+|make\s+|generate\s+)?(?:a\s+)?uuid$/i.test(low)) {
    return say('Making a UUID…', [{ tool: 'uuid.generate', args: {} }]);
  }

  // Random
  if (/^(?:flip|toss)\s+(?:a\s+)?coin$/i.test(low)) {
    return say('Flipping a coin…', [{ tool: 'random.pick', args: { options: ['Heads', 'Tails'] } }]);
  }
  m = /^(?:roll|throw)\s+(?:a\s+|the\s+)?(?:dice|die|d(\d+))$/i.exec(low);
  if (m) {
    const sides = m[1] ? Math.min(1000, Math.max(2, Number(m[1]))) : 6;
    const options = Array.from({ length: sides }, (_, i) => String(i + 1));
    return say(`Rolling a d${sides}…`, [{ tool: 'random.pick', args: { options } }]);
  }
  m = /^(?:pick one|pick|choose|random|random pick)\s*[:\-]\s*(.+)$/i.exec(text);
  if (m) {
    const options = m[1].split(/\s*(?:,|\bor\b)\s*/i).map((s) => s.trim()).filter(Boolean);
    if (options.length >= 2) {
      return say(`Picking one of ${options.length}…`, [{ tool: 'random.pick', args: { options } }]);
    }
  }

  // Wikipedia
  m = /^(?:wikipedia|wiki)\s+(?:for\s+|about\s+)?(.+)$/i.exec(text) || /^who\s+(?:is|was)\s+(.+)$/i.exec(text);
  if (m) {
    return say(`Looking up “${shorten(m[1], 50)}” on Wikipedia…`, [{ tool: 'wiki.lookup', args: { query: m[1].trim() } }]);
  }

  // Search inside an installed app: "search youtube for X"
  const appSearch = /^(?:search|find)\s+(youtube|tiktok|instagram|facebook|maps|spotify|whatsapp|telegram|twitter|x)\s+for\s+(.+)$/i.exec(text);
  if (appSearch) {
    return say(`Ready to open ${appSearch[1]} for “${shorten(appSearch[2].trim(), 50)}”. Confirm to open it.`, [
      { tool: 'open.app', args: { name: appSearch[1], query: appSearch[2].trim() } },
    ]);
  }

  // Search the web (opens DuckDuckGo in a new tab)
  const search = /^(?:search(?:\s+the\s+web)?(?:\s+for)?|google|look up)\s+(.+)$/i.exec(text);
  if (search) {
    const q = search[1].trim();
    return say(`Searching the web for “${shorten(q, 60)}”.`, [{ tool: 'search.web', args: { query: q } }]);
  }

  // Open URL or installed app
  const open = /^(?:open|go to|visit|launch|start)\s+(\S+(?:\s+\S+){0,1})$/i.exec(text);
  if (open) {
    let raw = open[1].trim();
    // A link or domain -> open.url
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || /\./.test(raw)) {
      if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) raw = 'https://' + raw;
      return say(`Ready to open ${shorten(raw, 70)}. Confirm to open it in a new tab.`, [{ tool: 'open.url', args: { url: raw } }]);
    }
    return say(`Ready to open the app “${shorten(raw, 50)}”. Confirm to open it.`, [{ tool: 'open.app', args: { name: raw } }]);
  }

  // Percent
  m = /^(\d+(?:\.\d+)?)\s*%\s+of\s+(\d+(?:\.\d+)?)$/i.exec(text);
  if (m) {
    return say(`${m[1]}% of ${m[2]} = ${(Number(m[1]) / 100 * Number(m[2]))}.`, [{ tool: 'percent.calc', args: { mode: 'of', a: Number(m[1]), b: Number(m[2]) } }]);
  }
  m = /^percent\s+change\s+(\S+)\s+(\S+)$/i.exec(text);
  if (m) {
    return say(`Percent change from ${m[1]} to ${m[2]}.`, [{ tool: 'percent.calc', args: { mode: 'change', a: Number(m[1]), b: Number(m[2]) } }]);
  }

  // Base conversion
  m = /^base\s+(\S+)$/i.exec(text);
  if (m) {
    return say(`Converting ${m[1]} to other bases.`, [{ tool: 'base.convert', args: { value: m[1] } }]);
  }

  // Epoch
  m = /^epoch(?:\s+(\S+))?$/i.exec(text);
  if (m) {
    return say('Converting timestamp.', [{ tool: 'time.epoch', args: { value: m[1] || 'now' } }]);
  }

  // Time sum
  m = /^sum times?\s+(.+)$/i.exec(text);
  if (m) {
    return say('Adding up the times.', [{ tool: 'time.sum', args: { times: m[1].trim() } }]);
  }

  // URL inspect
  m = /^inspect(?:\s+url)?\s+(\S.+)$/i.exec(text);
  if (m) {
    return say('Inspecting the link.', [{ tool: 'url.inspect', args: { url: m[1].trim() } }]);
  }

  // Text escape
  m = /^escape(?:\s+text)?\s+(.+)$/i.exec(text);
  if (m) {
    return say('Escaping the text.', [{ tool: 'text.escape', args: { text: m[1].trim() } }]);
  }

  // Color
  m = /^color\s+(\S+)$/i.exec(text);
  if (m) {
    return say('Converting the color.', [{ tool: 'color.convert', args: { color: m[1].trim() } }]);
  }

  // BMI
  m = /^bmi\s+(\S+)\s+(\S+)$/i.exec(text);
  if (m) {
    return say('Calculating BMI.', [{ tool: 'health.bmi', args: { weight: m[1], height: m[2] } }]);
  }

  // Loan
  m = /^loan\s+(\S+)\s+(\S+)\s+(\S+)$/i.exec(text);
  if (m) {
    return say('Working out the loan.', [{ tool: 'money.loan', args: { principal: m[1], apr: m[2], months: m[3] } }]);
  }

  // Bill split
  m = /^split\s+(\S+)\s+(\S+)$/i.exec(text);
  if (m) {
    return say('Splitting the bill.', [{ tool: 'money.split', args: { total: m[1], people: m[2] } }]);
  }

  // Line fixer
  m = /^lines?\s+(.+)$/is.exec(text);
  if (m) {
    return say('Cleaning up the list.', [{ tool: 'text.lines', args: { text: m[1].trim(), trim: true, collapse: true } }]);
  }

  // Text diff
  m = /^diff\s+(.+?)\s+vs\s+(.+)$/i.exec(text);
  if (m) {
    return say('Comparing the two texts.', [{ tool: 'text.diff', args: { a: m[1].trim(), b: m[2].trim() } }]);
  }

  // Invisible chars
  m = /^invisible\s+(.+)$/i.exec(text);
  if (m) {
    return say('Checking for invisible characters.', [{ tool: 'text.invisible', args: { text: m[1].trim() } }]);
  }

  // Time zones
  m = /^zones?\s+(.+)$/i.exec(text);
  if (m) {
    const parts = m[1].trim().split(/\s+/);
    const time = /^\d/.test(parts[0]) || parts[0].toLowerCase() === 'now' ? parts.shift() : 'now';
    return say('Comparing time zones.', [{ tool: 'time.zones', args: { time, zones: parts.join(' ') } }]);
  }

  // Pace
  m = /^pace\s+(\S+)\s+(\S+)$/i.exec(text);
  if (m) {
    return say('Working out the pace.', [{ tool: 'run.pace', args: { distance: m[1], time: m[2], unit: 'km' } }]);
  }

  // Plates
  m = /^plates?\s+(\S+)(?:\s+(\S+))?$/i.exec(text);
  if (m) {
    return say('Loading the bar.', [{ tool: 'gym.plates', args: { target: m[1], bar: m[2] || 20 } }]);
  }

  // Trip cost
  m = /^trip\s+(\S+)\s+(\S+)\s+(\S+)(?:\s+(\S+))?$/i.exec(text);
  if (m) {
    return say('Working out trip cost.', [{ tool: 'money.trip', args: { distance: m[1], consumption: m[2], price: m[3], people: m[4] || 1 } }]);
  }

  // Morse
  m = /^morse\s+decode\s+(.+)$/i.exec(text);
  if (m) return say('Decoding Morse.', [{ tool: 'morse.decode', args: { code: m[1].trim() } }]);
  m = /^morse\s+(.+)$/i.exec(text);
  if (m) return say('Encoding as Morse.', [{ tool: 'text.morse', args: { text: m[1].trim() } }]);

  // Packing
  m = /^packing\s+(\S+)(?:\s+(\S+))?$/i.exec(text);
  if (m) {
    return say('Building a packing list.', [{ tool: 'travel.packing', args: { nights: m[1], type: m[2] || 'city' } }]);
  }

  // Case change
  m = /^(upper|lower|title|sentence|camel|snake|kebab|slug)\s+case\s+(.+)$/i.exec(text) || /^(uppercase|lowercase)\s+(.+)$/i.exec(text);
  if (m) {
    let mode = m[1].toLowerCase().replace('case','').trim();
    if (mode === 'uppercase') mode = 'upper';
    if (mode === 'lowercase') mode = 'lower';
    return say('Changing case.', [{ tool: 'text.case', args: { mode, text: (m[2] || '').trim() } }]);
  }
  // fallback: "upper X"
  // Reverse
  m = /^reverse\s+(.+)$/i.exec(text);
  if (m) return say('Reversing text.', [{ tool: 'text.reverse', args: { text: m[1].trim() } }]);

  // Roman
  m = /^roman\s+(.+)$/i.exec(text);
  if (m) return say('Converting to Roman numerals.', [{ tool: 'roman.convert', args: { value: m[1].trim() } }]);

  // Password strength
  m = /^(?:password\s+strength|strength)\s+(.+)$/i.exec(text);
  if (m) return say('Scoring the password.', [{ tool: 'password.strength', args: { text: m[1].trim() } }]);

  // Age
  m = /^age\s+(\d{4}-\d{1,2}-\d{1,2})$/i.exec(text);
  if (m) return say('Calculating age.', [{ tool: 'age.calc', args: { date: m[1] } }]);

  // Discount
  m = /^discount\s+(\S+)\s+(\S+)(?:\s+(\S+))?$/i.exec(text);
  if (m) return say('Working out the discount.', [{ tool: 'discount.calc', args: { price: m[1], percent: m[2], extra: m[3] || 0 } }]);

  // Tip
  m = /^tip\s+(\S+)\s+(\S+)(?:\s+(\S+))?$/i.exec(text);
  if (m) return say('Working out the tip.', [{ tool: 'tip.calc', args: { total: m[1], percent: m[2], people: m[3] || 1 } }]);

  // Calories
  m = /^calories?\s+(\S)\s+(\S+)\s+(\S+)\s+(\S+)(?:\s+(\S+))?$/i.exec(text);
  if (m) return say('Working out daily calories.', [{ tool: 'calorie.calc', args: { sex: m[1], age: m[2], height: m[3], weight: m[4], activity: m[5] || 1.2 } }]);

  // Device info
  if (/^(?:device info|device|my device)$/i.test(low)) return say('Reading device info.', [{ tool: 'device.info', args: {} }]);

  // Web search (live citations)
  m = /^(?:web\s+search|search\s+online|research)\s+(.+)$/i.exec(text);
  if (m) return say('Searching the web.', [{ tool: 'web.search', args: { query: m[1].trim() } }]);

  // Weather
  m = /^(?:weather|forecast)\s+(.+)$/i.exec(text);
  if (m) return say(`Checking weather for “${shorten(m[1], 50)}”.`, [{ tool: 'weather.current', args: { place: m[1].trim() } }]);

  // Translate
  m = /^(?:translate)\s+(.+?)\s+(?:to|into)\s+(\S+)(?:\s+from\s+(\S+))?$/i.exec(text);
  if (m) return say(`Translating to ${m[2]}.`, [{ tool: 'translate.text', args: { text: m[1].trim(), to: m[2].trim(), from: (m[3] || 'auto').trim() } }]);

  // Define
  m = /^(?:define|dictionary|meaning of)\s+(.+)$/i.exec(text);
  if (m) return say(`Looking up “${shorten(m[1], 50)}”.`, [{ tool: 'dictionary.lookup', args: { word: m[1].trim() } }]);

  // News
  m = /^(?:news|headlines)(?:\s+(.+))?$/i.exec(text);
  if (m && m[1]) return say(`Fetching headlines about “${shorten(m[1], 50)}”.`, [{ tool: 'news.headlines', args: { topic: m[1].trim() } }]);

  // Dice / coin
  m = /^(?:roll|dice)\s+(\d+)(?:\s+(\d+))?$/i.exec(text);
  if (m) return say(`Rolling ${m[2] || 1}d${m[1]}.`, [{ tool: 'dice.roll', args: { sides: m[1], count: m[2] || 1 } }]);
  if (/^(?:coin flip|flip (?:a )?coin|coin)$/i.test(low)) return say('Flipping a coin.', [{ tool: 'coin.flip', args: {} }]);
  m = /^(?:random|rand)\s+(\d+)\s+(\d+)(?:\s+(\d+))?$/i.exec(text);
  if (m) return say('Picking a random number.', [{ tool: 'random.number', args: { min: m[1], max: m[2], count: m[3] || 1 } }]);

  // Lorem
  m = /^lorem(?:\s+(\d+))?(?:\s+(\d+))?$/i.exec(text);
  if (m) return say('Generating lorem ipsum.', [{ tool: 'lorem.ipsum', args: { paragraphs: m[1] || 1, words: m[2] || 40 } }]);

  // Regex
  m = /^regex\s+(.+?)\s+(.+)$/i.exec(text);
  if (m) return say('Testing the regex.', [{ tool: 'regex.test', args: { pattern: m[1].trim(), text: m[2].trim(), flags: '' } }]);

  // JSON validate
  m = /^json\s+(?:validate|check|format)\s+(.+)$/i.exec(text);
  if (m) return say('Validating JSON.', [{ tool: 'json.validate', args: { text: m[1].trim() } }]);

  // Countdown
  m = /^countdown\s+(\d{4}-\d{1,2}-\d{1,2})$/i.exec(text);
  if (m) return say('Counting down.', [{ tool: 'countdown.calc', args: { date: m[1] } }]);

  // Unit converters (temp/weight/speed/data/area/volume)
  m = /^(?:temp|temperature)\s+(\S+)\s+(\S+)\s+(\S+)$/i.exec(text);
  if (m) return say('Converting temperature.', [{ tool: 'convert.temperature', args: { value: m[1], from: m[2], to: m[3] } }]);
  m = /^(?:weight)\s+(\S+)\s+(\S+)\s+(\S+)$/i.exec(text);
  if (m) return say('Converting weight.', [{ tool: 'convert.weight', args: { value: m[1], from: m[2], to: m[3] } }]);
  m = /^(?:speed)\s+(\S+)\s+(\S+)\s+(\S+)$/i.exec(text);
  if (m) return say('Converting speed.', [{ tool: 'convert.speed', args: { value: m[1], from: m[2], to: m[3] } }]);
  m = /^(?:data)\s+(\S+)\s+(\S+)\s+(\S+)$/i.exec(text);
  if (m) return say('Converting data size.', [{ tool: 'convert.data', args: { value: m[1], from: m[2], to: m[3] } }]);
  m = /^(?:area)\s+(\S+)\s+(\S+)\s+(\S+)$/i.exec(text);
  if (m) return say('Converting area.', [{ tool: 'convert.area', args: { value: m[1], from: m[2], to: m[3] } }]);
  m = /^(?:volume)\s+(\S+)\s+(\S+)\s+(\S+)$/i.exec(text);
  if (m) return say('Converting volume.', [{ tool: 'convert.volume', args: { value: m[1], from: m[2], to: m[3] } }]);

  // Device
  if (/^(?:battery(?: status)?|network status|where am i|vibrate)$/i.test(low)) {
    if (/^battery/.test(low)) return say('Reading battery/device info.', [{ tool: 'battery.status', args: {} }]);
    if (low === 'network status') return say('Reading network status.', [{ tool: 'network.status', args: {} }]);
    if (low === 'where am i') return say('Getting your location. Confirm to allow.', [{ tool: 'location.whereami', args: {} }]);
    if (low === 'vibrate') return say('Vibrating.', [{ tool: 'vibrate', args: { ms: 200 } }]);
  }
  m = /^notify\s+(.+)$/i.exec(text);
  if (m) return say('Sending a notification. Confirm to allow.', [{ tool: 'notify.send', args: { text: m[1].trim() } }]);

  m = /^image compress\s+(\d+)\s+(\d+)(?:\s+(\d+))?$/i.exec(text);
  if (m) return say('Calculating compressed size.', [{ tool: 'image.compress', args: { width: m[1], height: m[2], maxWidth: m[3] || 800 } }]);

  // Morse / binary / hex conversions
  m = /^morse\s+decode\s+(.+)$/i.exec(text);
  if (m) return say('Decoding Morse.', [{ tool: 'morse.decode', args: { code: m[1].trim() } }]);
  m = /^binary\s+(.+)$/i.exec(text);
  if (m) return say('Converting to binary.', [{ tool: 'text.binary', args: { text: m[1].trim() } }]);
  m = /^frombinary\s+(.+)$/i.exec(text);
  if (m) return say('Converting from binary.', [{ tool: 'text.frombinary', args: { code: m[1].trim() } }]);
  m = /^hex\s+(.+)$/i.exec(text);
  if (m) return say('Converting to hex.', [{ tool: 'text.hex', args: { text: m[1].trim() } }]);
  m = /^fromhex\s+(.+)$/i.exec(text);
  if (m) return say('Converting from hex.', [{ tool: 'text.fromhex', args: { code: m[1].trim() } }]);


  // Round 4 tools
  m = /^number words (\S+)$/i.exec(text); if (m) return say('Number in words.', [{ tool: 'number.words', args: { value: m[1] } }]);
  m = /^lucky numbers? (\d+)$/i.exec(text); if (m) return say('Lucky numbers.', [{ tool: 'lucky.numbers', args: { count: m[1] } }]);
  m = /^palette (\S+)$/i.exec(text); if (m) return say('Color palette.', [{ tool: 'color.palette', args: { color: m[1] } }]);
  m = /^name ideas(?: for (?:a |an )?(\w+))?$/i.exec(text); if (m) return say('Name ideas.', [{ tool: 'name.ideas', args: { kind: m[1] || 'pet' } }]);
  m = /^story starter (\w+)$/i.exec(text); if (m) return say('Story starter.', [{ tool: 'story.starter', args: { genre: m[1] } }]);
  m = /^sleep (\S+)$/i.exec(text); if (m) return say('Sleep cycles.', [{ tool: 'sleep.calc', args: { time: m[1] } }]);
  m = /^water (\S+)$/i.exec(text); if (m) return say('Water intake.', [{ tool: 'water.calc', args: { weight: m[1] } }]);
  m = /^workout (\S+)(?: (\S+))?$/i.exec(text); if (m) return say('Workout plan.', [{ tool: 'workout.plan', args: { minutes: m[1], level: m[2] || 'beginner' } }]);
  m = /^study plan (\S+)(?: (\S+))?$/i.exec(text); if (m) return say('Study plan.', [{ tool: 'study.plan', args: { days: m[1], topic: m[2] || 'general' } }]);
  m = /^flashcards[: ]\s*(.+)$/i.exec(text); if (m) return say('Flashcards.', [{ tool: 'study.flashcards', args: { text: m[1].trim() } }]);
  m = /^quiz[: ]\s*(.+)$/i.exec(text); if (m) return say('Quiz.', [{ tool: 'study.quiz', args: { text: m[1].trim() } }]);
  m = /^rewrite[: ]\s*(.+)$/i.exec(text); if (m) return say('Rewriting.', [{ tool: 'writing.rewrite', args: { text: m[1].trim(), mode: 'simple' } }]);
  m = /^shorten[: ]\s*(.+)$/i.exec(text); if (m) return say('Shortening.', [{ tool: 'writing.shorten', args: { text: m[1].trim() } }]);
  m = /^tone (\w+)[: ]\s*(.+)$/i.exec(text); if (m) return say('Changing tone.', [{ tool: 'writing.tone', args: { tone: m[1], text: m[2].trim() } }]);
  m = /^caption[: ]\s*(.+)$/i.exec(text); if (m) return say('Caption.', [{ tool: 'writing.caption', args: { text: m[1].trim() } }]);
  m = /^bio[: ]\s*(.+)$/i.exec(text); if (m) return say('Bio.', [{ tool: 'writing.bio', args: { text: m[1].trim() } }]);
  m = /^explain code[: ]\s*(.+)$/i.exec(text); if (m) return say('Explaining code.', [{ tool: 'code.explain', args: { code: m[1].trim() } }]);
  m = /^format code[: ]\s*(.+)$/i.exec(text); if (m) return say('Formatting code.', [{ tool: 'code.format', args: { code: m[1].trim() } }]);
  m = /^draft email(?: about)?\s*(.*)$/i.exec(text); if (m && m[1].trim()) return say('Drafting email.', [{ tool: 'doc.email', args: { notes: m[1].trim() } }]);
  m = /^draft message\s*(.*)$/i.exec(text); if (m && m[1].trim()) return say('Drafting message.', [{ tool: 'doc.message', args: { notes: m[1].trim() } }]);
  m = /^checklist[: ]\s*(.+)$/i.exec(text); if (m) return say('Checklist.', [{ tool: 'doc.checklist', args: { text: m[1].trim() } }]);
  m = /^expense\s+(.+)$/i.exec(text); if (m) return say('Logging expense.', [{ tool: 'money.expense', args: { text: m[1].trim() } }]);
  m = /^budget\s+(\S+)(?:\s+(\S+))?$/i.exec(text); if (m) return say('Budget.', [{ tool: 'money.budget', args: { income: m[1], days: m[2] || 30 } }]);
  m = /^daytrip\s+(.+)$/i.exec(text); if (m) return say('Day trip.', [{ tool: 'travel.daytrip', args: { city: m[1].trim() } }]);
  m = /^reading time[: ]\s*(.+)$/i.exec(text); if (m) return say('Reading time.', [{ tool: 'reading.time', args: { text: m[1].trim() } }]);
  m = /^resize\s+(\S+)\s+(\S+)(?:\s+(\S+))?$/i.exec(text); if (m) return say('Resizing.', [{ tool: 'image.resize', args: { width: m[1], height: m[2], max: m[3] || 800 } }]);
  if (/^record voice$/i.test(text)) return say('Voice recorder.', [{ tool: 'voice.record', args: {} }]);
  if (/^sound level$/i.test(text)) return say('Sound level.', [{ tool: 'sound.level', args: {} }]);
  if (/^screen info$/i.test(text)) return say('Screen info.', [{ tool: 'screen.info', args: {} }]);
  if (/^clipboard history$/i.test(text)) return say('Clipboard history.', [{ tool: 'clipboard.history', args: {} }]);
  if (/^speech to text$/i.test(text)) return say('Speech to text.', [{ tool: 'speech.toText', args: {} }]);
  m = /^crypto\s+(\S+)(?:\s+(\S+))?$/i.exec(text); if (m) return say('Crypto price.', [{ tool: 'crypto.price', args: { coin: m[1], quote: m[2] || 'usd' } }]);
  if (/^gold price$/i.test(text)) return say('Gold price.', [{ tool: 'gold.price', args: {} }]);
  m = /^tv search\s+(.+)$/i.exec(text); if (m) return say('TV search.', [{ tool: 'tv.search', args: { query: m[1].trim() } }]);
  m = /^book search\s+(.+)$/i.exec(text); if (m) return say('Book search.', [{ tool: 'book.search', args: { query: m[1].trim() } }]);
  m = /^recipe\s+(.+)$/i.exec(text); if (m) return say('Recipe search.', [{ tool: 'recipe.search', args: { query: m[1].trim() } }]);
  if (/^joke$/i.test(text)) return say('Joke.', [{ tool: 'joke.random', args: {} }]);
  if (/^quote$/i.test(text)) return say('Quote.', [{ tool: 'quote.random', args: {} }]);
  m = /^verse\s+(.+)$/i.exec(text); if (m) return say('Verse.', [{ tool: 'bible.verse', args: { ref: m[1].trim() } }]);
  m = /^sun times\s+(\S+)\s+(\S+)$/i.exec(text); if (m) return say('Sun times.', [{ tool: 'sun.times', args: { lat: m[1], lng: m[2] } }]);
  m = /^air quality\s+(.+)$/i.exec(text); if (m) return say('Air quality.', [{ tool: 'air.quality', args: { place: m[1].trim() } }]);
  if (/^ip info$/i.test(text)) return say('IP info.', [{ tool: 'ip.info', args: {} }]);
  m = /^holidays\s+(\S+)\s+(\S+)$/i.exec(text); if (m) return say('Holidays.', [{ tool: 'holidays.list', args: { country: m[1], year: m[2] } }]);
  m = /^summarize\s+(\S.+)$/i.exec(text); if (m) return say('Summarizing.', [{ tool: 'url.summarize', args: { url: m[1].trim() } }]);
  m = /^country\s+(.+)$/i.exec(text); if (m) return say('Country facts.', [{ tool: 'knowledge.country', args: { name: m[1].trim() } }]);
  m = /^rhyme\s+(.+)$/i.exec(text); if (m) return say('Rhymes.', [{ tool: 'knowledge.rhymes', args: { word: m[1].trim() } }]);
  m = /^synonyms\s+(.+)$/i.exec(text); if (m) return say('Synonyms.', [{ tool: 'knowledge.synonyms', args: { word: m[1].trim() } }]);
  if (/^trivia$/i.test(text)) return say('Trivia.', [{ tool: 'quiz.trivia', args: {} }]);


  return say(FALLBACK);
}

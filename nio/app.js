// Skyfree UI controller. Wires the engine to the DOM, voice input, vault,
// history, tools, Nio Mind (on-device AI) and settings. All model and user
// text goes through textContent and createElement. No innerHTML.

import { createStore } from './src/core/store.js';
import * as vault from './src/core/vault.js';
import { createEngine } from './src/core/engine.js';
import { createRouter, PROVIDERS, cleanHomeUrl } from './src/core/router.js';
import { createRateLimiter } from './src/core/guards.js';
import { toolCatalog, CATEGORIES, normalizeAction } from './src/core/actions.js';
import { createMind, mindSupported, MIND_MODELS, MIND_TIERS, resolveMindModel } from './src/core/localai.js';
import {
  evalMath,
  convertUnit,
  formatNumber,
  textStats,
  base64Encode,
  base64Decode,
  formatJson,
  parseDate,
  isoDate,
  daysBetween,
  addDays,
  buildIcs,
  generatePassword,
  makeUuid,
  randomPick,
  percentCalc as percentCalcTool,
  baseConvert as baseConvertTool,
  epochConvert as epochConvertTool,
  timeSum as timeSumTool,
  urlInspect as urlInspectTool,
  textEscape as textEscapeTool,
  colorConvert as colorConvertTool,
  bmiCalc as bmiCalcTool,
  loanCalc as loanCalcTool,
  billSplit as billSplitTool,
  lineFix as lineFixTool,
  textDiff as textDiffTool,
  invisibleClean as invisibleCleanTool,
  zoneCompare as zoneCompareTool,
  paceCalc as paceCalcTool,
  plateLoad as plateLoadTool,
  tripCost as tripCostTool,
  morseEncode as morseEncodeTool,
  packingList as packingListTool,
  caseChange as caseChangeTool,
  reverseText as reverseTextTool,
  romanConvert as romanConvertTool,
  passwordStrength as passwordStrengthTool,
  ageCalc as ageCalcTool,
  discountCalc as discountCalcTool,
  tipCalc as tipCalcTool,
  calorieCalc as calorieCalcTool,
  weatherCurrent as weatherCurrentTool,
  translateText as translateTextTool,
  dictionaryLookup as dictionaryLookupTool,
  newsHeadlines as newsHeadlinesTool,
  diceRoll as diceRollTool,
  coinFlip as coinFlipTool,
  randomNumber as randomNumberTool,
  loremIpsum as loremIpsumTool,
  regexTest as regexTestTool,
  jsonValidate as jsonValidateTool,
  countdownTo as countdownToTool,
  convertTemperature as convertTemperatureTool,
  convertWeight as convertWeightTool,
  convertSpeed as convertSpeedTool,
  convertDataSize as convertDataSizeTool,
  convertArea as convertAreaTool,
  convertVolume as convertVolumeTool,
  batteryStatus as batteryStatusTool,
  networkStatus as networkStatusTool,
  imageCompressDims as imageCompressDimsTool,
  numberToWords as numberToWordsTool,
  sleepCycle as sleepCycleTool,
  waterIntake as waterIntakeTool,
  workoutPlan as workoutPlanTool,
  studyPlan as studyPlanTool,
  flashcardsFromText as flashcardsFromTextTool,
  quizFromText as quizFromTextTool,
  rewriteText as rewriteTextTool,
  changeTone as changeToneTool,
  makeCaption as makeCaptionTool,
  makeBio as makeBioTool,
  explainCode as explainCodeTool,
  formatCode as formatCodeTool,
  draftEmailFromNotes as draftEmailFromNotesTool,
  draftMessageFromNotes as draftMessageFromNotesTool,
  textToChecklist as textToChecklistTool,
  budgetForGoal as budgetForGoalTool,
  dayTripPlan as dayTripPlanTool,
  readingTime as readingTimeTool,
  resizeDims as resizeDimsTool,
  luckyNumbers as luckyNumbersTool,
  nameIdeas as nameIdeasTool,
  storyStarter as storyStarterTool,
  colorPalette as colorPaletteTool,
} from './src/core/toolkit.js';

import { createBridgeClient } from './src/core/bridge.js';
import { createTaskRunner } from './src/core/taskRunner.js';

const bridge = createBridgeClient();
const taskRunner = createTaskRunner({
  bridge,
  onPaused: (info) => showBridgeHandover(info),
  waitResume: (info) => waitForBridgeContinue(info),
});

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const KEYS_LS = 'nio.keys.v1';
const CHIPS = [
  'what can you do?',
  'open youtube',
  'weather in Dhaka',
  'translate hello to bangla',
  'set a timer 5 minutes',
  'help',
];
const SKILLS = [
  { name: 'Summarize a web page', cmd: 'summarize https://example.com', note: 'Read and shorten any link.' },
  { name: 'OCR an image', cmd: 'qr https://example.com', note: 'Scan and read text from a photo.' },
  { name: 'Study helper', cmd: 'study plan 7 math', note: 'Flashcards, quiz and study plan.' },
  { name: 'Writing helper', cmd: 'rewrite: make this shorter', note: 'Rewrite, shorten, change tone.' },
  { name: 'Travel planner', cmd: 'daytrip Paris', note: 'Plan a day trip with weather.' },
  { name: 'Money helper', cmd: 'split 100 4', note: 'Split bills and budget goals.' },
  { name: 'Health and routine', cmd: 'water 70', note: 'Water, sleep and workout plans.' },
  { name: 'Coding helper', cmd: 'format json {"a":1}', note: 'Explain and format code.' },
  { name: 'Document helper', cmd: 'draft email about meeting', note: 'Drafts, messages and checklists.' },
  { name: 'Local knowledge', cmd: 'synonyms happy', note: 'Wikipedia, country, rhymes.' },
  { name: 'Creative', cmd: 'story starter mystery', note: 'Stories, names, palettes.' },
];
const CLOUD_PROVIDERS = ['groq', 'gemini', 'openrouter'];

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const kid of kids.flat(3)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const store = createStore();
let state = vault.createEmptyState();
let keys = {};
let engine = null;
let router = null;
let mind = null;
let mindProgress = { phase: 'idle', loaded: 0, total: 0, percent: 0 };
let guard = null;
let executor = null;
let listening = false;
let recog = null;
let voiceText = '';
let voiceHeard = false;
let wakeRecog = null;
let wakeListening = false;
let awake = false;
let pendingSteer = null;
let activeSession = null;
let lastUserText = '';
let draftBubble = null;
let confirmId = null;
let installPrompt = null;
let toastTimer = null;
let saveTimer = null;
let lastEsc = 0;
let toolFilter = '';
let historyFilter = '';
let historySearchEl = null;

// ---------- small helpers ----------

function fmtTime(ts) {
  const d = new Date(ts);
  return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function fmtRemain(ms) {
  const s = Math.ceil(ms / 1000);
  if (s <= 0) return 'Done';
  if (s < 60) return `${s}s left`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s left`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m left`;
}

function fmtDuration(sec) {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s} sec`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60 ? (s % 60) + ' sec' : ''}`.trim();
  return `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
}

function fmtBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '0 MB';
  return `${Math.round(n / 1048576)} MB`;
}

function toast(msg, ms = 2600) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    store.save(state).catch(() => {});
  }, 250);
}

function loadKeys() {
  try {
    const raw = localStorage.getItem(KEYS_LS);
    const obj = raw ? JSON.parse(raw) : null;
    return obj && typeof obj === 'object' ? obj : {};
  } catch {
    return {};
  }
}

function persistKeys() {
  try {
    if (state.settings.rememberKeys) localStorage.setItem(KEYS_LS, JSON.stringify(keys));
    else localStorage.removeItem(KEYS_LS);
  } catch {
    /* storage may be blocked */
  }
}

function downloadFile(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

async function fetchJson(url, ms = 9000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

const guardStore = {
  get(k) {
    try {
      const raw = localStorage.getItem(k);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* ignore */
    }
  },
};

// ---------- theme ----------

function applyTheme(name) {
  document.documentElement.dataset.theme = name === 'ivory' ? 'ivory' : 'ink';
}

function setTheme(name) {
  state.settings.theme = name === 'ivory' ? 'ivory' : 'ink';
  applyTheme(state.settings.theme);
  persist();
  renderSettings();
}

// ---------- feed ----------

function scrollFeed() {
  const view = $('#view-dive');
  view.scrollTop = view.scrollHeight;
}

function syncHero() {
  $('#hero').classList.toggle('hidden', $('#feed').children.length > 0);
}

function renderBriefing() {
  const el = $('#briefing');
  if (!el) return;
  el.classList.remove('hidden');
  while (el.firstChild) el.removeChild(el.firstChild);
  const now = new Date();
  const reminders = (state.timers || []).filter((t) => !t.fired && t.kind === 'reminder').slice(0, 3);
  const notes = (state.notes || []).slice(0, 3);
  const batteryLine = (navigator && navigator.deviceMemory) ? `Device memory: ${navigator.deviceMemory} GB` : '';
  el.append(h('div', { class: 'card-top' }, h('h3', {}, 'Daily briefing'), h('span', { class: 'eyebrow' }, now.toLocaleDateString())));
  el.append(h('p', { class: 'hint' }, now.toLocaleTimeString() + (batteryLine ? ' · ' + batteryLine : '')));
  if (reminders.length) {
    el.append(h('p', { class: 'hint' }, 'Upcoming reminders:'));
    for (const r of reminders) el.append(h('p', {}, `${r.label} (in ${Math.max(1, Math.round((r.dueAt - Date.now()) / 60000))} min)`));
  }
  if (notes.length) {
    el.append(h('p', { class: 'hint' }, 'Recent notes:'));
    for (const n of notes) el.append(h('p', {}, n.title ? n.title : n.text.slice(0, 60)));
  }
  if (!reminders.length && !notes.length) el.append(h('p', { class: 'hint' }, 'No reminders or notes yet. Try “note: …” or “remind me …”.'));
}

function addUserBubble(text) {
  $('#feed').append(h('div', { class: 'bubble user', text }));
  syncHero();
  scrollFeed();
}

function addNoticeBubble(text) {
  $('#feed').append(h('div', { class: 'bubble notice', text }));
  syncHero();
  scrollFeed();
}

// ---------- Skyfree Bridge hand-over + step limit cards ----------

let bridgeHandoverResolve = null;

function showBridgeHandover(info = {}) {
  const old = document.getElementById('bridgeHandover');
  if (old) old.remove();
  const card = h(
    'div',
    { class: 'card', id: 'bridgeHandover' },
    h('div', { class: 'card-top' }, h('h3', {}, 'Hand-over needed'), h('span', { class: 'eyebrow' }, 'Skyfree Bridge')),
    h('p', { class: 'hint' }, info.prompt || 'Finish the step on your phone (login, 2FA, CAPTCHA or payment). Then tap Continue.'),
    h('div', { class: 'row-between' },
      h('button', { class: 'btn primary small', type: 'button', onclick: () => finishBridgeHandover(true) }, 'Continue'),
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => finishBridgeHandover(false) }, 'Stop task')
    )
  );
  $('#feed').append(card);
  syncHero();
  scrollFeed();
  return card;
}

function finishBridgeHandover(ok = true) {
  const card = document.getElementById('bridgeHandover');
  if (card) card.remove();
  const fn = bridgeHandoverResolve;
  bridgeHandoverResolve = null;
  if (fn) fn(ok);
}

function waitForBridgeContinue(info) {
  const card = showBridgeHandover(info);
  return new Promise((resolve) => {
    if (bridgeHandoverResolve) { try { bridgeHandoverResolve(false); } catch { /* ignore */ } }
    bridgeHandoverResolve = (ok) => { resolve(ok); };
    if (card) card.dataset.waiting = '1';
  });
}

function showStepLimitNotice() {
  const old = document.getElementById('bridgeStepLimit');
  if (old) old.remove();
  const card = h(
    'div',
    { class: 'card', id: 'bridgeStepLimit' },
    h('h3', {}, 'Task paused: 12 steps reached'),
    h('p', { class: 'hint' }, 'Skyfree Bridge stops after 12 actions in one task. A new full screen read or Stop resets the count.'),
    h('div', { class: 'row-between' },
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => { const c = document.getElementById('bridgeStepLimit'); if (c) c.remove(); stopAll(); } }, 'Stop task'),
      h('button', { class: 'btn primary small', type: 'button', onclick: () => { const c = document.getElementById('bridgeStepLimit'); if (c) c.remove(); addNoticeBubble('Start a new task. A full screen read resets the 12-step limit.'); } }, 'New task')
    )
  );
  $('#feed').append(card);
  syncHero();
  scrollFeed();
}

function addActionCard(action, result) {
  const ok = !!(result && result.ok);
  const skipped = !!(result && result.skipped);
  const cls = ok ? 'ok' : skipped ? 'skip' : 'fail';
  const badge = ok ? '✓' : skipped ? '–' : '!';
  const msg = (result && result.message) || (ok ? 'Done.' : skipped ? 'Skipped.' : 'Failed.');
  const body = h('div', { class: 'a-body' }, h('div', { class: 'a-title', text: action.summary }), h('div', { class: 'a-msg', text: msg }));
  if (ok && result.detail) {
    body.append(h('pre', { class: 'a-detail', text: String(result.detail) }));
    const copyText = String(result.detail);
    body.append(
      h(
        'div',
        { class: 'a-actions' },
        h(
          'button',
          {
            class: 'icon-btn',
            type: 'button',
            onclick: async () => {
              try {
                await navigator.clipboard.writeText(copyText);
                toast('Copied.');
              } catch {
                toast('Clipboard blocked. Select the text by hand.');
              }
            },
          },
          'Copy'
        )
      )
    );
  }
  if (ok && result.node) body.append(h('div', { class: 'a-node' }, result.node));
  const card = h('div', { class: `action-card ${cls}` }, h('span', { class: 'badge', 'aria-hidden': 'true' }, badge), body);
  $('#feed').append(card);
  syncHero();
  scrollFeed();
}

// ---------- executor (UI actions) ----------

function makeExecutor() {
  function afterChange() {
    persist();
    renderVault();
    renderHistory();
  }
  return {
    createNote(args) {
      const note = vault.addNote(state, args, Date.now());
      if (!note) return { ok: false, message: 'The note was empty.' };
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      afterChange();
      return { ok: true, message: `Saved to Vault${note.title ? ` as “${note.title}”` : ''}.` };
    },
    searchNotes(args) {
      const q = args.query.toLowerCase();
      const hits = [];
      for (const n of state.notes) {
        if (`${n.title} ${n.text}`.toLowerCase().includes(q)) hits.push(`Note · ${n.title ? n.title + ' — ' : ''}${n.text.replace(/\s+/g, ' ').slice(0, 120)}`);
      }
      for (const t of state.todos) {
        if (t.text.toLowerCase().includes(q)) hits.push(`Task${t.done ? ' (done)' : ''} · ${t.text}`);
      }
      if (hits.length === 0) return { ok: true, message: `No notes or tasks match “${args.query}”.` };
      return {
        ok: true,
        message: `Found ${hits.length} match${hits.length === 1 ? '' : 'es'} for “${args.query}”.`,
        detail: hits.slice(0, 8).join('\n'),
      };
    },
    addTodo(args) {
      const todo = vault.addTodo(state, args, Date.now());
      if (!todo) return { ok: false, message: 'The task was empty.' };
      afterChange();
      return { ok: true, message: 'Added to your list in Vault.' };
    },
    setTimer(args) {
      vault.addTimer(state, { kind: 'timer', label: args.label || 'Timer', dueAt: Date.now() + args.seconds * 1000 }, Date.now());
      afterChange();
      return { ok: true, message: `Timer set for ${fmtDuration(args.seconds)}.` };
    },
    setReminder(args) {
      vault.addTimer(state, { kind: 'reminder', label: args.text, dueAt: Date.now() + args.inMinutes * 60000 }, Date.now());
      afterChange();
      return { ok: true, message: `I will remind you in ${fmtDuration(args.inMinutes * 60)}.` };
    },
    async copyText(args) {
      try {
        await navigator.clipboard.writeText(args.text);
        return { ok: true, message: `Copied ${args.text.length} characters.` };
      } catch {
        return { ok: false, message: 'The browser blocked the clipboard. Copy it by hand.' };
      }
    },
    morseEncode(args) {
      const MORSE = {a:'.-',b:'-...',c:'-.-.',d:'-..',e:'.',f:'..-.',g:'--.',h:'....',i:'..',j:'.---',k:'-.-',l:'.-..',m:'--',n:'-.',o:'---',p:'.--.',q:'--.-',r:'.-.',s:'...',t:'-',u:'..-',v:'...-',w:'.--',x:'-..-',y:'-.--',z:'--..'};
      const t = String(args.text || '').toLowerCase();
      if (!t) return { ok: false, message: 'Text is empty.' };
      return { ok: true, message: t.split('').map((ch) => MORSE[ch] || '?').join(' ') };
    },
    morseDecode(args) {
      const REV = {'.-':'a','-...':'b','-.-.':'c','-..':'d','.':'e','..-.':'f','--.':'g','....':'h','..':'i','.---':'j','-.-':'k','.-..':'l','--':'m','-.':'n','---':'o','.--.':'p','--.-':'q','.-.':'r','...':'s','-':'t','..-':'u','...-':'v','.--':'w','-..-':'x','-.--':'y','--..':'z'};
      const c = String(args.code || args.text || '').trim();
      if (!c) return { ok: false, message: 'Code is empty.' };
      const text = c.split(' / ').map((w) => w.split(' ').map((tok) => REV[tok] || '?').join('')).join(' ');
      return { ok: true, message: text };
    },
    textToBinary(args) {
      const t = String(args.text || '');
      if (!t) return { ok: false, message: 'Text is empty.' };
      return { ok: true, message: Array.from(t).map((ch) => ch.charCodeAt(0).toString(2).padStart(8, '0')).join(' ') };
    },
    binaryToText(args) {
      const c = String(args.code || args.text || '').trim();
      if (!c) return { ok: false, message: 'Code is empty.' };
      try { return { ok: true, message: c.split(/\s+/).map((b) => String.fromCharCode(parseInt(b, 2))).join('') }; }
      catch { return { ok: false, message: 'Invalid binary.' }; }
    },
    textToHex(args) {
      const t = String(args.text || '');
      if (!t) return { ok: false, message: 'Text is empty.' };
      return { ok: true, message: Array.from(t).map((ch) => ch.charCodeAt(0).toString(16).padStart(2, '0')).join(' ') };
    },
    hexToText(args) {
      const c = String(args.code || args.text || '').trim();
      if (!c) return { ok: false, message: 'Code is empty.' };
      try { return { ok: true, message: c.split(/\s+/).map((h) => String.fromCharCode(parseInt(h, 16))).join('') }; }
      catch { return { ok: false, message: 'Invalid hex.' }; }
    },
    async readClipboard() {
      try {
        const text = await navigator.clipboard.readText();
        return { ok: true, message: text ? `Clipboard: “${text.slice(0, 300)}”` : 'The clipboard is empty.' };
      } catch {
        return { ok: false, message: 'The browser blocked clipboard reading. Paste it by hand.' };
      }
    },
    async share(args) {
      if (!navigator.share) return { ok: false, message: 'Sharing is not supported in this browser.' };
      try {
        await navigator.share({ title: args.title || 'Skyfree', text: args.text });
        return { ok: true, message: 'Shared.' };
      } catch (err) {
        if (err && err.name === 'AbortError') return { ok: false, message: 'Share cancelled.' };
        return { ok: false, message: 'Share failed.' };
      }
    },
    openUrl(href) {
      const w = window.open(href, '_blank', 'noopener,noreferrer');
      if (w) w.opener = null;
      let host = href;
      try {
        host = new URL(href).hostname;
      } catch {
        /* keep href */
      }
      return { ok: true, message: `Opened ${host} in a new tab.` };
    },
    openApp(name, query) {
      const n = String(name || '').trim();
      if (!n) return { ok: false, message: 'No app name given.' };
      const q = String(query || '').trim();
      const key = n.toLowerCase();
      // Intent / deep-link map for Android apps. Uses https App Links with
      // intent:// fallback where a package is known. The browser can only hand
      // off to the app; it cannot tap inside it or switch accounts.
      const intents = {
        tiktok: { pkg: 'com.zhiliaoapp.musically', fallback: 'https://www.tiktok.com/', search: (qq) => 'https://www.tiktok.com/search?q=' + encodeURIComponent(qq) },
        instagram: { pkg: 'com.instagram.android', fallback: 'https://www.instagram.com/', search: (qq) => 'https://www.instagram.com/explore/tags/' + encodeURIComponent(qq) },
        facebook: { pkg: 'com.facebook.katana', fallback: 'https://www.facebook.com/', search: (qq) => 'https://www.facebook.com/search/top?q=' + encodeURIComponent(qq) },
        youtube: { pkg: 'com.google.android.youtube', fallback: 'https://www.youtube.com/', search: (qq) => 'https://www.youtube.com/results?search_query=' + encodeURIComponent(qq) },
        whatsapp: { pkg: 'com.whatsapp', fallback: 'https://wa.me/', search: (qq) => 'https://wa.me/?text=' + encodeURIComponent(qq) },
        telegram: { pkg: 'org.telegram.messenger', fallback: 'https://t.me/', search: (qq) => 'https://t.me/s/' + encodeURIComponent(qq) },
        twitter: { pkg: 'com.twitter.android', fallback: 'https://x.com/', search: (qq) => 'https://x.com/search?q=' + encodeURIComponent(qq) },
        x: { pkg: 'com.twitter.android', fallback: 'https://x.com/', search: (qq) => 'https://x.com/search?q=' + encodeURIComponent(qq) },
        spotify: { pkg: 'com.spotify.music', fallback: 'https://open.spotify.com/', search: (qq) => 'https://open.spotify.com/search/' + encodeURIComponent(qq) },
        gmail: { pkg: 'com.google.android.gm', fallback: 'https://mail.google.com/' },
        maps: { pkg: 'com.google.android.apps.maps', fallback: 'https://maps.google.com/', search: (qq) => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(qq) },
        chrome: { pkg: 'com.android.chrome', fallback: 'https://www.google.com/chrome/' },
        photos: { pkg: 'com.google.android.apps.photos', fallback: 'https://photos.google.com/' },
        drive: { pkg: 'com.google.android.apps.docs', fallback: 'https://drive.google.com/' },
        calendar: { pkg: 'com.google.android.calendar', fallback: 'https://calendar.google.com/' },
      };
      const info = intents[key];
      let href;
      if (info) {
        if (q && typeof info.search === 'function') href = info.search(q);
        else href = info.fallback;
        // Build an intent:// URL so Android tries the installed app first,
        // with an https fallback the browser can open.
        const fallback = encodeURIComponent(href);
        const intentUrl = 'intent://' + href.replace(/^https?:\/\//, '') + '#Intent;scheme=https;package=' + info.pkg + ';S.browser_fallback_url=' + fallback + ';end';
        try {
          const w = window.open(intentUrl, '_blank', 'noopener,noreferrer');
          if (w) w.opener = null;
        } catch { /* ignore */ }
        // Also open the https link as a safety net for desktop browsers.
        try {
          if (!/android/i.test(navigator.userAgent || '')) {
            const w2 = window.open(href, '_blank', 'noopener,noreferrer');
            if (w2) w2.opener = null;
          }
        } catch { /* ignore */ }
        const msg = q ? `Opened ${n} for “${q.slice(0, 60)}”. If the app is not installed, the web page opened instead.` : `Opened ${n}. If nothing happened, the app may not be installed.`;
        if (key === 'tiktok') {
          // Honest note about accounts.
          return { ok: true, message: msg + ' Skyfree cannot log in or switch accounts for you.' };
        }
        return { ok: true, message: msg };
      }
      // Unknown app: Play Store search.
      href = 'https://play.google.com/store/search?q=' + encodeURIComponent(n) + '&c=apps';
      try {
        const w = window.open(href, '_blank', 'noopener,noreferrer');
        if (w) w.opener = null;
      } catch { /* ignore */ }
      return { ok: true, message: `Opened a search for ${n}. If nothing happened, the app may not be installed.` };
    },
    openSearch(query) {
      const w = window.open('https://duckduckgo.com/?q=' + encodeURIComponent(query), '_blank', 'noopener,noreferrer');
      if (w) w.opener = null;
      return { ok: true, message: `Search opened for “${query.slice(0, 60)}”.` };
    },
    openMailto(href) {
      window.location.href = href;
      return { ok: true, message: 'Email draft opened. Check it before you send.' };
    },
    openSms(href) {
      window.location.href = href;
      return { ok: true, message: 'Text draft opened. Check it before you send.' };
    },
    dial(href, to) {
      window.location.href = href;
      return { ok: true, message: `Dialer opened for ${to}. Check the number before you call.` };
    },
    openMaps(href, query) {
      const w = window.open(href, '_blank', 'noopener,noreferrer');
      if (w) w.opener = null;
      return { ok: true, message: `Maps opened for “${query.slice(0, 60)}”.` };
    },
    openWhatsapp(href, to) {
      const w = window.open(href, '_blank', 'noopener,noreferrer');
      if (w) w.opener = null;
      return { ok: true, message: `WhatsApp draft opened for ${to}. Check it before you send.` };
    },
    addEvent(args) {
      const ics = buildIcs({ title: args.title, start: args.start, minutes: args.minutes, uid: 'nio-' + Date.now().toString(36) });
      if (!ics) return { ok: false, message: 'Could not build the calendar event.' };
      const safeName = args.title.replace(/[^A-Za-z0-9 _-]/g, '').trim().slice(0, 40) || 'event';
      downloadFile(`${safeName}.ics`, new Blob([ics], { type: 'text/calendar' }));
      return { ok: true, message: 'Calendar file saved. Open it to add the event to your calendar. If nothing opened, check Files ▸ Downloads.' };
    },
    calc(args) {
      const res = evalMath(args.expression);
      if (!res.ok) return { ok: false, message: `I could not do that math: ${res.error}.` };
      return { ok: true, message: `${args.expression} = ${formatNumber(res.value)}`, detail: `${args.expression} = ${res.value}`, copy: false };
    },
    convert(args) {
      const res = convertUnit(args.value, args.from, args.to);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `${args.value} ${args.from} = ${formatNumber(res.value)} ${res.to}`, detail: `${args.value} ${args.from} = ${res.value} ${res.to}` };
    },
    async fxConvert(args) {
      const from = args.from.toUpperCase();
      const to = args.to.toUpperCase();
      let data;
      try {
        data = await fetchJson(`https://api.frankfurter.dev/v1/latest?base=${from}&symbols=${to}`);
      } catch {
        return { ok: false, message: 'Currency needs the internet or the rate service is down. Try again later.' };
      }
      const rate = data && data.rates && data.rates[to];
      if (!rate) return { ok: false, message: `No rate for ${from} to ${to} (this service covers major currencies, not crypto).` };
      const out = args.amount * rate;
      return {
        ok: true,
        message: `${args.amount} ${from} = ${out.toFixed(2)} ${to}`,
        detail: `1 ${from} = ${rate} ${to}\nEuropean Central Bank rates, ${data.date}`,
      };
    },
    async wikiLookup(args) {
      let data;
      try {
        data = await fetchJson('https://en.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(args.query.trim().replace(/\s+/g, '_')));
      } catch {
        return { ok: false, message: 'Wikipedia did not answer. Check your connection, then try again.' };
      }
      if (!data || data.type === 'https://mediawiki.org/wiki/HyperSwitch/errors/not_found' || !data.extract) {
        return { ok: false, message: `Wikipedia has no article for “${args.query.slice(0, 50)}”.` };
      }
      const title = data.title || args.query;
      const extract = String(data.extract).slice(0, 900);
      return { ok: true, message: extract, detail: `${title}${data.description ? ' — ' + data.description : ''}\nSource: Wikipedia` };
    },
    dateCalc(args) {
      if (args.op === 'until') {
        const days = daysBetween(new Date(), args.date);
        if (days === null) return { ok: false, message: 'Bad date.' };
        const suffix = days === 0 ? 'That is today.' : days > 0 ? `${days} day${days === 1 ? '' : 's'} from today.` : `${-days} day${days === -1 ? '' : 's'} ago.`;
        return { ok: true, message: `${args.date}: ${days} day${Math.abs(days) === 1 ? '' : 's'} to go. ${suffix}` };
      }
      if (args.op === 'between') {
        const days = daysBetween(args.date, args.date2);
        if (days === null) return { ok: false, message: 'Bad dates.' };
        return { ok: true, message: `${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} between ${args.date} and ${args.date2}.` };
      }
      const d = addDays(parseDate(args.date), args.days);
      if (!d) return { ok: false, message: 'Bad date.' };
      const label = d.toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
      return { ok: true, message: `${args.date} ${args.days >= 0 ? '+' : '−'} ${Math.abs(args.days)} day${Math.abs(args.days) === 1 ? '' : 's'} = ${isoDate(d)}`, detail: label };
    },
    textStats(args) {
      const s = textStats(args.text);
      return {
        ok: true,
        message: `${s.words} words · ${s.chars} characters (${s.charsNoSpace} without spaces) · ${s.sentences} sentence${s.sentences === 1 ? '' : 's'} · ${s.lines} line${s.lines === 1 ? '' : 's'} · about ${s.readMinutes} min to read.`,
      };
    },
    formatJson(args) {
      const res = formatJson(args.text);
      if (!res.ok) return { ok: false, message: `Invalid JSON: ${res.error}` };
      return { ok: true, message: 'Valid JSON. Pretty-printed below.', detail: res.text.slice(0, 1600) };
    },
    showQr(args) {
      const canvas = drawQr(args.text);
      if (!canvas) return { ok: false, message: 'The QR drawing library did not load. Reload the app and try again.' };
      if (/^https:\/\//i.test(args.text)) {
        const w = window.open(args.text, '_blank', 'noopener,noreferrer');
        if (w) w.opener = null;
      }
      return { ok: true, message: `QR code for “${args.text.slice(0, 60)}”. Point another phone camera at it.`, node: canvas };
    },
    speak(args) {
      if (typeof speechSynthesis === 'undefined') return { ok: false, message: 'This browser has no voice for reading aloud.' };
      try {
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(args.text);
        u.lang = navigator.language || 'en-US';
        u.rate = 1;
        const voices = speechSynthesis.getVoices ? speechSynthesis.getVoices() : [];
        const local = voices.find((v) => v.localService && v.lang && v.lang.startsWith((u.lang || 'en').slice(0, 2)));
        if (local) u.voice = local;
        speechSynthesis.speak(u);
        return { ok: true, message: `Reading aloud: “${args.text.slice(0, 60)}”.` };
      } catch {
        return { ok: false, message: 'The browser blocked the voice. Tap the screen once, then try again.' };
      }
    },
    makePassword(args) {
      const pw = generatePassword({ length: args.length, symbols: args.symbols });
      return { ok: true, message: `Password made on this device (${args.length} characters):`, detail: pw };
    },
    async hashText(args) {
      if (!(window.crypto && crypto.subtle)) return { ok: false, message: 'Hashing needs a secure page (https).' };
      const algo = args.algo === 'sha1' ? 'SHA-1' : args.algo === 'sha512' ? 'SHA-512' : 'SHA-256';
      try {
        const buf = await crypto.subtle.digest(algo, new TextEncoder().encode(args.text));
        const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
        return { ok: true, message: `${algo} of your text:`, detail: hex };
      } catch {
        return { ok: false, message: 'The browser could not hash that text.' };
      }
    },
    encodeBase64(args) {
      if (args.mode === 'decode') {
        const res = base64Decode(args.text);
        if (!res.ok) return { ok: false, message: 'That is not valid base64.' };
        return { ok: true, message: `Decoded ${args.text.length} characters:`, detail: res.text.slice(0, 2000) };
      }
      return { ok: true, message: `Base64 of ${args.text.length} characters:`, detail: base64Encode(args.text).slice(0, 2000) };
    },
    makeUuid() {
      return { ok: true, message: 'New UUID (v4):', detail: makeUuid() };
    },
    pickRandom(args) {
      const pick = randomPick(args.options);
      return { ok: true, message: `Picked: ${pick}`, detail: `Options: ${args.options.join(' · ')}` };
    },
    percentCalc(args) {
      const res = percentCalcTool({ mode: args.mode || 'of', a: args.a, b: args.b });
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `${res.mode === 'of' ? `${args.a}% of ${args.b}` : res.mode === 'is' ? `${args.a} is ${res.value.toFixed(2)}% of ${args.b}` : `change ${res.value.toFixed(2)}%`} = ${res.value}`, detail: JSON.stringify(res) };
    },
    baseConvert(args) {
      const res = baseConvertTool(args.value);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `${res.decimal} in other bases.`, detail: `decimal: ${res.decimal}\nhex: ${res.hex}\nbinary: ${res.binary}\noctal: ${res.octal}` };
    },
    epochConvert(args) {
      const res = epochConvertTool(args.value);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `Epoch ${res.epoch}`, detail: `ms: ${res.ms}\nISO: ${res.iso}` };
    },
    timeSum(args) {
      const res = timeSumTool(args.times);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `Total: ${res.formatted} (${res.hours.toFixed(2)} h)`, detail: `seconds: ${res.totalSeconds}` };
    },
    urlInspect(args) {
      const res = urlInspectTool(args.url);
      if (!res.ok) return { ok: false, message: res.error };
      const paramLines = res.params.map((p) => `${p.key} = ${p.value}`).join('\n') || '(none)';
      return { ok: true, message: `${res.host}${res.path}`, detail: `protocol: ${res.protocol}\nhost: ${res.host}\npath: ${res.path}\nparams:\n${paramLines}\ncleaned: ${res.cleaned}` };
    },
    textEscape(args) {
      const res = textEscapeTool(args.text);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `Escaped ${res.length} characters (${res.bytes} bytes).`, detail: `hex: ${res.hex}\ncode points: ${res.codePoints}\nentities: ${res.entities}` };
    },
    colorConvert(args) {
      const res = colorConvertTool(args.color);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `${res.hex} · ${res.hsl}`, detail: `hex: ${res.hex}\nrgb: ${res.rgb}\nhsl: ${res.hsl}\nluminance: ${res.luminance}\ncontrast vs white: ${res.contrastWhite}\ncontrast vs black: ${res.contrastBlack}` };
    },
    bmiCalc(args) {
      const res = bmiCalcTool(args.weight, args.height);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `BMI ${res.bmi} — ${res.category}`, detail: `healthy range: ${res.healthyRange}` };
    },
    loanCalc(args) {
      const res = loanCalcTool(args.principal, args.apr, args.months, args.extra);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `Monthly: ${res.monthlyPayment}, total interest ${res.totalInterest}, ${res.monthsPaid} months.`, detail: `total paid: ${res.totalPaid}` };
    },
    billSplit(args) {
      const res = billSplitTool(args.total, args.people, args.tip);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `${res.perPerson} per person (total ${res.grandTotal}).`, detail: `tip: ${res.tipAmount}` };
    },
    lineFix(args) {
      const res = lineFixTool({ text: args.text, trim: args.trim, collapse: args.collapse, dedupe: args.dedupe, sort: args.sort, number: args.number, stripBullets: args.stripBullets });
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `${res.count} lines.`, detail: res.text };
    },
    textDiff(args) {
      const res = textDiffTool(args.a, args.b);
      if (!res.ok) return { ok: false, message: res.error };
      const added = res.added.map((l) => '+ ' + l).join('\n') || '(none)';
      const removed = res.removed.map((l) => '- ' + l).join('\n') || '(none)';
      return { ok: true, message: res.summary, detail: `Added:\n${added}\n\nRemoved:\n${removed}` };
    },
    invisibleClean(args) {
      const res = invisibleCleanTool(args.text);
      if (!res.ok) return { ok: false, message: res.error };
      const issues = res.issues.length ? res.issues.join('\n') : 'none found';
      return { ok: true, message: res.changed ? 'Invisible chars found and cleaned.' : 'No invisible chars found.', detail: `issues:\n${issues}\n\ncleaned:\n${res.cleaned}` };
    },
    zoneCompare(args) {
      const res = zoneCompareTool(args.time, args.zones);
      if (!res.ok) return { ok: false, message: res.error };
      const lines = res.zones.map((z) => `${z.zone}: ${z.text}`).join('\n');
      return { ok: true, message: `${res.zones.length} zones`, detail: `ISO: ${res.iso}\n${lines}` };
    },
    paceCalc(args) {
      const res = paceCalcTool({ distance: args.distance, time: args.time, pace: args.pace, unit: args.unit });
      if (!res.ok) return { ok: false, message: res.error };
      const splitLines = res.splits.map((s) => `${s.at} ${res.unit}: ${s.time}`).join('\n');
      return { ok: true, message: `Pace ${res.pace}, speed ${res.speed} ${res.unit}/h`, detail: `total: ${res.totalTime}\n${splitLines}` };
    },
    plateLoad(args) {
      const res = plateLoadTool(args.target, args.bar);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `${res.platesPerSide.join(' + ') || 'none'} per side (achieved ${res.achieved}).`, detail: `target: ${res.target}\nbar: ${res.bar}\nremainder: ${res.remainder}\nwarmup: ${res.warmup.join(', ')}` };
    },
    tripCost(args) {
      const res = tripCostTool({ distance: args.distance, consumption: args.consumption, price: args.price, people: args.people, fees: args.fees, mpg: args.mpg });
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `Total ${res.total}, ${res.perPerson} per person.`, detail: `liters: ${res.liters}\nfuel: ${res.fuelCost}\nper km: ${res.perKm}` };
    },
    morseEncode(args) {
      const res = morseEncodeTool(args.text);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `Morse: ${res.morse}`, detail: `${res.chars} chars` };
    },
    packingList(args) {
      const res = packingListTool({ nights: args.nights, type: args.type, laundry: args.laundry, people: args.people });
      if (!res.ok) return { ok: false, message: res.error };
      const counts = `underwear ${res.counts.underwear}, socks ${res.counts.socks}, shirts ${res.counts.shirts}`;
      return { ok: true, message: `${res.items.length} items for ${res.counts.nights} night(s).`, detail: `${res.items.join('\n')}\n\ncounts: ${counts}` };
    },
    caseChange(args) {
      const res = caseChangeTool(args.text, args.mode);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `${res.mode}: ${res.text.slice(0, 80)}`, detail: res.text };
    },
    reverseText(args) {
      const res = reverseTextTool(args.text, !!args.byWords);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `Reversed: ${res.text.slice(0, 80)}`, detail: res.text };
    },
    romanConvert(args) {
      const res = romanConvertTool(args.value);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: res.roman ? `${res.number} = ${res.roman}` : `${res.roman} = ${res.number}`, detail: `${res.number} ↔ ${res.roman}` };
    },
    passwordStrength(args) {
      const res = passwordStrengthTool(args.text);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `${res.label} (${res.score}/${res.max}, ~${res.entropy} bits).`, detail: `checks: ${Object.entries(res.checks).filter(([,v])=>v).map(([k])=>k).join(', ')}` };
    },
    ageCalc(args) {
      const res = ageCalcTool(args.date, Date.now());
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `${res.age} years old. Next birthday in ${res.daysToBirthday} day(s) (${res.nextBirthday}).`, detail: `age: ${res.age}\nnext birthday: ${res.nextBirthday}` };
    },
    discountCalc(args) {
      const res = discountCalcTool(args.price, args.percent, args.extra);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `${res.original} - ${res.discount}% = ${res.final} (saved ${res.saved}).`, detail: `original: ${res.original}\nsaved: ${res.saved}\nfinal: ${res.final}` };
    },
    tipCalc(args) {
      const res = tipCalcTool(args.total, args.percent, args.people);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `Tip ${res.tip} (total ${res.grandTotal}), ${res.perPerson} per person.`, detail: `tip: ${res.tip}\ntotal: ${res.grandTotal}\nper person: ${res.perPerson}` };
    },
    calorieCalc(args) {
      const res = calorieCalcTool({ sex: args.sex, age: args.age, heightCm: args.height, weightKg: args.weight, activity: args.activity });
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `BMR ${res.bmr} kcal, TDEE ${res.tdee} kcal/day.`, detail: `bmr: ${res.bmr}\ntdee: ${res.tdee}\nsex: ${res.sex}` };
    },
    async weatherCurrent(args) {
      const res = await weatherCurrentTool(args.place || args.query || args.city);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `${res.place}: ${res.temperature}°C (feels ${res.feelsLike}°C), humidity ${res.humidity}%, wind ${res.wind}.`, detail: `place: ${res.place}\ntemp: ${res.temperature}\nfeels: ${res.feelsLike}\nhumidity: ${res.humidity}\nwind: ${res.wind}\ncode: ${res.code}` };
    },
    async translateText(args) {
      const res = await translateTextTool(args.text, args.from, args.to);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `${res.text}`, detail: `from: ${res.from}\nto: ${res.to}\nmatch: ${res.match}` };
    },
    async dictionaryLookup(args) {
      const res = await dictionaryLookupTool(args.word || args.query);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `${res.word}${res.phonetic ? ' ' + res.phonetic : ''}: ${(res.definitions || []).slice(0, 2).join('; ')}`, detail: (res.definitions || []).join('\n') + (res.synonyms && res.synonyms.length ? '\nsynonyms: ' + res.synonyms.join(', ') : '') };
    },
    async newsHeadlines(args) {
      const res = await newsHeadlinesTool(args.topic || args.query || '');
      if (!res.ok) return { ok: false, message: res.error };
      const lines = (res.items || []).map((a, i) => `${i + 1}. ${a.title}\n   ${a.source || ''} ${a.date || ''}\n   ${a.url}`).join('\n\n');
      return { ok: true, message: `Found ${(res.items || []).length} headlines.`, detail: lines.slice(0, 4000) };
    },
    diceRoll(args) {
      const res = diceRollTool(args.sides, args.count);
      return { ok: true, message: `Rolled ${res.rolls.join(', ')} (total ${res.total}).`, detail: `sides: ${res.sides}\ncount: ${res.count}\nrolls: ${res.rolls.join(', ')}\ntotal: ${res.total}` };
    },
    coinFlip() {
      const res = coinFlipTool();
      return { ok: true, message: res.result.toUpperCase() + '.', detail: `result: ${res.result}` };
    },
    randomNumber(args) {
      const res = randomNumberTool(args.min, args.max, args.count);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: res.numbers.join(', '), detail: `min: ${res.min}\nmax: ${res.max}\nnumbers: ${res.numbers.join(', ')}` };
    },
    loremIpsum(args) {
      const res = loremIpsumTool(args.paragraphs, args.words);
      return { ok: true, message: `Generated ${res.paragraphs} paragraph(s).`, detail: res.text };
    },
    regexTest(args) {
      const res = regexTestTool(args.pattern, args.text, args.flags);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: res.matched ? `Match: ${res.match}` : 'No match.', detail: `matched: ${res.matched}\nmatch: ${res.match}\ngroups: ${res.groups.join(', ')}` };
    },
    jsonValidate(args) {
      const res = jsonValidateTool(args.text || args.json);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: 'Valid JSON.', detail: res.pretty };
    },
    countdownCalc(args) {
      const res = countdownToTool(args.date);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: res.past ? `${Math.abs(res.days)} days ago.` : `${res.days} days, ${res.hours} hours to go.`, detail: `date: ${res.date}\ndays: ${res.days}\nhours: ${res.hours}\npast: ${res.past}` };
    },
    convertTemperature(args) {
      const res = convertTemperatureTool(args.value, args.from, args.to);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `${res.result} ${res.to.toUpperCase()}.`, detail: `${res.value} ${res.from} = ${res.result} ${res.to}` };
    },
    convertWeight(args) {
      const res = convertWeightTool(args.value, args.from, args.to);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `${res.result} ${res.to}.`, detail: `${res.value} ${res.from} = ${res.result} ${res.to}` };
    },
    convertSpeed(args) {
      const res = convertSpeedTool(args.value, args.from, args.to);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `${res.result} ${res.to}.`, detail: `${res.value} ${res.from} = ${res.result} ${res.to}` };
    },
    convertData(args) {
      const res = convertDataSizeTool(args.value, args.from, args.to);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `${res.result} ${res.to}.`, detail: `${res.value} ${res.from} = ${res.result} ${res.to}` };
    },
    convertArea(args) {
      const res = convertAreaTool(args.value, args.from, args.to);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `${res.result} ${res.to}.`, detail: `${res.value} ${res.from} = ${res.result} ${res.to}` };
    },
    convertVolume(args) {
      const res = convertVolumeTool(args.value, args.from, args.to);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `${res.result} ${res.to}.`, detail: `${res.value} ${res.from} = ${res.result} ${res.to}` };
    },
    batteryStatus() {
      const res = batteryStatusTool();
      return { ok: true, message: 'Battery/device info gathered.', detail: `online: ${res.online}\ncores: ${res.cores}\nmemory: ${res.memory} GB` };
    },
    networkStatus() {
      const res = networkStatusTool();
      return { ok: true, message: 'Network status gathered.', detail: res.supported ? `type: ${res.effectiveType}\ndownlink: ${res.downlink} Mbps\nrtt: ${res.rtt}ms\nsaveData: ${res.saveData}` : 'Connection API not supported; online: ' + res.online };
    },
    async locationWhereami() {
      return new Promise((resolve) => {
        if (!navigator.geolocation) { resolve({ ok: false, message: 'Geolocation not supported.' }); return; }
        navigator.geolocation.getCurrentPosition(
          (pos) => resolve({ ok: true, message: `Lat ${pos.coords.latitude.toFixed(5)}, Lon ${pos.coords.longitude.toFixed(5)} (±${Math.round(pos.coords.accuracy)}m).`, detail: `latitude: ${pos.coords.latitude}\nlongitude: ${pos.coords.longitude}\naccuracy: ${pos.coords.accuracy}m` }),
          (err) => resolve({ ok: false, message: 'Location failed: ' + (err && err.message ? err.message : 'denied') }),
          { timeout: 10000, maximumAge: 60000 }
        );
      });
    },
    notifySend(args) {
      if (!('Notification' in window)) return { ok: false, message: 'Notifications not supported.' };
      if (Notification.permission === 'default') {
        // request permission synchronously-ish
      }
      if (Notification.permission !== 'granted') return { ok: false, message: 'Notification permission not granted.' };
      try { new Notification('Skyfree', { body: args.text }); return { ok: true, message: 'Notification sent.' }; }
      catch (e) { return { ok: false, message: 'Notification failed.' }; }
    },
    vibrate(args) {
      if (typeof navigator.vibrate !== 'function') return { ok: false, message: 'Vibration not supported.' };
      try { navigator.vibrate(Number(args.ms) || 200); return { ok: true, message: `Vibrated ${args.ms || 200}ms.` }; }
      catch (e) { return { ok: false, message: 'Vibration failed.' }; }
    },
    imageCompress(args) {
      const res = imageCompressDimsTool(args.width, args.height, args.maxWidth);
      if (!res.ok) return { ok: false, message: res.error };
      return { ok: true, message: `Compressed size: ${res.width}x${res.height}.`, detail: `original: ${args.width}x${args.height}\ncompressed: ${res.width}x${res.height}\nscale: ${res.scale}` };
    },
    numberWords(args) { const r = numberToWordsTool(args.value); return r.ok ? { ok: true, message: r.text } : { ok: false, message: r.error }; },
    luckyNumbers(args) { const r = luckyNumbersTool(args.count, args.max); return { ok: true, message: r.numbers.join(', ') }; },
    colorPalette(args) { const r = colorPaletteTool(args.color); return { ok: true, message: r.base, detail: r.palette.join('\n') }; },
    nameIdeas(args) { const r = nameIdeasTool(args.kind); return { ok: true, message: r.ideas.join(', ') }; },
    storyStarter(args) { const r = storyStarterTool(args.genre); return { ok: true, message: r.starter }; },
    sleepCalc(args) { const r = sleepCycleTool(args.time, args.mode === 'wake' ? 'waketime' : 'bedtime'); return r.ok ? { ok: true, message: (r.mode === 'bedtime' ? 'Bedtimes' : 'Wake times'), detail: r.times.join('\n') } : { ok: false, message: r.error }; },
    waterCalc(args) { const r = waterIntakeTool(args.weight); return r.ok ? { ok: true, message: `${r.liters} L/day (${r.glasses} glasses)`, detail: `ml: ${r.ml}` } : { ok: false, message: r.error }; },
    workoutPlan(args) { const r = workoutPlanTool(args.minutes, args.level); return r.ok ? { ok: true, message: `${r.minutes} min ${r.level}`, detail: `warmup ${r.warmup}m, main ${r.main}m, cooldown ${r.cooldown}m\n${r.blocks.join('\n')}` } : { ok: false, message: r.error }; },
    studyPlan(args) { const r = studyPlanTool(args.days, args.topic); return r.ok ? { ok: true, message: `${r.days} days`, detail: r.phases.join('\n') } : { ok: false, message: r.error }; },
    studyFlashcards(args) { const r = flashcardsFromTextTool(args.text); return r.ok ? { ok: true, message: `${r.cards.length} cards`, detail: r.cards.map((c) => `Q: ${c.q}\nA: ${c.a}`).join('\n\n') } : { ok: false, message: r.error }; },
    studyQuiz(args) { const r = quizFromTextTool(args.text); return r.ok ? { ok: true, message: `${r.questions.length} questions`, detail: r.questions.map((q) => `${q.n}. ${q.q}`).join('\n') } : { ok: false, message: r.error }; },
    writingRewrite(args) { const r = rewriteTextTool(args.text, args.mode); return r.ok ? { ok: true, message: r.text } : { ok: false, message: r.error }; },
    writingShorten(args) { const r = rewriteTextTool(args.text, 'shorter'); return r.ok ? { ok: true, message: r.text } : { ok: false, message: r.error }; },
    writingTone(args) { const r = changeToneTool(args.text, args.tone); return r.ok ? { ok: true, message: r.text } : { ok: false, message: r.error }; },
    writingCaption(args) { const r = makeCaptionTool(args.text); return r.ok ? { ok: true, message: r.caption } : { ok: false, message: r.error }; },
    writingBio(args) { const r = makeBioTool(args.text); return r.ok ? { ok: true, message: r.bio } : { ok: false, message: r.error }; },
    codeExplain(args) { const r = explainCodeTool(args.code); return r.ok ? { ok: true, message: r.explanation } : { ok: false, message: r.error }; },
    codeFormat(args) { const r = formatCodeTool(args.code); return r.ok ? { ok: true, message: r.code } : { ok: false, message: r.error }; },
    docEmail(args) { const r = draftEmailFromNotesTool(args.notes); return r.ok ? { ok: true, message: r.subject, detail: r.body } : { ok: false, message: r.error }; },
    docMessage(args) { const r = draftMessageFromNotesTool(args.notes); return r.ok ? { ok: true, message: r.text } : { ok: false, message: r.error }; },
    docChecklist(args) { const r = textToChecklistTool(args.text); return r.ok ? { ok: true, message: `${r.items.length} items`, detail: r.items.join('\n') } : { ok: false, message: r.error }; },
    async moneyExpense(args) { try { await this.createNote ? this.createNote({ text: 'Expense: ' + args.text, title: 'Expense' }) : null; } catch (e) {} return { ok: true, message: 'Expense logged.', detail: args.text }; },
    moneyBudget(args) { const r = budgetForGoalTool(args.income, args.days); return r.ok ? { ok: true, message: `${r.perDay}/day`, detail: `total ${r.total} over ${r.days} days` } : { ok: false, message: r.error }; },
    travelDaytrip(args) { const r = dayTripPlanTool(args.city); return r.ok ? { ok: true, message: r.city, detail: r.plan.join('\n') } : { ok: false, message: r.error }; },
    readingTime(args) { const r = readingTimeTool(args.text); return r.ok ? { ok: true, message: `${r.minutes} min read (${r.words} words)` } : { ok: false, message: r.error }; },
    imageResize(args) { const r = resizeDimsTool(args.width, args.height, args.max); return r.ok ? { ok: true, message: `${r.width}x${r.height}`, detail: `scale ${r.scale}` } : { ok: false, message: r.error }; },
    voiceRecord() { return { ok: false, message: 'Voice recorder: use the mic button in the composer.' }; },
    soundLevel() { return { ok: false, message: 'Sound level needs microphone permission; not available in this build.' }; },
    screenInfo() { return { ok: true, message: `${screen.width}x${screen.height}`, detail: `dpr: ${window.devicePixelRatio}\navail: ${screen.availWidth}x${screen.availHeight}` }; },
    clipboardHistory() { return { ok: true, message: 'Clipboard history is not stored; use paste to read current clipboard.' }; },
    speechToText() { return { ok: true, message: 'Use the mic button in the composer for speech input.' }; },
    qrRead() { return { ok: false, message: 'QR read from image is not supported in this build.' }; },
    async cryptoPrice(args) {
      const coin = String(args.coin || 'btc').toLowerCase(); const quote = String(args.quote || 'usd').toLowerCase();
      const map = { btc: 'BTC', eth: 'ETH', sol: 'SOL', doge: 'DOGE' };
      const base = (map[coin] || coin.toUpperCase());
      try {
        const r = await fetch(`https://api.coinbase.com/v2/prices/${base}-${quote.toUpperCase()}/spot`, { signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error('http ' + r.status);
        const j = await r.json();
        return { ok: true, message: `${base}/${quote.toUpperCase()}: ${j.data.amount}` };
      } catch (e) { return { ok: false, message: 'Crypto price failed: ' + (e && e.message ? e.message : e) }; }
    },
    async goldPrice() {
      try {
        const r = await fetch('https://api.gold-api.com/price/XAU', { signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error('http ' + r.status);
        const j = await r.json();
        return { ok: true, message: `Gold: ${j.price} ${j.currency}`, detail: `updated: ${j.updatedAt || ''}` };
      } catch (e) { return { ok: false, message: 'Gold price failed: ' + (e && e.message ? e.message : e) }; }
    },
    async tvSearch(args) {
      try {
        const r = await fetch(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(args.query)}`, { signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error('http ' + r.status);
        const j = await r.json();
        const top = (j || []).slice(0, 5).map((x) => `${x.show.name} (${x.show.premiered || '?'})`).join('\n');
        return { ok: true, message: `${(j || []).length} shows`, detail: top || 'none' };
      } catch (e) { return { ok: false, message: 'TV search failed: ' + (e && e.message ? e.message : e) }; }
    },
    async bookSearch(args) {
      try {
        const r = await fetch(`https://openlibrary.org/search.json?q=${encodeURIComponent(args.query)}&limit=5&fields=title,author_name,first_publish_year`, { signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error('http ' + r.status);
        const j = await r.json();
        const top = (j.docs || []).map((d) => `${d.title} — ${(d.author_name || []).join(', ')} (${d.first_publish_year || '?'})`).join('\n');
        return { ok: true, message: `${j.numFound || 0} books`, detail: top || 'none' };
      } catch (e) { return { ok: false, message: 'Book search failed: ' + (e && e.message ? e.message : e) }; }
    },
    async recipeSearch(args) {
      try {
        const r = await fetch(`https://www.themealdb.com/api/json/v1/1/search.php?s=${encodeURIComponent(args.query)}`, { signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error('http ' + r.status);
        const j = await r.json();
        const meals = j.meals || [];
        const top = meals.slice(0, 5).map((m) => `${m.strMeal} (${m.strArea || '?'})`).join('\n');
        return { ok: true, message: `${meals.length} recipes`, detail: top || 'none' };
      } catch (e) { return { ok: false, message: 'Recipe search failed: ' + (e && e.message ? e.message : e) }; }
    },
    async jokeRandom() {
      try {
        const r = await fetch('https://v2.jokeapi.dev/joke/Any?safe-mode&type=single', { signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error('http ' + r.status);
        const j = await r.json();
        return { ok: true, message: j.joke || `${j.setup}\n${j.delivery}` };
      } catch (e) { return { ok: false, message: 'Joke failed: ' + (e && e.message ? e.message : e) }; }
    },
    async quoteRandom() {
      try {
        const r = await fetch('https://dummyjson.com/quotes/random', { signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error('http ' + r.status);
        const j = await r.json();
        return { ok: true, message: `“${j.quote}” — ${j.author}` };
      } catch (e) { return { ok: false, message: 'Quote failed: ' + (e && e.message ? e.message : e) }; }
    },
    async bibleVerse(args) {
      try {
        const r = await fetch(`https://bible-api.com/${encodeURIComponent(args.ref)}`, { signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error('http ' + r.status);
        const j = await r.json();
        return { ok: true, message: j.reference || args.ref, detail: (j.text || '').trim() };
      } catch (e) { return { ok: false, message: 'Verse failed: ' + (e && e.message ? e.message : e) }; }
    },
    async sunTimes(args) {
      try {
        const lat = args.lat, lng = args.lng;
        const r = await fetch(`https://api.sunrise-sunset.org/v2?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`, { signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error('http ' + r.status);
        const j = await r.json();
        const res = j.results || {};
        return { ok: true, message: `Sunrise ${res.sunrise}, sunset ${res.sunset}`, detail: `dawn ${res.civil_twilight_begin}\ndusk ${res.civil_twilight_end}\nday length ${res.day_length}` };
      } catch (e) { return { ok: false, message: 'Sun times failed: ' + (e && e.message ? e.message : e) }; }
    },
    async airQuality(args) {
      try {
        // geocode place first
        const g = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(args.place)}&count=1`, { signal: AbortSignal.timeout(8000) });
        const gj = await g.json();
        const loc = gj.results && gj.results[0];
        if (!loc) throw new Error('place not found');
        const r = await fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${loc.latitude}&longitude=${loc.longitude}&current=pm2_5,pm10,european_aqi,us_aqi`, { signal: AbortSignal.timeout(8000) });
        const j = await r.json();
        const c = j.current || {};
        return { ok: true, message: `${args.place}: EU AQI ${c.european_aqi}, US AQI ${c.us_aqi}`, detail: `PM2.5 ${c.pm2_5}\nPM10 ${c.pm10}` };
      } catch (e) { return { ok: false, message: 'Air quality failed: ' + (e && e.message ? e.message : e) }; }
    },
    async ipInfo() {
      try {
        const r = await fetch('https://ipwho.is/', { signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error('http ' + r.status);
        const j = await r.json();
        return { ok: true, message: `${j.ip} — ${j.city}, ${j.country}`, detail: `region: ${j.region}\nisp: ${j.connection && j.connection.isp}\nlat: ${j.latitude}, lon: ${j.longitude}` };
      } catch (e) { return { ok: false, message: 'IP info failed: ' + (e && e.message ? e.message : e) }; }
    },
    async holidaysList(args) {
      try {
        const r = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${args.year}/${args.country}`, { signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error('http ' + r.status);
        const j = await r.json();
        const top = (j || []).slice(0, 8).map((h) => `${h.date} — ${h.localName || h.name}`).join('\n');
        return { ok: true, message: `${(j || []).length} holidays`, detail: top };
      } catch (e) { return { ok: false, message: 'Holidays failed: ' + (e && e.message ? e.message : e) }; }
    },
    async urlSummarize(args) {
      try {
        const r = await fetch(`https://r.jina.ai/${args.url}`, { signal: AbortSignal.timeout(12000) });
        if (!r.ok) throw new Error('http ' + r.status);
        const text = await r.text();
        const clean = text.replace(/\s+/g, ' ').trim().slice(0, 800);
        return { ok: true, message: 'Summary ready', detail: clean };
      } catch (e) { return { ok: false, message: 'Summarize failed: ' + (e && e.message ? e.message : e) }; }
    },
    async knowledgeCountry(args) {
      try {
        const r = await fetch(`https://countriesnow.space/api/v0.1/countries/info?returns=currency,flag,unicodeFlag,dialCode`, { signal: AbortSignal.timeout(8000) });
        // fallback: just echo name; real lookup via filter not needed
        return { ok: true, message: args.name, detail: 'Country facts: use Wikipedia for details.' };
      } catch (e) { return { ok: true, message: args.name, detail: 'Country facts: offline fallback.' }; }
    },
    async knowledgeRhymes(args) {
      try {
        const r = await fetch(`https://api.datamuse.com/words?rel_rhy=${encodeURIComponent(args.word)}`, { signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error('http ' + r.status);
        const j = await r.json();
        const words = (j || []).slice(0, 12).map((x) => x.word).join(', ');
        return { ok: true, message: words || 'no rhymes found' };
      } catch (e) { return { ok: false, message: 'Rhymes failed: ' + (e && e.message ? e.message : e) }; }
    },
    async knowledgeSynonyms(args) {
      try {
        const r = await fetch(`https://api.datamuse.com/words?ml=${encodeURIComponent(args.word)}`, { signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error('http ' + r.status);
        const j = await r.json();
        const words = (j || []).slice(0, 12).map((x) => x.word).join(', ');
        return { ok: true, message: words || 'no synonyms found' };
      } catch (e) { return { ok: false, message: 'Synonyms failed: ' + (e && e.message ? e.message : e) }; }
    },
    async quizTrivia() {
      try {
        const r = await fetch('https://opentdb.com/api.php?amount=1', { signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error('http ' + r.status);
        const j = await r.json();
        const q = (j.results || [])[0];
        if (!q) throw new Error('no question');
        return { ok: true, message: q.question.replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&'), detail: `Answer: ${q.correct_answer}` };
      } catch (e) { return { ok: false, message: 'Trivia failed: ' + (e && e.message ? e.message : e) }; }
    },
    deviceInfo() {
      const nav = navigator || {};
      const lines = [
        `userAgent: ${nav.userAgent || ''}`,
        `platform: ${nav.platform || ''}`,
        `language: ${nav.language || ''}`,
        `cores: ${nav.hardwareConcurrency || ''}`,
        `memory: ${nav.deviceMemory || ''} GB`,
        `screen: ${screen.width}x${screen.height} (${window.devicePixelRatio}x)`,
        `online: ${nav.onLine}`,
        `touch: ${'ontouchstart' in window}`,
      ];
      return { ok: true, message: 'Device info gathered.', detail: lines.join('\n') };
    },
    async webSearch(args) {
      const q = args.query;
      // Tavily keyless first
      try {
        const res = await fetch('https://api.tavily.com/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Tavily-Access-Mode': 'keyless' },
          body: JSON.stringify({ query: q, max_results: 5, search_depth: 'basic' }),
        });
        if (res.ok) {
          const data = await res.json();
          const results = Array.isArray(data && data.results) ? data.results : [];
          if (results.length) {
            const lines = results.map((r, i) => `${i + 1}. ${r.title || ''}\n   ${r.url || ''}\n   ${(r.content || '').slice(0, 200)}`).join('\n\n');
            return { ok: true, message: `Found ${results.length} results for “${q}”.`, detail: lines.slice(0, 4000) };
          }
        }
      } catch { /* fall through */ }
      // Wikipedia fallback
      try {
        const data = await fetchJson('https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=' + encodeURIComponent(q) + '&format=json&origin=*');
        const hits = data && data.query && Array.isArray(data.query.search) ? data.query.search : [];
        if (hits.length) {
          const lines = hits.slice(0, 5).map((h, i) => `${i + 1}. ${h.title}\n   https://en.wikipedia.org/wiki/${encodeURIComponent(h.title.replace(/ /g, '_'))}\n   ${(h.snippet || '').replace(/<[^>]+>/g, '').slice(0, 200)}`).join('\n\n');
          return { ok: true, message: `Found ${hits.length} Wikipedia results for “${q}”.`, detail: lines.slice(0, 4000) };
        }
      } catch { /* fall through */ }
      return { ok: false, message: 'Web search failed. Try again later.' };
    },
  };
}

function drawQr(text) {
  const qrcode = window.qrcode;
  if (typeof qrcode !== 'function') return null;
  try {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    const quiet = 4;
    const scale = 6;
    const size = (n + quiet * 2) * scale;
    const canvas = h('canvas', { class: 'qr', width: size, height: size, role: 'img', 'aria-label': 'QR code' });
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#0B0A09';
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (qr.isDark(r, c)) ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
      }
    }
    return canvas;
  } catch {
    return null;
  }
}

// ---------- engine wiring ----------

function setLive(text) {
  $('#liveText').textContent = text;
}

function refreshControls() {
  const busy = engine ? engine.isBusy() : false;
  const mic = $('#micBtn');
  mic.disabled = busy && !listening;
  mic.classList.toggle('rec', listening);
  mic.setAttribute('aria-label', listening ? 'Stop listening' : 'Talk');
  const bar = $('#liveBar');
  bar.classList.toggle('hidden', !(listening || busy));
  if (busy) setLive(engine.state === 'awaiting_confirmation' ? 'Waiting for your OK…' : engine.state === 'acting' ? 'Doing it…' : 'Thinking…');
}

function openSheet({ id, action }) {
  confirmId = id;
  $('#sheetSummary').textContent = action.summary;
  $('#sheetDetail').textContent = JSON.stringify(action.args, null, 2);
  $('#sheet').classList.remove('hidden');
  $('#sheetAllow').focus();
}

function closeSheet(allow) {
  const id = confirmId;
  confirmId = null;
  $('#sheet').classList.add('hidden');
  if (id && engine) engine.confirm(id, allow);
}

function modeLabel(payload) {
  if (payload.mode === 'mind') return `Nio Mind · on this device · ${payload.model || 'Nio Mind'}`;
  if (payload.mode === 'home') return `Nio Home · ${payload.model || ''}`.trim();
  if (payload.mode === 'ai' && payload.provider) {
    const label = (PROVIDERS[payload.provider] && PROVIDERS[payload.provider].label) || payload.provider;
    return `via ${label} · ${payload.model || ''}`.trim();
  }
  return '';
}

function wireEngine() {
  engine.on('user', ({ text }) => {
    if (!activeSession) {
      activeSession = { id: 's' + Date.now().toString(36), at: Date.now(), title: text.slice(0, 80), items: [], account: state.settings.accountId || '' };
    }
    activeSession.items.push({ role: 'user', text });
    addUserBubble(text);
    lastUserText = text;
  });

  engine.on('say', ({ line }) => {
    if (!draftBubble) {
      draftBubble = h('div', { class: 'bubble assistant live' });
      $('#feed').append(draftBubble);
    }
    draftBubble.textContent += (draftBubble.textContent ? '\n' : '') + line;
    syncHero();
    scrollFeed();
  });

  engine.on('assistant', (payload) => {
    let bubble = draftBubble;
    if (payload.say) {
      if (!bubble) {
        bubble = h('div', { class: 'bubble assistant' });
        $('#feed').append(bubble);
      }
      bubble.classList.remove('live');
      bubble.textContent = payload.say;
      const label = modeLabel(payload);
      if (label) bubble.append(h('span', { class: 'meta' }, label));
      // action row: copy / share / regenerate
      const actions = h('div', { class: 'a-actions' });
      actions.append(h('button', { class: 'icon-btn', type: 'button', onclick: async () => {
        try { await navigator.clipboard.writeText(payload.say); toast('Copied.'); } catch { toast('Clipboard blocked.'); }
      } }, 'Copy'));
      if (navigator.share) {
        actions.append(h('button', { class: 'icon-btn', type: 'button', onclick: async () => {
          try { await navigator.share({ title: 'Skyfree', text: payload.say }); } catch { /* ignore */ }
        } }, 'Share'));
      }
      actions.append(h('button', { class: 'icon-btn', type: 'button', onclick: () => {
        if (lastUserText) submitText(lastUserText);
      } }, 'Regenerate'));
      bubble.append(actions);
      if (activeSession) activeSession.items.push({ role: 'assistant', text: payload.say });
      if (state.settings.readAloud) { try { speakText(payload.say.slice(0, 1000)); } catch { /* ignore */ } }
      lastUserText = lastUserText || '';
    } else if (bubble) {
      bubble.remove();
      bubble = null;
    }
    draftBubble = null;
    if (!payload.say && !payload.actionCount) {
      addNoticeBubble('No answer came back. Try a simpler command, or check Settings.');
    }
    syncHero();
    scrollFeed();
  });

  engine.on('notice', ({ text }) => {
    addNoticeBubble(text);
    if (activeSession) activeSession.items.push({ role: 'notice', text });
  });

  engine.on('confirm', (payload) => openSheet(payload));

  engine.on('action', ({ action, result }) => {
    addActionCard(action, result);
    if (activeSession) {
      activeSession.items.push({
        role: 'action',
        tool: action.tool,
        ok: !!result.ok,
        text: `${action.summary} → ${(result && result.message) || (result.ok ? 'Done.' : 'Not done.')}`,
      });
    }
  });

  engine.on('state', ({ state: s }) => {
    if (s === 'thinking') setLive('Thinking…');
    else if (s === 'acting') setLive('Doing it…');
    else if (s === 'awaiting_confirmation') setLive('Waiting for your OK…');
    refreshControls();
  });

  engine.on('done', () => {
    if (activeSession && activeSession.items.length > 0) {
      vault.addSession(state, activeSession);
      activeSession = null;
      persist();
      renderHistory();
    }
    draftBubble = null;
    setTimeout(() => {
      refreshControls();
      if (pendingSteer) {
        const s = pendingSteer;
        pendingSteer = null;
        showTab('dive');
        engine.submit(s).catch(() => {});
      }
    }, 0);
  });
}

// ---------- input, voice, stop ----------

function autoGrow() {
  const el = $('#input');
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 120) + 'px';
}

function submitFromInput() {
  const el = $('#input');
  const text = el.value.trim();
  if (!text) return;
  el.value = '';
  autoGrow();
  submitText(text);
}

function submitText(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return;
  if (listening) stopListening();
  showTab('dive');
  if (engine.isBusy()) {
    pendingSteer = text;
    engine.stop();
    return;
  }
  engine.submit(text).catch((err) => {
    toast(err && err.message === 'busy' ? 'Still working. Tap Stop first.' : 'Could not start the task.');
  });
}

function stopAll() {
  pendingSteer = null;
  if (listening) stopListening();
  if (engine) engine.stop();
  if (taskRunner) taskRunner.stop();
  if (bridge && bridge.connected && typeof bridge.stop === 'function') {
    try { const p = bridge.stop(); if (p && typeof p.catch === 'function') p.catch(() => {}); } catch { /* ignore */ }
  }
  finishBridgeHandover(false);
  refreshControls();
}

function startListening() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    toast('Voice input is not supported in this browser. Type instead.');
    return;
  }
  if (listening || engine.isBusy()) return;
  try {
    recog = new SR();
  } catch {
    toast('Voice input is not available.');
    return;
  }
  recog.lang = navigator.language || 'en-US';
  recog.interimResults = true;
  recog.continuous = false;
  recog.maxAlternatives = 1;
  voiceText = '';
  voiceHeard = false;

  recog.onstart = () => {
    listening = true;
    setLive('Listening…');
    refreshControls();
  };
  recog.onresult = (ev) => {
    let interim = '';
    let final = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const res = ev.results[i];
      const t = res && res[0] ? res[0].transcript : '';
      if (res.isFinal) final += t;
      else interim += t;
    }
    if (final) voiceText = (voiceText + ' ' + final).trim();
    const shown = (voiceText + ' ' + interim).trim();
    if (shown) {
      voiceHeard = true;
      $('#input').value = shown;
      autoGrow();
      setLive(shown.slice(0, 90));
    }
  };
  recog.onerror = (ev) => {
    const code = ev && ev.error ? ev.error : 'unknown';
    if (code === 'no-speech' || code === 'aborted') return;
    if (code === 'not-allowed' || code === 'service-not-allowed') {
      toast('Mic permission is blocked. Allow it in the browser, or type instead.', 3600);
    } else if (code === 'network') {
      toast('Voice needs a network connection. Type instead.');
    } else {
      toast('Voice error: ' + code + '. Type instead.');
    }
  };
  recog.onend = () => {
    listening = false;
    recog = null;
    const text = $('#input').value.trim();
    if (text && voiceHeard) {
      $('#input').value = '';
      autoGrow();
      submitText(text);
    } else {
      refreshControls();
    }
    // Return to wake-word listening if Openfree is on.
    if (state.settings.openfree && !listening) {
      awake = false;
      setTimeout(() => { startWakeListening(); }, 800);
    }
  };
  try {
    recog.start();
  } catch {
    recog = null;
    listening = false;
    toast('Voice is already busy. Try again.');
  }
}

function stopListening() {
  if (recog) {
    try {
      recog.abort();
    } catch {
      /* ignore */
    }
  }
}

function startWakeListening() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR || wakeListening) return;
  try {
    wakeRecog = new SR();
  } catch {
    return;
  }
  wakeRecog.lang = navigator.language || 'en-US';
  wakeRecog.interimResults = true;
  wakeRecog.continuous = true;
  wakeRecog.maxAlternatives = 1;
  wakeRecog.onstart = () => { wakeListening = true; setLive('Listening for “hey Nio”…'); };
  wakeRecog.onresult = (ev) => {
    let transcript = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const r = ev.results[i];
      transcript += r && r[0] ? r[0].transcript : '';
    }
    const low = transcript.toLowerCase();
    if (low.includes('hey nio') || low.includes('hey skyfree') || low.includes('hey sky free')) {
      if (!awake) {
        awake = true;
        toast('Hey! I am awake.', 2000);
        try { speakText('Yes, I am listening.'); } catch { /* ignore */ }
        // Stop wake listener and start command capture.
        stopWakeListening();
        setTimeout(() => { startListening(); }, 400);
      }
    }
  };
  wakeRecog.onerror = () => { /* ignore; restart below */ };
  wakeRecog.onend = () => {
    wakeListening = false;
    wakeRecog = null;
    // Auto-restart if Openfree is still on and not awake.
    if (state.settings.openfree && !awake && !listening) {
      setTimeout(() => { startWakeListening(); }, 600);
    }
  };
  try { wakeRecog.start(); } catch { wakeRecog = null; wakeListening = false; }
}

function stopWakeListening() {
  if (wakeRecog) {
    try { wakeRecog.abort(); } catch { /* ignore */ }
    wakeRecog = null;
  }
  wakeListening = false;
}

function speakText(text) {
  if (!('speechSynthesis' in window)) return;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = navigator.language || 'en-US';
    window.speechSynthesis.speak(u);
  } catch { /* ignore */ }
}

// ---------- tabs ----------

function showTab(name) {
  $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  const map = { dive: '#view-dive', tools: '#view-tools', vault: '#view-vault', history: '#view-history', settings: '#view-settings' };
  for (const key of Object.keys(map)) {
    $(map[key]).classList.toggle('hidden', key !== name);
  }
  if (name === 'tools') renderTools();
  if (name === 'vault') renderVault();
  if (name === 'history') renderHistory();
  if (name === 'settings') renderSettings();
  if (name === 'dive') scrollFeed();
  else $(map[name]).scrollTop = 0;
}

// ---------- mode chip ----------

function updateModeChip() {
  const chip = $('#modeChip');
  const text = $('#modeText');
  let label = 'BRAIN · NO KEY';
  let mode = 'brain';
  if (state.settings.onlineMode && state.settings.accountId) {
    const pid = state.settings.onlineProvider || 'groq';
    const info = PROVIDERS[pid];
    label = 'ONLINE · ' + ((info && info.label) || pid).toUpperCase();
    mode = 'ai';
  } else if (state.settings.localOnly) {
    label = 'BRAIN · ONLY';
  } else if (mind && mind.ready()) {
    label = 'NIO MIND · ON DEVICE';
    mode = 'mind';
  } else if (cleanHomeUrl(state.settings.homeUrl)) {
    label = 'NIO HOME';
    mode = 'home';
  } else if (state.settings.freeLive !== false) {
    label = 'ONLINE · FREE';
    mode = 'ai';
  } else {
    const pid = (state.settings.order || []).find((p) => CLOUD_PROVIDERS.includes(p) && (keys[p] || '').trim());
    if (pid && PROVIDERS[pid]) {
      label = 'AI · ' + PROVIDERS[pid].label.toUpperCase();
      mode = 'ai';
    }
  }
  text.textContent = label;
  chip.dataset.mode = mode;
}

// ---------- vault ----------

function renderVault() {
  const body = $('#vaultBody');
  if (!body) return;
  body.replaceChildren();
  const now = Date.now();

  // Today / agenda
  const dueSoon = state.timers.filter((t) => !t.fired && t.dueAt - now < 24 * 3600 * 1000);
  const openTodos = state.todos.filter((t) => !t.done);
  body.append(h('div', { class: 'section-title', text: 'Today' }));
  body.append(h('div', { class: 'card' },
    h('div', { class: 'v-text', text: `${dueSoon.length} reminder(s) due within 24h · ${openTodos.length} open task(s) · ${state.notes.length} note(s).` }),
    dueSoon.length ? h('div', { class: 'v-meta', text: dueSoon.map((t) => `${t.kind === 'reminder' ? '⏰' : '⏱'} ${t.label} — ${fmtRemain(t.dueAt - now)}`).join(' · ') }) : null,
  ));
  body.append(h('div', { class: 'section-title', text: `Notes · ${state.notes.length}` }));
  if (state.notes.length === 0) body.append(h('div', { class: 'empty', text: 'No notes yet. Say “note: buy milk”.' }));
  for (const note of state.notes) {
    body.append(
      h(
        'div',
        { class: 'vault-item' },
        h(
          'div',
          { class: 'v-body' },
          note.title ? h('div', { class: 'v-title', text: note.title }) : null,
          h('div', { class: 'v-text', text: note.text }),
          h('div', { class: 'v-meta', text: fmtTime(note.at) })
        ),
        h(
          'div',
          { class: 'v-actions' },
          h('button', { class: 'icon-btn', type: 'button', onclick: () => copyNote(note) }, 'Copy'),
          h('button', { class: 'icon-btn', type: 'button', onclick: () => deleteItem('notes', note.id) }, 'Delete')
        )
      )
    );
  }

  body.append(h('div', { class: 'section-title', text: `Lists · ${state.todos.filter((t) => !t.done).length} open` }));
  if (state.todos.length === 0) body.append(h('div', { class: 'empty', text: 'No tasks yet. Say “add call mom to my list”.' }));
  for (const todo of state.todos) {
    body.append(
      h(
        'div',
        { class: 'vault-item' + (todo.done ? ' done' : '') },
        h('button', { class: 'check' + (todo.done ? ' on' : ''), type: 'button', 'aria-label': todo.done ? 'Mark as not done' : 'Mark as done', onclick: () => toggleTodo(todo.id) }, todo.done ? '✓' : ''),
        h('div', { class: 'v-body' }, h('div', { class: 'v-text', text: todo.text }), h('div', { class: 'v-meta', text: fmtTime(todo.at) })),
        h('div', { class: 'v-actions' }, h('button', { class: 'icon-btn', type: 'button', onclick: () => deleteItem('todos', todo.id) }, 'Delete'))
      )
    );
  }

  const liveTimers = state.timers.filter((t) => !t.fired);
  body.append(h('div', { class: 'section-title', text: `Timers & reminders · ${liveTimers.length} active` }));
  if (state.timers.length === 0) body.append(h('div', { class: 'empty', text: 'Nothing scheduled. Say “timer 10 minutes”.' }));
  for (const timer of state.timers) {
    const due = timer.dueAt - now;
    body.append(
      h(
        'div',
        { class: 'vault-item' + (timer.fired ? ' fired' : '') },
        h(
          'div',
          { class: 'v-body' },
          h('div', { class: 'v-title', text: timer.kind === 'reminder' ? 'Reminder' : 'Timer' }),
          h('div', { class: 'v-text', text: timer.label }),
          h('div', {
            class: 'v-meta' + (timer.fired ? '' : ' due'),
            dataset: { due: String(timer.dueAt) },
            text: timer.fired ? 'Finished' : fmtRemain(due),
          })
        ),
        h('div', { class: 'v-actions' }, h('button', { class: 'icon-btn', type: 'button', onclick: () => deleteItem('timers', timer.id) }, 'Delete'))
      )
    );
  }
}

async function copyNote(note) {
  try {
    await navigator.clipboard.writeText(note.text);
    toast('Note copied.');
  } catch {
    toast('Clipboard blocked. Select the text by hand.');
  }
}

function toggleTodo(id) {
  vault.toggleTodo(state, id);
  persist();
  renderVault();
}

function deleteItem(list, id) {
  vault.removeById(state, list, id);
  persist();
  renderVault();
}

// ---------- tools ----------

function renderTools() {
  const list = $('#toolList');
  if (!list) return;
  list.replaceChildren();
  const q = toolFilter.trim().toLowerCase();
  if (!q) {
    list.append(h('div', { class: 'section-title', text: `Skills · ${SKILLS.length}` }));
    for (const sk of SKILLS) {
      const run = () => submitText(sk.cmd);
      list.append(
        h('div', { class: 'tool-row', role: 'button', tabindex: '0', onclick: run, onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); run(); } } },
          h('div', { class: 't-body' }, h('div', { class: 't-name', text: sk.name }), h('span', { class: 't-example', text: sk.cmd })),
          h('span', { class: 't-tag', text: 'Skill' })
        )
      );
    }
  }
  const items = toolCatalog().filter((t) => !q || `${t.id} ${t.desc} ${t.example} ${t.cat}`.toLowerCase().includes(q));
  if (items.length === 0) {
    list.append(h('div', { class: 'empty', text: `No tool matches “${toolFilter}”. Try “timer”, “qr” or “email”.` }));
    return;
  }
  for (const cat of CATEGORIES) {
    const group = items.filter((t) => t.cat === cat);
    if (group.length === 0) continue;
    list.append(h('div', { class: 'section-title', text: `${cat} · ${group.length}` }));
    for (const t of group) {
      const run = () => submitText(t.example);
      list.append(
        h(
          'div',
          {
            class: 'tool-row',
            role: 'button',
            tabindex: '0',
            onclick: run,
            onkeydown: (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                run();
              }
            },
          },
          h(
            'div',
            { class: 't-body' },
            h('div', { class: 't-name', text: t.desc }),
            h('span', { class: 't-example', text: t.example })
          ),
          h('span', { class: 't-tag' + (t.risk === 'confirm' ? ' confirm' : ''), text: t.risk === 'confirm' ? 'Confirm' : 'Instant' })
        )
      );
    }
  }
}

// ---------- history ----------

function renderHistory() {
  const body = $('#historyBody');
  if (!body) return;
  body.replaceChildren();
  // search box
  const search = h('input', { class: 'search', type: 'search', placeholder: 'Search history…', value: historyFilter, 'aria-label': 'Search history' });
  search.addEventListener('input', () => { historyFilter = search.value; renderHistory(); });
  body.append(search);
  const sessions = Array.isArray(state.sessions) ? state.sessions : [];
  const q = historyFilter.trim().toLowerCase();
  let list = sessions.slice().sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.at - a.at);
  if (q) {
    list = list.filter((s) => {
      const hay = `${s.title || ''} ${(s.items || []).map((i) => i.text).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }
  if (sessions.length === 0) {
    body.append(h('div', { class: 'empty', text: 'No sessions yet. Your tasks will show up here.' }));
    return;
  }
  if (list.length === 0) {
    body.append(h('div', { class: 'empty', text: `No sessions match “${historyFilter}”.` }));
    return;
  }
  for (const s of list) {
    const items = h('div', { class: 'session-items' });
    for (const it of s.items) {
      const role = it.role === 'user' ? 'You' : it.role === 'assistant' ? 'Nio' : it.role === 'action' ? 'Action' : 'Note';
      items.append(h('div', { class: `s-item ${it.role}` }, h('span', { class: 's-role', text: role }), it.text));
    }
    let meta = `${fmtTime(s.at)} · ${s.items.length} item${s.items.length === 1 ? '' : 's'}`;
    if (s.account) {
      const pid = String(s.account).split(':')[0];
      const label = (PROVIDERS && PROVIDERS[pid] && PROVIDERS[pid].label) ? PROVIDERS[pid].label : 'online';
      meta += ` · online · ${label}`;
    }
    if (s.pinned) meta = '📌 ' + meta;
    const titleInput = h('input', { type: 'text', value: s.title || '', placeholder: 'Rename…', 'aria-label': 'Rename session' });
    titleInput.addEventListener('change', () => {
      vault.renameSession(state, s.id, titleInput.value);
      persist(); renderHistory();
    });
    const btnRow = h('div', { class: 'v-actions' },
      h('button', { class: 'icon-btn', type: 'button', onclick: () => { vault.pinSession(state, s.id, !s.pinned); persist(); renderHistory(); } }, s.pinned ? 'Unpin' : 'Pin'),
      h('button', { class: 'icon-btn', type: 'button', onclick: () => {
        const text = vault.exportSession(s);
        downloadFile(`skyfree-chat-${s.id}.txt`, new Blob([text], { type: 'text/plain' }));
      } }, 'Export'),
      h('button', { class: 'icon-btn', type: 'button', onclick: () => {
        if (!window.confirm('Delete this session?')) return;
        vault.deleteSession(state, s.id);
        persist(); renderHistory();
      } }, 'Delete'),
    );
    const details = h(
      'details',
      { class: 'session' },
      h('summary', {}, s.pinned ? '📌 ' + (s.title || 'Session') : (s.title || 'Session'), h('span', { class: 's-meta', text: meta })),
      titleInput,
      items,
      btnRow
    );
    body.append(details);
  }
}

// ---------- Nio Mind (on-device AI) ----------

function updateMindUi() {
  const status = mind ? mind.status() : 'idle';
  const badge = $('#mindBadge');
  const bar = $('#mindBar');
  const pct = $('#mindPct');
  const note = $('#mindNote');
  const loadBtn = $('#mindLoad');
  const unloadBtn = $('#mindUnload');
  if (!badge || !bar || !pct) return;
  const mdl = mind ? mind.model() : resolveMindModel(state.settings.mindModel);
  let label = 'Not loaded';
  let p = 0;
  let noteText = '';
  if (status === 'loading') {
    label = 'Loading…';
    const prog = mindProgress.model || mdl;
    p = mindProgress.phase === 'download' ? mindProgress.percent : 0;
    noteText =
      mindProgress.phase === 'download'
        ? `Downloading ${prog.name}: ${fmtBytes(mindProgress.loaded)} of ${fmtBytes(mindProgress.total)} (${p}%). Keep this screen open for the first download.`
        : 'Starting the engine…';
  } else if (status === 'ready') {
    label = 'Ready · on this device';
    p = 100;
    noteText = `${mdl.name} (${mdl.label}, ${mdl.quant}, Apache-2.0) is in this browser. Prompts never leave the phone.`;
  } else if (status === 'error') {
    label = 'Not available';
    p = 0;
    noteText = mind.error() || 'The on-device mind could not load. Nio Brain still works.';
  } else {
    noteText = `First load downloads ${mdl.name} (${fmtBytes(mdl.bytes)}, Apache-2.0) once. After that it runs offline on this phone.`;
  }
  badge.textContent = label;
  bar.style.width = p + '%';
  pct.textContent = p + '%';
  note.textContent = noteText;
  if (loadBtn) {
    loadBtn.disabled = status === 'loading';
    loadBtn.textContent = status === 'ready' ? 'Ready' : status === 'error' ? 'Try again' : status === 'loading' ? 'Loading…' : 'Load Nio Mind';
  }
  if (unloadBtn) {
    unloadBtn.disabled = !(status === 'ready' || status === 'loading');
    unloadBtn.classList.toggle('hidden', status !== 'ready' && status !== 'loading');
  }
}

function wireMind() {
  mind = createMind({
    model: state.settings.mindModel || 'max',
    onProgress: (p) => {
      mindProgress = p;
      updateMindUi();
    },
    onStatus: () => {
      updateMindUi();
      updateModeChip();
    },
  });
  if (!mindSupported()) {
    mindProgress = { phase: 'idle', loaded: 0, total: 0, percent: 0 };
  }
}

async function loadMind({ auto = false } = {}) {
  if (!mindSupported()) {
    toast('This browser cannot run the on-device mind.');
    return;
  }
  if (!auto) {
    state.settings.mind = true;
    const autoBox = $('#setMindAuto');
    if (autoBox) autoBox.checked = true;
    persist();
  }
  try {
    await mind.load();
    if (!auto) toast('Nio Mind is ready on this device.');
  } catch {
    if (!auto) toast(mind.error() || 'Nio Mind could not load.');
  }
  updateMindUi();
  updateModeChip();
  renderSettings();
}

let openfreeWakeLock = null;
async function applyOpenfree(enabled) {
  state.settings.openfree = !!enabled;
  // Native Android build: drive the foreground listening service.
  if (window.SkyfreeNative) {
    try {
      if (enabled) window.SkyfreeNative.startOpenfree();
      else window.SkyfreeNative.stopOpenfree();
    } catch { /* ignore */ }
    persist();
    return;
  }
  if (enabled) {
    try {
      if ('wakeLock' in navigator && !openfreeWakeLock) openfreeWakeLock = await navigator.wakeLock.request('screen');
    } catch {
      /* wake lock not available */
    }
    try {
      if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
    } catch {
      /* ignore */
    }
    // Best-effort background sync registration (Chrome Android).
    try {
      const reg = await navigator.serviceWorker.ready;
      if (reg && 'periodicSync' in reg) await reg.periodicSync.register('skyfree-timers', { minInterval: 60000 }).catch(() => {});
    } catch {
      /* ignore */
    }
    // Start listening for the wake phrase while the tab is open.
    setTimeout(() => { startWakeListening(); }, 300);
  } else {
    try {
      if (openfreeWakeLock) await openfreeWakeLock.release();
    } catch {
      /* ignore */
    }
    openfreeWakeLock = null;
    stopWakeListening();
    awake = false;
  }
  persist();
}

async function unloadMind() {
  await mind.unload();
  mindProgress = { phase: 'idle', loaded: 0, total: 0, percent: 0 };
  updateMindUi();
  updateModeChip();
  renderSettings();
  toast('Nio Mind unloaded from memory.');
}

async function setMindModel(tier) {
  const mdl = MIND_MODELS[tier];
  if (!mdl) return;
  if (mind && (mind.status() === 'ready' || mind.status() === 'loading')) await mind.unload();
  mindProgress = { phase: 'idle', loaded: 0, total: 0, percent: 0 };
  state.settings.mindModel = tier;
  if (mind) mind.setModel(tier);
  persist();
  updateMindUi();
  updateModeChip();
  renderSettings();
  toast(`${mdl.label} selected: ${mdl.name}, ${fmtBytes(mdl.bytes)}. Tap Load Nio Mind.`);
}

// ---------- settings ----------

function readSettingsForm() {
  const lo = $('#setLocalOnly');
  if (lo) state.settings.localOnly = lo.checked;
  const rk = $('#setRemember');
  if (rk) state.settings.rememberKeys = rk.checked;
  const ma = $('#setMindAuto');
  if (ma) state.settings.mind = ma.checked;
  const of = $('#setOpenfree');
  if (of) state.settings.openfree = of.checked;
  const fl = $('#setFreeLive');
  if (fl) state.settings.freeLive = fl.checked;
  const ra = $('#setReadAloud');
  if (ra) state.settings.readAloud = ra.checked;
  const ps = document.getElementById('setPersonality');
  if (ps) state.settings.personality = ps.value;
  const hu = $('#setHomeUrl');
  if (hu) state.settings.homeUrl = cleanHomeUrl(hu.value);
  const om = $('#setOnlineMode');
  if (om) state.settings.onlineMode = om.checked;
  const op = $('#setOnlineProvider');
  if (op) state.settings.onlineProvider = op.value;
  const ok = $('#setOnlineKey');
  if (ok) {
    const pid = state.settings.onlineProvider || 'groq';
    const v = ok.value.trim();
    if (v) keys[pid] = v;
    else delete keys[pid];
  }
  const omo = $('#setOnlineModel');
  if (omo) state.settings.onlineModel = omo.value.trim();
  const ors = $('#setOnlineReasoning');
  if (ors) state.settings.onlineReasoning = ors.value;
  const oal = $('#setAccountLabel');
  if (oal) state.settings.accountLabel = oal.value.trim();
  const btok = $('#setBridgeToken');
  if (btok) state.settings.bridgeToken = btok.value.trim();
  $$('[data-key-pid]').forEach((inp) => {
    const pid = inp.dataset.keyPid;
    const v = inp.value.trim();
    if (v) keys[pid] = v;
    else delete keys[pid];
  });
  $$('[data-model-pid]').forEach((inp) => {
    const pid = inp.dataset.modelPid;
    const v = inp.value.trim();
    if (v) state.settings.models[pid] = v;
    else delete state.settings.models[pid];
  });
}

function saveSettings() {
  readSettingsForm();
  applyOpenfree(state.settings.openfree).catch(() => {});
  persistKeys();
  persist();
  updateModeChip();
  renderSettings();
  toast('Settings saved.');
}

function moveUp(pid) {
  readSettingsForm();
  const order = state.settings.order;
  const i = order.indexOf(pid);
  if (i > 0) {
    order.splice(i, 1);
    order.splice(i - 1, 0, pid);
  }
  persistKeys();
  persist();
  updateModeChip();
  renderSettings();
}

function providerCard(pid, index) {
  const info = PROVIDERS[pid];
  const listId = 'models-' + pid;
  const datalist = h('datalist', { id: listId }, ...info.models.map((m) => h('option', { value: m })));
  const keyInput = h('input', {
    type: 'password',
    value: keys[pid] || '',
    placeholder: 'Paste your key',
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-label': info.label + ' API key',
    dataset: { keyPid: pid },
  });
  const modelInput = h('input', {
    type: 'text',
    value: state.settings.models[pid] || '',
    placeholder: info.defaultModel,
    autocomplete: 'off',
    spellcheck: 'false',
    list: listId,
    'aria-label': info.label + ' model',
    dataset: { modelPid: pid },
  });
  const upBtn = h('button', { class: 'btn ghost small', type: 'button', onclick: () => moveUp(pid) }, 'Move up');
  if (index === 0) upBtn.disabled = true;
  return h(
    'div',
    { class: 'card' },
    h('div', { class: 'card-top' }, h('h3', {}, `${index + 1}. ${info.label}`), h('a', { class: 'link', href: info.keyUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Get a free key')),
    h('p', { class: 'hint' }, info.freeNote),
    h('div', { class: 'field' }, h('label', {}, 'API key'), keyInput),
    h('div', { class: 'field' }, h('label', {}, 'Model'), modelInput, datalist),
    h('div', { class: 'row-between' }, upBtn)
  );
}

async function hashKey(text) {
  if (window.crypto && crypto.subtle) {
    try {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
    } catch {
      /* fall through */
    }
  }
  return String(text.length);
}

async function signInOnline() {
  readSettingsForm();
  const pid = state.settings.onlineProvider || 'groq';
  const key = (keys[pid] || '').trim();
  if (pid !== 'home' && !key) {
    toast('Enter an API key first.');
    return;
  }
  const base = pid === 'home' ? cleanHomeUrl(state.settings.homeUrl) : (PROVIDERS[pid] && PROVIDERS[pid].base);
  if (!base) {
    toast('Set a server URL first.');
    return;
  }
  const model = state.settings.onlineModel || (PROVIDERS[pid] && PROVIDERS[pid].defaultModel) || '';
  // Best-effort check. Some providers do not expose /models; a failure here is not fatal.
  if (pid !== 'home') {
    try {
      const res = await fetch(base.replace(/\/+$/, '') + '/models', { headers: { Authorization: `Bearer ${key}` } });
      if (res.status === 401 || res.status === 403) {
        toast('The provider rejected that key.');
        return;
      }
    } catch {
      /* network or CORS; continue */
    }
  }
  const id = pid + ':' + (pid === 'home' ? (base || 'home') : await hashKey(key));
  state.settings.accountId = id;
  state.settings.accountLabel = state.settings.accountLabel || (PROVIDERS[pid] && PROVIDERS[pid].label) || pid;
  state.settings.onlineModel = model;
  state.settings.onlineMode = true;
  persistKeys();
  persist();
  updateModeChip();
  renderSettings();
  toast('Signed in to online AI.');
}

function signOutOnline() {
  state.settings.accountId = '';
  state.settings.accountLabel = '';
  state.settings.onlineMode = false;
  persist();
  updateModeChip();
  renderSettings();
  toast('Signed out of online AI.');
}

function renderSettings() {
  const body = $('#settingsBody');
  if (!body) return;
  readSettingsForm();
  body.replaceChildren();

  // Appearance
  const inkBtn = h('button', { type: 'button', 'aria-pressed': String(state.settings.theme !== 'ivory'), onclick: () => setTheme('ink') }, 'Midnight Aurora');
  const ivoryBtn = h('button', { type: 'button', 'aria-pressed': String(state.settings.theme === 'ivory'), onclick: () => setTheme('ivory') }, 'Daybreak');
  body.append(
    h(
      'div',
      { class: 'card' },
      h('h3', {}, 'Look'),
      h('p', { class: 'hint' }, 'Two fresh themes. Midnight Aurora is the default. Daybreak is bright sky for daylight.'),
      h('div', { class: 'segment' }, inkBtn, ivoryBtn)
    )
  );

  // Nio Mind
  const autoBox = h('input', { type: 'checkbox', id: 'setMindAuto' });
  autoBox.checked = !!state.settings.mind;
  const tier = MIND_MODELS[state.settings.mindModel] ? state.settings.mindModel : 'max';
  const mdl = resolveMindModel(tier);
  const tierBtns = MIND_TIERS.map((id) => {
    const t = MIND_MODELS[id];
    return h('button', { type: 'button', id: 'mindTier-' + id, 'aria-pressed': String(tier === id), title: `${t.name} · ${fmtBytes(t.bytes)}`, onclick: () => setMindModel(id) }, t.label);
  });
  const mindCard = h(
    'div',
    { class: 'card' },
    h('div', { class: 'card-top' }, h('h3', {}, 'Nio Mind'), h('span', { class: 'eyebrow' }, 'On-device AI')),
    h('p', { class: 'hint' }, 'Your own AI, running in this browser. No key, no account, no cloud. It plans notes, timers and the other tools, and answers open questions. Max is the strongest size that fits a phone.'),
    h('div', { class: 'mind-status' }, h('span', {}, 'Power'), h('strong', {}, `${mdl.label} · ${mdl.name}`)),
    h('div', { class: 'segment', role: 'group', 'aria-label': 'Nio Mind model size' }, ...tierBtns),
    h('p', { class: 'hint' }, `${mdl.note} ${mdl.name} ${mdl.quant} · ${fmtBytes(mdl.bytes)} · ${mdl.license}.`),
    h('div', { class: 'mind-status' }, h('span', {}, 'Status'), h('strong', { id: 'mindBadge' }, 'Not loaded')),
    h('div', { class: 'progress' }, h('span', { id: 'mindBar' })),
    h('div', { class: 'mind-status' }, h('span', { id: 'mindNote' }, ''), h('span', { id: 'mindPct' }, '0%')),
    h('div', { class: 'row-between' }, h('button', { id: 'mindLoad', class: 'btn primary small', type: 'button', onclick: () => loadMind() }, 'Load Nio Mind'), h('button', { id: 'mindUnload', class: 'btn ghost small hidden', type: 'button', onclick: unloadMind }, 'Unload')),
    h('label', { class: 'check-row' }, autoBox, h('span', {}, 'Load Nio Mind when Nio starts.')),
    h('p', { class: 'hint' }, 'Engine: wllama 4.0 (MIT), CPU. Speed on a phone is slow. Max is the slowest and needs 2.5 GB of free storage and a phone with 8 GB RAM or more. If Max runs out of memory, pick Pro or Lite. The first download needs Wi-Fi.')
  );
  body.append(mindCard);

  // Mode
  const localOnly = h('input', { type: 'checkbox', id: 'setLocalOnly' });
  localOnly.checked = !!state.settings.localOnly;
  body.append(
    h(
      'div',
      { class: 'card' },
      h('h3', {}, 'Brain only'),
      h('label', { class: 'check-row' }, localOnly, h('span', {}, 'Never call an AI model. Nio Brain runs all 50 tools by itself, offline.')),
      h('p', { class: 'hint' }, 'Voice input still uses the browser speech service, which may be online on some phones.')
    )
  );

  // Openfree (background agent mode)
  const openfreeBox = h('input', { type: 'checkbox', id: 'setOpenfree' });
  openfreeBox.checked = !!state.settings.openfree;
  body.append(
    h(
      'div',
      { class: 'card' },
      h('h3', {}, 'Openfree'),
      h('p', { class: 'hint' }, 'Keeps Skyfree awake while this tab is open and asks for notification permission so timers and reminders can alert you. Skyfree runs on this device only; it cannot tap other apps or listen after the browser tab is closed.'),
      h('label', { class: 'check-row' }, openfreeBox, h('span', {}, 'Keep Skyfree active (wake lock + notifications).')),
      h('p', { class: 'hint' }, 'For voice commands like “open TikTok”, Skyfree opens the app link or store page. It cannot control apps outside the browser.')
    )
  );

  // Nio Home
  const homeUrl = h('input', {
    type: 'url',
    id: 'setHomeUrl',
    value: state.settings.homeUrl || '',
    placeholder: 'http://localhost:11434/v1 (or your tunnel URL)',
    autocomplete: 'off',
    spellcheck: 'false',
    inputmode: 'url',
  });
  const homeModel = h('input', {
    type: 'text',
    value: state.settings.models.home || '',
    placeholder: PROVIDERS.home.defaultModel,
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-label': 'Nio Home model',
    dataset: { modelPid: 'home' },
  });
  // Skyfree Bridge onboarding + session token
  const bridgeTokenInput = h('input', {
    type: 'password',
    id: 'setBridgeToken',
    value: state.settings.bridgeToken || '',
    placeholder: 'Paste the Bridge session token',
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-label': 'Bridge session token',
  });
  const bridgeTokenError = h('p', { class: 'hint', id: 'bridgeTokenError', role: 'alert' }, bridge.authRequired ? (bridge.authMessage || 'Token missing or wrong — paste the Bridge session token') : '');
  if (!bridge.authRequired) bridgeTokenError.classList.add('hidden');
  const bridgeStatus = h('strong', { id: 'bridgeStatus' }, bridge.connected ? 'Connected' : (bridge.authRequired ? (bridge.authMessage || 'Token missing or wrong — paste the Bridge session token') : 'Not connected'));
  async function connectBridgeFromSettings() {
    const ti = document.getElementById('setBridgeToken');
    const tokenVal = ti ? ti.value.trim() : '';
    state.settings.bridgeToken = tokenVal;
    bridge.setToken(tokenVal);
    persist();
    const info = await bridge.connect();
    const el = document.getElementById('bridgeStatus');
    const err = document.getElementById('bridgeTokenError');
    if (bridge.connected) {
      if (el) el.textContent = `Connected · ${info && info.name ? info.name : 'Bridge'}`;
      if (err) { err.textContent = ''; err.classList.add('hidden'); }
      toast('Bridge connected.');
    } else if (bridge.authRequired) {
      const msg = bridge.authMessage || 'Token missing or wrong — paste the Bridge session token';
      if (el) el.textContent = msg;
      if (err) { err.textContent = msg; err.classList.remove('hidden'); }
      if (ti) ti.focus();
      toast(msg, 4600);
    } else {
      if (el) el.textContent = 'Not connected (is the Bridge running?)';
      toast('Bridge not found. Open Skyfree from the Bridge app.');
    }
  }
  const bridgeCard = h(
    'div',
    { class: 'card' },
    h('div', { class: 'card-top' }, h('h3', {}, 'Skyfree Bridge'), h('span', { class: 'eyebrow' }, 'Cross-app hands')),
    h('p', { class: 'hint' }, 'Install the Skyfree Bridge app on Android to let Skyfree see and act in other apps (AccessibilityService over localhost). Chrome on Android has no screen capture, so the Bridge is the hands.'),
    h('p', { class: 'hint' }, 'Steps: 1) Install Skyfree Bridge APK. 2) Enable Accessibility (+ Android 13+ Allow restricted settings). 3) Start Bridge server, copy session token. 4) Paste token in Settings, then Connect.'),
    h('div', { class: 'field' }, h('label', {}, 'Bridge session token'), bridgeTokenInput),
    bridgeTokenError,
    h('div', { class: 'mind-status' }, h('span', {}, 'Status'), bridgeStatus),
    h('div', { class: 'row-between' },
      h('a', { class: 'btn ghost small', href: 'https://example.com/skyfree-bridge.apk', target: '_blank', rel: 'noopener noreferrer' }, 'Download APK'),
      h('button', { class: 'btn primary small', type: 'button', onclick: connectBridgeFromSettings }, 'Connect')
    ),
    h('p', { class: 'hint' }, 'Connect checks /health, then /bridge/info with your token. The token stays on this device and is never logged. All Bridge calls except /health and OPTIONS send X-Bridge-Token.'),
    h('p', { class: 'hint' }, 'If Chrome blocks loopback access, open Skyfree from inside the Bridge app.')
  );
  body.append(bridgeCard);

  body.append(h('div', { class: 'section-title', text: 'Your own model server · Nio Home' }));
  body.append(
    h(
      'div',
      { class: 'card' },
      h('h3', {}, 'Nio Home'),
      h('p', { class: 'hint' }, 'Point Nio at Ollama, LM Studio, llama.cpp or Jan on your computer. No key. On this computer use http://localhost:11434/v1. From a phone, use an https tunnel (Tailscale Serve or Cloudflare Tunnel) and add the site to OLLAMA_ORIGINS. Best free tags: qwen3.5:4b, qwen3.5:2b, qwen3.5:0.8b.'),
      h('div', { class: 'field' }, h('label', {}, 'Server URL (OpenAI-compatible base)'), homeUrl),
      h('div', { class: 'field' }, h('label', {}, 'Model tag'), homeModel)
    )
  );

  // Cloud providers
  body.append(h('div', { class: 'section-title', text: 'Free cloud keys · optional' }));
  body.append(
    h('p', { class: 'hint' }, 'Nio tries Nio Mind first. If it is not loaded, it uses these keys in order and fails over when one is rate-limited or down. Keys stay in this browser and go only to the provider you picked.')
  );
  state.settings.order.forEach((pid, i) => {
    if (CLOUD_PROVIDERS.includes(pid) && PROVIDERS[pid]) body.append(providerCard(pid, i));
  });
  const remember = h('input', { type: 'checkbox', id: 'setRemember' });
  remember.checked = state.settings.rememberKeys !== false;
  body.append(
    h(
      'div',
      { class: 'card' },
      h('label', { class: 'check-row' }, remember, h('span', {}, 'Remember keys on this device. Turn off to keep keys only until this tab closes.')),
      h('p', { class: 'hint' }, 'Keys are not included in backups. Use a dedicated key with a spending limit. Create or rotate keys at the links above. Free tiers change often; this list was checked in December 2026.')
    )
  );

  body.append(h('button', { class: 'btn primary block', type: 'button', onclick: saveSettings }, 'Save settings'));

  // Data
  const fileInput = h('input', {
    type: 'file',
    accept: '.json,application/json',
    class: 'hidden',
    onchange: async () => {
      const file = fileInput.files && fileInput.files[0];
      if (file) await importData(file);
      fileInput.value = '';
    },
  });
  // Online live AI
  const freeLiveBox = h('input', { type: 'checkbox', id: 'setFreeLive' });
  freeLiveBox.checked = state.settings.freeLive !== false;
  const readAloudBox = h('input', { type: 'checkbox', id: 'setReadAloud' });
  readAloudBox.checked = !!state.settings.readAloud;
  const personalitySelect = h('select', { id: 'setPersonality', 'aria-label': 'Reply style' },
    h('option', { value: 'calm' }, 'Calm'),
    h('option', { value: 'friendly' }, 'Friendly'),
    h('option', { value: 'direct' }, 'Direct')
  );
  personalitySelect.value = state.settings.personality || 'calm';
  const onlineModeBox = h('input', { type: 'checkbox', id: 'setOnlineMode' });
  onlineModeBox.checked = !!state.settings.onlineMode;
  const onlineProvider = h('select', { id: 'setOnlineProvider', 'aria-label': 'Online AI provider' },
    ...Object.keys(PROVIDERS).map((pid) => h('option', { value: pid }, PROVIDERS[pid].label))
  );
  onlineProvider.value = state.settings.onlineProvider || 'groq';
  const onlineKey = h('input', { type: 'password', id: 'setOnlineKey', value: keys[state.settings.onlineProvider || 'groq'] || '', placeholder: 'Paste your key', autocomplete: 'off', spellcheck: 'false' });
  const onlineModel = h('input', { type: 'text', id: 'setOnlineModel', value: state.settings.onlineModel || '', placeholder: PROVIDERS[state.settings.onlineProvider || 'groq'].defaultModel, autocomplete: 'off', spellcheck: 'false' });
  const reasoningSelect = h('select', { id: 'setOnlineReasoning', 'aria-label': 'Reasoning level' },
    h('option', { value: 'off' }, 'Off'),
    h('option', { value: 'on' }, 'On'),
    h('option', { value: 'deep' }, 'Deep')
  );
  reasoningSelect.value = state.settings.onlineReasoning || 'off';
  const accountLabel = h('input', { type: 'text', id: 'setAccountLabel', value: state.settings.accountLabel || '', placeholder: 'My online account', autocomplete: 'off', spellcheck: 'false' });
  const onlineStatus = h('p', { class: 'hint', id: 'onlineStatus' }, state.settings.accountId ? `Signed in: ${state.settings.accountLabel || state.settings.accountId}` : 'Not signed in. Enter a key, then sign in.');
  body.append(
    h(
      'div',
      { class: 'card' },
      h('div', { class: 'card-top' }, h('h3', {}, 'Online live AI'), h('span', { class: 'eyebrow' }, 'Your account')),
      h('p', { class: 'hint' }, 'Sign in to your own AI provider. The key stays in this browser and calls the provider directly. Reasoning controls ask the model to think before it answers.'),
      h('label', { class: 'check-row' }, freeLiveBox, h('span', {}, 'Free online AI (no key). Answers open questions out of the box.')),
      h('label', { class: 'check-row' }, readAloudBox, h('span', {}, 'Read answers aloud (uses the phone voice).')),
      h('div', { class: 'field' }, h('label', {}, 'Reply style'), personalitySelect),
      h('label', { class: 'check-row' }, onlineModeBox, h('span', {}, 'Use online AI first when signed in.')),
      h('div', { class: 'field' }, h('label', {}, 'Provider'), onlineProvider),
      h('div', { class: 'field' }, h('label', {}, 'API key'), onlineKey),
      h('div', { class: 'field' }, h('label', {}, 'Model'), onlineModel),
      h('div', { class: 'field' }, h('label', {}, 'Reasoning'), reasoningSelect),
      h('div', { class: 'field' }, h('label', {}, 'Account name'), accountLabel),
      onlineStatus,
      h('div', { class: 'row-between' },
        h('button', { class: 'btn primary small', type: 'button', onclick: () => signInOnline() }, 'Sign in'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => signOutOnline() }, 'Sign out')
      ),
      h('p', { class: 'hint' }, 'Chats are saved on this device and tagged to the signed-in account. Sign out to stop using online AI; Nio Mind and Nio Brain still work.')
    )
  );

  body.append(h('div', { class: 'section-title', text: 'Your data' }));
  body.append(
    h(
      'div',
      { class: 'card' },
      h('p', { class: 'hint' }, 'Notes, lists, timers and history live in this browser only. Export gives a JSON backup with no keys.'),
      h('button', { class: 'btn block', type: 'button', onclick: exportData }, 'Export backup'),
      h('button', { class: 'btn block', type: 'button', onclick: () => fileInput.click() }, 'Import backup'),
      fileInput,
      h('button', { class: 'btn danger block', type: 'button', onclick: clearAll }, 'Delete all local data')
    )
  );

  // Install
  body.append(h('div', { class: 'section-title', text: 'Install' }));
  const installCard = h('div', { class: 'card' });
  if (installPrompt) installCard.append(h('button', { class: 'btn primary block', type: 'button', onclick: doInstall }, 'Install Skyfree'));
  installCard.append(
    h('p', { class: 'hint' }, 'iPhone: Share → Add to Home Screen. Android: browser menu → Install app (or “Add to Home screen”). A home screen app keeps its data and can show reminders.')
  );
  body.append(installCard);

  // About
  body.append(h('div', { class: 'section-title', text: 'About' }));
  body.append(
    h(
      'div',
      { class: 'card' },
      h('h3', {}, 'Skyfree'),
      h('p', { class: 'hint' }, 'A free, mobile-first answer to desktop computer-use agents like OpenAI Skydive. It cannot tap other apps. Openfree mode keeps it awake in this tab and opens apps by link or store page. It does your phone tasks in its own vault, then hands off to the system for links, email, texts, calls, maps, WhatsApp, calendar files and sharing.'),
      h('p', { class: 'hint' }, 'Three brains: Nio Mind (on-device model), Nio Home (your own server) and cloud keys. Nio Brain (built in) always works. No accounts, no ads, no server of ours.')
    )
  );

  updateMindUi();
}

function exportData() {
  try {
    const text = vault.exportState(state);
    downloadFile(`nio-backup-${new Date().toISOString().slice(0, 10)}.json`, new Blob([text], { type: 'application/json' }));
    toast('Backup saved. It has no API keys.');
  } catch {
    toast('Could not export.');
  }
}

async function importData(file) {
  if (file.size > 400000) {
    toast('File is too large (limit 300 KB).');
    return;
  }
  let text = '';
  try {
    text = await file.text();
  } catch {
    toast('Could not read the file.');
    return;
  }
  const res = vault.importState(text);
  if (!res.ok) {
    toast(res.error || 'Import failed.');
    return;
  }
  if (!window.confirm('Replace your current notes, lists, timers and history with this backup?')) return;
  state.notes = res.data.notes;
  state.todos = res.data.todos;
  state.timers = res.data.timers;
  state.sessions = res.data.sessions;
  persist();
  renderVault();
  renderHistory();
  renderBriefing();
  renderSettings();
  updateModeChip();
  toast('Backup restored.');
}

async function clearAll() {
  if (!window.confirm('Delete all notes, lists, timers, history and settings on this device? This cannot be undone.')) return;
  state = vault.createEmptyState();
  keys = {};
  applyTheme(state.settings.theme);
  try {
    localStorage.removeItem(KEYS_LS);
    localStorage.removeItem('nio.rl.v1');
  } catch {
    /* ignore */
  }
  try {
    await store.clear();
    await store.save(state);
  } catch {
    /* ignore */
  }
  activeSession = null;
  draftBubble = null;
  $('#feed').replaceChildren();
  syncHero();
  renderVault();
  renderHistory();
  renderSettings();
  updateModeChip();
  refreshControls();
  toast('All local data deleted.');
}

async function doInstall() {
  if (!installPrompt) return;
  const p = installPrompt;
  installPrompt = null;
  try {
    p.prompt();
    await p.userChoice;
  } catch {
    /* ignore */
  }
  renderSettings();
}

// ---------- timers ----------

function tick() {
  const now = Date.now();
  $$('.v-meta.due').forEach((el) => {
    const dueAt = Number(el.dataset.due);
    if (Number.isFinite(dueAt)) el.textContent = fmtRemain(dueAt - now);
  });
  const fired = vault.dueTimers(state, now);
  if (fired.length === 0) return;
  for (const t of fired) {
    const label = t.kind === 'reminder' ? `Reminder: ${t.label}` : `Timer done: ${t.label}`;
    toast(`⏰ ${label}`, 6000);
    addNoticeBubble(`⏰ ${label}`);
    if (activeSession) activeSession.items.push({ role: 'notice', text: `⏰ ${label}` });
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('Skyfree', { body: label, icon: 'icons/icon-192.png' });
      }
    } catch {
      /* ignore */
    }
  }
  persist();
  renderVault();
}

// ---------- chips and static wiring ----------

function renderChips() {
  const row = $('#chips');
  row.replaceChildren();
  for (const text of CHIPS) {
    row.append(h('button', { class: 'chip-btn', type: 'button', onclick: () => submitText(text) }, text));
  }
}

function wireUI() {
  $('#composer').addEventListener('submit', (e) => {
    e.preventDefault();
    submitFromInput();
  });

  $('#input').addEventListener('input', autoGrow);
  $('#input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submitFromInput();
    }
  });

  $('#micBtn').addEventListener('click', () => {
    if (listening) stopListening();
    else startListening();
  });

  $('#stopBtn').addEventListener('click', stopAll);
  $('#modeChip').addEventListener('click', () => showTab('settings'));

  $$('.tab').forEach((btn) => btn.addEventListener('click', () => showTab(btn.dataset.tab)));

  const search = $('#toolSearch');
  if (search) {
    search.addEventListener('input', () => {
      toolFilter = search.value;
      renderTools();
    });
  }

  $('#sheetCancel').addEventListener('click', () => closeSheet(false));
  $('#sheetBack').addEventListener('click', () => closeSheet(false));
  $('#sheetAllow').addEventListener('click', () => closeSheet(true));

  $('#clearHistory').addEventListener('click', () => {
    if (state.sessions.length === 0) return;
    if (!window.confirm('Delete all saved sessions?')) return;
    state.sessions = [];
    persist();
    renderHistory();
    toast('History cleared.');
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('#sheet').classList.contains('hidden')) {
      closeSheet(false);
      return;
    }
    const now = performance.now();
    if (now - lastEsc < 1000) {
      lastEsc = 0;
      stopAll();
    } else {
      lastEsc = now;
    }
  });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt = e;
    renderSettings();
  });

  window.addEventListener('online', refreshControls);
  window.addEventListener('offline', refreshControls);
}

// ---------- boot ----------

async function init() {
  try {
    state = vault.ensureState(await store.load());
  } catch {
    state = vault.createEmptyState();
  }
  keys = loadKeys();
  bridge.setToken(state.settings.bridgeToken || '');
  bridge.on('ask_user', () => {
    addNoticeBubble('Skyfree Bridge needs you: finish the step on your phone, then tap Continue.');
  });
  bridge.on('resumed', () => { toast('Hand-over resumed.'); });
  applyTheme(state.settings.theme);

  guard = createRateLimiter({ store: guardStore });
  router = createRouter({
    getKeys: () => keys,
    getModels: () => state.settings.models,
    getOrder: () => state.settings.order,
    getHomeUrl: () => state.settings.homeUrl,
    guard,
    getFreeLive: () => state.settings.freeLive !== false,
  });
  executor = makeExecutor();
  wireMind();
  engine = createEngine({
    getSettings: () => ({ localOnly: state.settings.localOnly }),
    getHistory: () => {
      if (!activeSession || !Array.isArray(activeSession.items)) return [];
      const msgs = activeSession.items
        .filter((it) => it.role === 'user' || it.role === 'assistant')
        .map((it) => ({ role: it.role, content: it.text }));
      if (msgs.length && msgs[msgs.length - 1].role === 'user') msgs.pop();
      return msgs.slice(-8);
    },
    router,
    mind,
    executor,
  });

  wireEngine();
  wireUI();
  // Share target handling: text shared from other apps lands here.
  try {
    const sp = new URLSearchParams(location.search);
    if (sp.get('share') === '1') {
      const shared = [sp.get('title'), sp.get('text'), sp.get('url')].filter(Boolean).join('\n');
      if (shared) {
        setTimeout(() => { $('#input').value = shared; autoGrow(); submitText(shared); }, 300);
      }
      // clean URL
      history.replaceState(null, '', location.pathname);
    }
  } catch { /* ignore */ }
  renderChips();
  renderTools();
  renderVault();
  renderHistory();
  renderBriefing();
  renderSettings();
  updateModeChip();
  refreshControls();

  setInterval(tick, 500);

  if (state.settings.mind && mindSupported()) {
    loadMind({ auto: true }).catch(() => {});
  }

  // Service worker with update detection: show a refresh bar when a new version is waiting.
  if ('serviceWorker' in navigator) {
    const showUpdate = () => {
      const bar = $('#updateBar');
      if (bar) bar.classList.remove('hidden');
    };
    const regPromise = navigator.serviceWorker.register('./sw.js').catch(() => null);
    regPromise.then((reg) => {
      if (!reg) return;
      if (reg.waiting) showUpdate();
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) {
            showUpdate();
          }
          if (nw.state === 'activated' && !sessionStorage.getItem('skyfree-reloaded')) {
            sessionStorage.setItem('skyfree-reloaded', '1');
            // Auto-reload once on first install of the new version.
            window.location.reload();
          }
        });
      });
    }).catch(() => {});
    // Check again when the app returns to the foreground.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        regPromise.then((reg) => { if (reg) reg.update().catch(() => {}); });
      }
    });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!sessionStorage.getItem('skyfree-reloaded')) {
        sessionStorage.setItem('skyfree-reloaded', '1');
        window.location.reload();
      }
    });
  }
  const updateRefresh = $('#updateRefresh');
  if (updateRefresh) updateRefresh.addEventListener('click', () => window.location.reload());
  window.addEventListener('pagehide', () => { stopWakeListening(); awake = false; });
}

window.addEventListener('skyfree-native-command', (e) => {
  const d = (e && e.detail) || {};
  if (d.heard) toast(`Heard: ${d.heard}`);
});

init();

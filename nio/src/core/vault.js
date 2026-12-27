// Local-first data: notes, todos, timers/reminders, sessions, settings.
// Pure functions on a plain state object. No keys are ever stored here.

export const LIMITS = {
  notes: 300,
  todos: 300,
  timers: 40,
  sessions: 60,
  sessionItems: 150,
  noteChars: 5000,
  todoChars: 300,
  titleChars: 80,
  sessionChars: 4000,
  exportChars: 300000,
};

const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function clean(value, max, multiline = true) {
  if (typeof value !== 'string') return '';
  let s = value.replace(CONTROL_RE, '');
  if (!multiline) s = s.replace(/\s+/g, ' ');
  s = s.trim();
  return s.length > max ? s.slice(0, max) : s;
}

function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

function trimTop(list, max) {
  if (list.length > max) list.length = max;
}

export function defaultSettings() {
  return {
    localOnly: false,
    order: ['groq', 'gemini', 'openrouter', 'home'],
    models: {},
    rememberKeys: true,
    theme: 'ink',
    mind: false,
    mindModel: 'max',
    homeUrl: '',
    openfree: false,
    freeLive: true,
    readAloud: false,
    personality: 'calm',
    onlineMode: false,
    onlineProvider: 'groq',
    onlineModel: '',
    onlineReasoning: 'off',
    accountId: '',
    accountLabel: '',
    bridgeToken: '',
  };
}

export function createEmptyState() {
  return {
    notes: [],
    todos: [],
    timers: [],
    sessions: [],
    settings: defaultSettings(),
  };
}

function sanitizeSettings(input) {
  const base = defaultSettings();
  if (!input || typeof input !== 'object') return base;
  base.localOnly = !!input.localOnly;
  base.rememberKeys = input.rememberKeys !== false;
  base.theme = input.theme === 'ivory' ? 'ivory' : 'ink';
  base.mind = !!input.mind;
  base.mindModel = ['lite', 'pro', 'max'].includes(input.mindModel) ? input.mindModel : 'max';
  base.openfree = !!input.openfree;
  base.freeLive = input.freeLive !== false;
  base.readAloud = !!input.readAloud;
  base.personality = ['calm', 'friendly', 'direct'].includes(input.personality) ? input.personality : 'calm';
  base.onlineMode = !!input.onlineMode;
  const onlineProviderAllowed = ['groq', 'gemini', 'openrouter', 'home'];
  base.onlineProvider = onlineProviderAllowed.includes(input.onlineProvider) ? input.onlineProvider : 'groq';
  base.onlineModel = clean(input.onlineModel, 120, false);
  base.onlineReasoning = ['off', 'on', 'deep'].includes(input.onlineReasoning) ? input.onlineReasoning : 'off';
  base.accountId = clean(input.accountId, 80, false);
  base.accountLabel = clean(input.accountLabel, 80, false);
  base.homeUrl = clean(input.homeUrl, 300, false);
  base.bridgeToken = clean(input.bridgeToken, 300, false);
  const allowed = ['groq', 'gemini', 'openrouter', 'home'];
  const order = Array.isArray(input.order)
    ? input.order.filter((p, i, arr) => allowed.includes(p) && arr.indexOf(p) === i)
    : [];
  for (const p of allowed) if (!order.includes(p)) order.push(p);
  base.order = order;
  const models = {};
  if (input.models && typeof input.models === 'object') {
    for (const p of allowed) {
      const m = clean(input.models[p], 120, false);
      if (m) models[p] = m;
    }
  }
  base.models = models;
  return base;
}

export function ensureState(input) {
  const base = createEmptyState();
  if (!input || typeof input !== 'object') return base;

  base.settings = sanitizeSettings(input.settings);

  if (Array.isArray(input.notes)) {
    base.notes = input.notes.slice(0, LIMITS.notes).map((n) => ({
      id: clean(n && n.id, 40, false) || uid(),
      title: clean(n && n.title, LIMITS.titleChars, false),
      text: clean(n && n.text, LIMITS.noteChars),
      at: Number(n && n.at) || Date.now(),
    }));
  }
  if (Array.isArray(input.todos)) {
    base.todos = input.todos.slice(0, LIMITS.todos).map((t) => ({
      id: clean(t && t.id, 40, false) || uid(),
      text: clean(t && t.text, LIMITS.todoChars, false),
      done: !!(t && t.done),
      at: Number(t && t.at) || Date.now(),
    }));
  }
  if (Array.isArray(input.timers)) {
    base.timers = input.timers.slice(0, LIMITS.timers).map((t) => ({
      id: clean(t && t.id, 40, false) || uid(),
      kind: t && t.kind === 'reminder' ? 'reminder' : 'timer',
      label: clean(t && t.label, 300, false) || 'Timer',
      dueAt: Number(t && t.dueAt) || Date.now(),
      fired: !!(t && t.fired),
    }));
  }
  if (Array.isArray(input.sessions)) {
    base.sessions = input.sessions.slice(0, LIMITS.sessions).map((s) => ({
      id: clean(s && s.id, 40, false) || uid(),
      at: Number(s && s.at) || Date.now(),
      title: clean(s && s.title, 120, false),
      items: (Array.isArray(s && s.items) ? s.items : []).slice(0, LIMITS.sessionItems).map((it) => ({
        role: ['user', 'assistant', 'action', 'notice'].includes(it && it.role) ? it.role : 'notice',
        text: clean(it && it.text, LIMITS.sessionChars),
        ok: it && typeof it.ok === 'boolean' ? it.ok : undefined,
        tool: clean(it && it.tool, 40, false) || undefined,
      })),
      account: clean(s && s.account, 80, false) || undefined,
      pinned: !!(s && s.pinned),
    }));
  }
  return base;
}

export function addNote(state, { title = '', text } = {}, now = Date.now()) {
  const body = clean(text, LIMITS.noteChars);
  if (!body) return null;
  const note = { id: uid(), title: clean(title, LIMITS.titleChars, false), text: body, at: now };
  state.notes.unshift(note);
  trimTop(state.notes, LIMITS.notes);
  return note;
}

export function addTodo(state, { text } = {}, now = Date.now()) {
  const body = clean(text, LIMITS.todoChars, false);
  if (!body) return null;
  const todo = { id: uid(), text: body, done: false, at: now };
  state.todos.unshift(todo);
  trimTop(state.todos, LIMITS.todos);
  return todo;
}

export function toggleTodo(state, id) {
  const t = state.todos.find((x) => x.id === id);
  if (!t) return false;
  t.done = !t.done;
  return true;
}

export function addTimer(state, { kind = 'timer', label = 'Timer', dueAt } = {}, now = Date.now()) {
  const limit = now + 7 * 24 * 3600 * 1000;
  const due = Math.min(Math.max(Number(dueAt) || now, now + 1000), limit);
  const timer = {
    id: uid(),
    kind: kind === 'reminder' ? 'reminder' : 'timer',
    label: clean(label, 300, false) || 'Timer',
    dueAt: due,
    fired: false,
  };
  state.timers.unshift(timer);
  trimTop(state.timers, LIMITS.timers);
  return timer;
}

export function dueTimers(state, now = Date.now()) {
  const fired = [];
  for (const t of state.timers) {
    if (!t.fired && t.dueAt <= now) {
      t.fired = true;
      fired.push(t);
    }
  }
  // Keep fired timers for a day, then drop them.
  state.timers = state.timers.filter((t) => !t.fired || t.dueAt > now - 24 * 3600 * 1000);
  return fired;
}

export function removeById(state, listName, id) {
  if (!Array.isArray(state[listName])) return false;
  const before = state[listName].length;
  state[listName] = state[listName].filter((x) => x.id !== id);
  return state[listName].length !== before;
}

export function addSession(state, session) {
  if (!session || !Array.isArray(session.items) || session.items.length === 0) return null;
  const cleanSession = {
    id: clean(session.id, 40, false) || uid(),
    at: Number(session.at) || Date.now(),
    title: clean(session.title, 120, false),
    account: clean(session.account, 80, false) || undefined,
    pinned: !!session.pinned,
    items: session.items.slice(0, LIMITS.sessionItems).map((it) => ({
      role: ['user', 'assistant', 'action', 'notice'].includes(it.role) ? it.role : 'notice',
      text: clean(it.text, LIMITS.sessionChars),
      ok: typeof it.ok === 'boolean' ? it.ok : undefined,
      tool: clean(it.tool, 40, false) || undefined,
    })),
  };
  state.sessions.unshift(cleanSession);
  trimTop(state.sessions, LIMITS.sessions);
  return cleanSession;
}

export function sessionsForAccount(state, accountId = '') {
  const id = clean(accountId, 80, false);
  if (!id) return Array.isArray(state && state.sessions) ? state.sessions : [];
  return (Array.isArray(state && state.sessions) ? state.sessions : []).filter((s) => (s.account || '') === id);
}

// Backup format: data only. No settings, no API keys.
export function pinSession(state, id, pinned = true) {
  const s = (state.sessions || []).find((x) => x.id === id);
  if (!s) return false;
  s.pinned = !!pinned;
  return true;
}
export function renameSession(state, id, title) {
  const s = (state.sessions || []).find((x) => x.id === id);
  if (!s) return false;
  s.title = clean(title, 120, false);
  return true;
}
export function deleteSession(state, id) {
  const before = (state.sessions || []).length;
  state.sessions = (state.sessions || []).filter((x) => x.id !== id);
  return state.sessions.length !== before;
}
export function exportSession(session) {
  if (!session) return '';
  const lines = [];
  lines.push(`Skyfree session: ${session.title || 'Session'}`);
  lines.push(`When: ${new Date(session.at).toLocaleString()}`);
  lines.push('');
  for (const it of session.items || []) {
    const role = it.role === 'user' ? 'You' : it.role === 'assistant' ? 'Nio' : it.role === 'action' ? 'Action' : 'Note';
    lines.push(`${role}: ${it.text}`);
  }
  return lines.join('\n');
}

export function exportState(state) {
  const data = {
    app: 'Skyfree',
    version: 2,
    exportedAt: new Date().toISOString(),
    notes: state.notes,
    todos: state.todos,
    timers: state.timers,
    sessions: state.sessions,
  };
  return JSON.stringify(data, null, 2);
}

export function importState(jsonText) {
  if (typeof jsonText !== 'string') return { ok: false, error: 'Nothing to read.' };
  if (jsonText.length > LIMITS.exportChars) return { ok: false, error: 'File is too large (limit 300 KB).' };
  let raw;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    return { ok: false, error: 'This is not a valid backup file.' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Unexpected backup format.' };
  const hasAny = ['notes', 'todos', 'timers', 'sessions'].some((k) => Array.isArray(raw[k]));
  if (!hasAny) return { ok: false, error: 'No notes, lists, timers or sessions found in the file.' };
  const safe = ensureState({
    notes: raw.notes,
    todos: raw.todos,
    timers: raw.timers,
    sessions: raw.sessions,
    settings: defaultSettings(),
  });
  return {
    ok: true,
    data: { notes: safe.notes, todos: safe.todos, timers: safe.timers, sessions: safe.sessions },
  };
}

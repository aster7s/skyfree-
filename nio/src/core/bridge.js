// Skyfree Bridge client. Talks to the companion "Skyfree Bridge" Android
// AccessibilityService over loopback HTTP (and optionally WebSocket). Chrome on
// Android has no getDisplayMedia, so cross-app power comes from this bridge:
// Skyfree is the brain, the Bridge is the hands.
//
// Contract sync (Bridge APK):
// - /health is open (no token) for discovery only.
// - Every other endpoint needs the header X-Bridge-Token: <session token>.
//   A missing or wrong token gives 401.
// - 409 paused means an ask_user hand-over is open.
// - 403 confirm_required means a destructive act needs confirm=true and a
//   one-time gesture_token from an ask_user allow response.
// - 429 step_limit means 12 actions were used in this task. A full /observe or
//   /stop resets the counter.
//
// All network calls use a short timeout and never throw: callers get an
// { ok, error } result so the UI can fall back to deep links quietly.
// The session token is never logged and never put in an error message.

const DEFAULT_PORTS = [8765, 8766, 8080, 8081];
const DEFAULT_TIMEOUT = 2000;

export const AUTH_MESSAGE = 'Token missing or wrong — paste the Bridge session token';
export const STEP_LIMIT_MESSAGE = 'Task paused: 12 steps reached';
export const PAUSED_MESSAGE = 'Hand-over is open. Finish it, then tap Continue.';
export const CONFIRM_MESSAGE = 'Confirm needed — approve this action once';

function makeError(message, status, data) {
  const err = new Error(message);
  err.status = status;
  err.data = data;
  const code = data && (data.code || data.error);
  if (code) err.code = String(code);
  return err;
}

function withTimeout(fetchImpl, url, init, timeoutMs) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const opts = { ...init, signal: ctl.signal };
  // Chrome 138+ Local Network Access: ask for loopback permission where supported.
  if (!('targetAddressSpace' in opts)) opts.targetAddressSpace = 'loopback';
  return fetchImpl(url, opts)
    .then(async (res) => {
      clearTimeout(timer);
      const ct = res.headers && res.headers.get ? res.headers.get('content-type') || '' : '';
      let data;
      if (ct.includes('application/json')) data = await res.json();
      else {
        const text = await res.text();
        try { data = JSON.parse(text); } catch { data = { ok: !!res.ok, text }; }
      }
      if (!res.ok) {
        const msg = data && typeof data === 'object' && (data.error || data.message)
          ? String(data.error || data.message)
          : `HTTP ${res.status}`;
        throw makeError(msg, res.status, data);
      }
      return data;
    })
    .catch((err) => {
      clearTimeout(timer);
      throw err;
    });
}

// Turn a bridge result or error into a stable kind the UI and task runner can
// switch on. Returns null for a generic network failure.
export function bridgeErrorKind(res) {
  if (!res || typeof res !== 'object') return null;
  const code = String(res.code || '').toLowerCase();
  const error = String(res.error || res.message || '').toLowerCase();
  if (res.status === 401 || code === 'token_required' || code === 'unauthorized') return 'token';
  if (res.status === 409 || code === 'paused' || error === 'paused' || error.includes('paused')) return 'paused';
  if (code === 'confirm_required' || error.includes('confirm_required')) return 'confirm_required';
  if (res.status === 429 || code === 'step_limit' || error.includes('step_limit')) return 'step_limit';
  if (res.status === 403) return 'forbidden';
  return null;
}

export function describeBridgeError(err) {
  const r = err && typeof err === 'object' ? err : {};
  const kind = bridgeErrorKind(r);
  if (kind === 'token') return AUTH_MESSAGE;
  if (kind === 'paused') return PAUSED_MESSAGE;
  if (kind === 'confirm_required') return CONFIRM_MESSAGE;
  if (kind === 'step_limit') return STEP_LIMIT_MESSAGE;
  return r.error || r.message || (err ? String(err) : 'Bridge error');
}

export function createBridgeClient(options = {}) {
  const ports = Array.isArray(options.ports) && options.ports.length ? options.ports : DEFAULT_PORTS;
  const fetchImpl = options.fetch || (typeof globalThis !== 'undefined' ? globalThis.fetch : null);
  const timeoutMs = Number(options.timeoutMs || options.timeout || DEFAULT_TIMEOUT);
  const wsFactory = options.WebSocket || (typeof globalThis !== 'undefined' ? globalThis.WebSocket : null);
  const onEvent = typeof options.onEvent === 'function' ? options.onEvent : null;
  const onAuthError = typeof options.onAuthError === 'function' ? options.onAuthError : null;

  let token = options.token != null ? String(options.token).trim() : '';
  let base = null; // e.g. http://127.0.0.1:8765
  let info = null;
  let connected = false;
  let lastError = null;
  let authRequired = false;
  let authMessage = '';
  let socket = null;
  const listeners = new Map();

  function setToken(value) {
    token = value == null ? '' : String(value).trim();
    authRequired = false;
    authMessage = '';
  }

  function emit(event) {
    if (!event || typeof event !== 'object') return;
    const type = event.type || event.event || '';
    if (type && listeners.has(type)) {
      for (const fn of listeners.get(type)) {
        try { fn(event); } catch { /* listener must not break the socket */ }
      }
    }
    if (onEvent) {
      try { onEvent(event); } catch { /* ignore */ }
    }
  }

  function on(type, fn) {
    if (!type || typeof fn !== 'function') return () => {};
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
    return () => { const set = listeners.get(type); if (set) set.delete(fn); };
  }

  function markAuth() {
    authRequired = true;
    authMessage = AUTH_MESSAGE;
    lastError = AUTH_MESSAGE;
    if (onAuthError) {
      try { onAuthError(AUTH_MESSAGE); } catch { /* ignore */ }
    }
  }

  function fail(err) {
    const res = { ok: false, error: err && err.message ? err.message : String(err) };
    if (err && err.status) res.status = err.status;
    if (err && err.code) res.code = err.code;
    const kind = bridgeErrorKind(res);
    if (kind === 'token') {
      markAuth();
      res.error = AUTH_MESSAGE;
      res.code = res.code || 'token_required';
    } else if (kind) {
      res.error = describeBridgeError(res);
    }
    return res;
  }

  function authHeaders(init = {}, open = false) {
    const method = String(init.method || 'GET').toUpperCase();
    const headers = { ...(init.headers || {}) };
    if (token && !open && method !== 'OPTIONS') headers['X-Bridge-Token'] = token;
    return headers;
  }

  async function request(path, init = {}) {
    if (!base) throw new Error('Bridge not connected');
    const method = String(init.method || 'GET').toUpperCase();
    const open = method === 'OPTIONS' || path === '/health' || path.startsWith('/health?');
    const headers = authHeaders(init, open);
    return await withTimeout(fetchImpl, base + path, { ...init, headers }, timeoutMs);
  }

  async function tryPort(port) {
    const origin = `http://127.0.0.1:${port}`;
    // Discovery is open: no token on /health.
    const health = await withTimeout(fetchImpl, origin + '/health', { method: 'GET', headers: { Accept: 'application/json' } }, timeoutMs);
    if (!health || health.ok === false) throw new Error('bad health');
    // Handshake needs the token; this verifies auth, not only /health.
    const infoHeaders = authHeaders({ headers: { Accept: 'application/json' } }, false);
    let infoData;
    try {
      infoData = await withTimeout(fetchImpl, origin + '/bridge/info', { method: 'GET', headers: infoHeaders }, timeoutMs);
    } catch (err) {
      if (err && err.status === 401) markAuth();
      throw err;
    }
    if (!infoData || typeof infoData !== 'object') throw new Error('bad info');
    base = origin;
    info = infoData;
    connected = true;
    lastError = null;
    authRequired = false;
    authMessage = '';
    openSocket(origin);
    return infoData;
  }

  function openSocket(origin) {
    if (!wsFactory) return;
    try {
      const q = token ? `?token=${encodeURIComponent(token)}` : '';
      const wsUrl = origin.replace(/^http/, 'ws') + '/events' + q;
      socket = new wsFactory(wsUrl);
      if (socket && typeof socket.addEventListener === 'function') {
        socket.addEventListener('error', () => { /* quiet */ });
        socket.addEventListener('message', (ev) => {
          let data = ev && ev.data;
          if (typeof data === 'string') {
            try { data = JSON.parse(data); } catch { return; }
          }
          emit(data);
        });
      }
    } catch {
      socket = null;
    }
  }

  async function connect() {
    connected = false;
    base = null;
    info = null;
    lastError = null;
    authRequired = false;
    authMessage = '';
    for (const port of ports) {
      try {
        return await tryPort(port);
      } catch (err) {
        // 401 is a real Bridge with a missing or wrong token. Do not loop on
        // other ports; show the token message and wait for the user.
        if (err && err.status === 401) {
          // markAuth() already ran in tryPort; keep one auth event and stop.
          base = null;
          connected = false;
          return null;
        }
        lastError = describeBridgeError(err);
        base = null;
      }
    }
    connected = false;
    return null;
  }

  // alias
  const probe = connect;

  function disconnect() {
    connected = false;
    base = null;
    info = null;
    if (socket && typeof socket.close === 'function') {
      try { socket.close(); } catch { /* ignore */ }
    }
    socket = null;
  }

  function allowlist() {
    return (info && Array.isArray(info.apps_allowlist)) ? info.apps_allowlist : (info && Array.isArray(info.appAllowlist) ? info.appAllowlist : []);
  }

  function capabilities() {
    return (info && Array.isArray(info.capabilities)) ? info.capabilities : [];
  }

  async function observe(since) {
    if (!connected) return { ok: false, error: 'Bridge not connected' };
    try {
      const q = since ? `?since=${encodeURIComponent(since)}` : '';
      const data = await request('/observe' + q, { method: 'GET', headers: { Accept: 'application/json' } });
      return data && typeof data === 'object' ? data : { ok: false, error: 'bad observe' };
    } catch (err) {
      return fail(err);
    }
  }

  async function act(action) {
    if (!connected) return { ok: false, error: 'Bridge not connected' };
    try {
      const payload = action && typeof action === 'object' ? { ...action } : { action: String(action) };
      if (payload.action === 'open_url' && payload.url == null) return { ok: false, error: 'open_url needs url' };
      const data = await request('/act', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
      });
      return data && typeof data === 'object' ? data : { ok: true };
    } catch (err) {
      return fail(err);
    }
  }

  // Extra APK route: open a URL through the Bridge (POST /act open_url).
  async function openUrl(url) {
    return await act({ action: 'open_url', url: String(url || '') });
  }

  // Extra APK route: stop the current task and reset the step counter.
  async function stop() {
    if (!connected) return { ok: false, error: 'Bridge not connected' };
    try {
      const data = await request('/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({}),
      });
      return data && typeof data === 'object' ? data : { ok: true };
    } catch (err) {
      return fail(err);
    }
  }

  async function askUser(reasonOrOpts, prompt) {
    if (!connected) return { ok: false, error: 'Bridge not connected' };
    let body;
    if (reasonOrOpts && typeof reasonOrOpts === 'object' && !Array.isArray(reasonOrOpts)) {
      body = { reason: reasonOrOpts.reason || 'other', prompt: reasonOrOpts.prompt || prompt || '' };
    } else {
      body = { reason: String(reasonOrOpts || 'other'), prompt: String(prompt || '') };
    }
    try {
      const data = await request('/ask_user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      });
      return data && typeof data === 'object' ? data : { ok: true };
    } catch (err) {
      return fail(err);
    }
  }

  async function notifications() {
    if (!connected) return { ok: false, error: 'Bridge not connected', items: [] };
    try {
      const data = await request('/notifications', { method: 'GET', headers: { Accept: 'application/json' } });
      if (Array.isArray(data)) return data;
      if (data && Array.isArray(data.notifications)) return data.notifications;
      if (data && Array.isArray(data.items)) return data.items;
      return data || [];
    } catch (err) {
      return { ...fail(err), items: [] };
    }
  }

  async function notificationAct(idOrOpts, action, text) {
    if (!connected) return { ok: false, error: 'Bridge not connected' };
    let body;
    if (idOrOpts && typeof idOrOpts === 'object' && !Array.isArray(idOrOpts)) {
      body = { id: idOrOpts.id, action: idOrOpts.action || action, text: idOrOpts.text || text };
    } else {
      body = { id: idOrOpts, action, text };
    }
    try {
      const data = await request('/notifications/act', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      });
      return data && typeof data === 'object' ? data : { ok: true };
    } catch (err) {
      return fail(err);
    }
  }

  async function screenshot() {
    if (!connected) return { ok: false, error: 'Bridge not connected' };
    try {
      const data = await request('/screenshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({}),
      });
      return data && typeof data === 'object' ? data : { ok: false, error: 'bad screenshot' };
    } catch (err) {
      return fail(err);
    }
  }

  return {
    get connected() { return connected; },
    get base() { return base; },
    get info() { return info; },
    get lastError() { return lastError; },
    get authRequired() { return authRequired; },
    get authMessage() { return authMessage; },
    get socket() { return socket; },
    ports,
    timeoutMs,
    connect,
    probe,
    disconnect,
    setToken,
    on,
    allowlist,
    appsAllowlist: allowlist,
    capabilities,
    observe,
    act,
    openUrl,
    stop,
    askUser,
    notifications,
    notificationAct,
    screenshot,
  };
}

// CommonJS/alias friendly
export const createBridge = createBridgeClient;
export default createBridgeClient;

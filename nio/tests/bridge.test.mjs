import test from 'node:test';
import assert from 'node:assert/strict';
import { createBridgeClient } from '../src/core/bridge.js';

function makeFetch(handler) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  fn.calls = calls;
  return fn;
}

function jsonResponse(obj, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
    json: async () => obj,
    text: async () => JSON.stringify(obj),
  };
}

test('bridge client probes ports and handshakes', async () => {
  const fetchImpl = makeFetch((url) => {
    if (url === 'http://127.0.0.1:8765/health') return jsonResponse({ ok: true });
    if (url === 'http://127.0.0.1:8765/bridge/info') return jsonResponse({ name: 'Mock', version: '0.1', capabilities: ['observe'], apps_allowlist: ['com.example'] });
    throw new Error('not found');
  });
  const client = createBridgeClient({ fetch: fetchImpl, ports: [8765, 8766], timeoutMs: 100 });
  const info = await client.connect();
  assert.equal(client.connected, true);
  assert.equal(info.name, 'Mock');
  assert.equal(client.base, 'http://127.0.0.1:8765');
  assert.deepEqual(client.allowlist(), ['com.example']);
  // targetAddressSpace requested
  assert.equal(fetchImpl.calls[0].init.targetAddressSpace, 'loopback');
});

test('bridge client falls back to next port', async () => {
  const fetchImpl = makeFetch((url) => {
    if (url === 'http://127.0.0.1:8765/health') throw new Error('ECONNREFUSED');
    if (url === 'http://127.0.0.1:8766/health') return jsonResponse({ ok: true });
    if (url === 'http://127.0.0.1:8766/bridge/info') return jsonResponse({ name: 'B2', version: '1', capabilities: [], apps_allowlist: [] });
    throw new Error('not found');
  });
  const client = createBridgeClient({ fetch: fetchImpl, ports: [8765, 8766], timeoutMs: 100 });
  const info = await client.connect();
  assert.equal(client.connected, true);
  assert.equal(info.name, 'B2');
});

test('bridge client returns null when no bridge', async () => {
  const fetchImpl = makeFetch(() => { throw new Error('down'); });
  const client = createBridgeClient({ fetch: fetchImpl, ports: [8765], timeoutMs: 100 });
  const info = await client.connect();
  assert.equal(info, null);
  assert.equal(client.connected, false);
});

test('observe, act, askUser, notifications, screenshot', async () => {
  const fetchImpl = makeFetch((url, init) => {
    if (url.endsWith('/health')) return jsonResponse({ ok: true });
    if (url.endsWith('/bridge/info')) return jsonResponse({ name: 'M', version: '1', capabilities: ['observe','act','screenshot','notifications'], apps_allowlist: ['app'] });
    if (url.includes('/observe')) return jsonResponse({ screen_id: 's1', app: 'app', activity: 'A', elements: [{ ref: 'r1', role: 'button', text: 'OK', password: false }], keyboard_open: false });
    if (url.endsWith('/act')) return jsonResponse({ ok: true, done: true });
    if (url.endsWith('/ask_user')) return jsonResponse({ ok: true, allowed: true });
    if (url.endsWith('/notifications')) return jsonResponse([{ id: 'n1', app: 'app', title: 't', text: 'x', ts: 1 }]);
    if (url.endsWith('/notifications/act')) return jsonResponse({ ok: true });
    if (url.endsWith('/screenshot')) return jsonResponse({ base64: 'AAA', width: 10, height: 20 });
    throw new Error('unexpected ' + url);
  });
  const client = createBridgeClient({ fetch: fetchImpl, ports: [8765], timeoutMs: 100 });
  await client.connect();
  const obs = await client.observe();
  assert.equal(obs.screen_id, 's1');
  const obs2 = await client.observe('s1');
  assert.ok(obs2);
  const act = await client.act({ action: 'tap', ref: 'r1' });
  assert.equal(act.ok, true);
  const ask = await client.askUser('login', 'please login');
  assert.equal(ask.ok, true);
  const notes = await client.notifications();
  assert.equal(Array.isArray(notes), true);
  assert.equal(notes[0].id, 'n1');
  const nact = await client.notificationAct('n1', 'dismiss');
  assert.equal(nact.ok, true);
  const shot = await client.screenshot();
  assert.equal(shot.width, 10);
  // quiet fallback when disconnected
  client.disconnect();
  const o2 = await client.observe();
  assert.equal(o2.ok, false);
});

test('bridge client timeout returns error result', async () => {
  const fetchImpl = async () => new Promise((resolve) => setTimeout(() => resolve({ ok: true, json: async () => ({}) }), 5000));
  const client = createBridgeClient({ fetch: fetchImpl, ports: [8765], timeoutMs: 50 });
  const info = await client.connect();
  assert.equal(info, null);
});

test('X-Bridge-Token header is sent on every call except /health and OPTIONS', async () => {
  const token = 'session-token-abc123';
  const seen = [];
  const fetchImpl = makeFetch((url, init = {}) => {
    const headers = init.headers || {};
    seen.push({ url, headers });
    if (url.endsWith('/health')) return jsonResponse({ ok: true });
    if (url.endsWith('/bridge/info')) return jsonResponse({ name: 'M', version: '1', capabilities: ['observe', 'act', 'screenshot', 'notifications'], apps_allowlist: ['app'] });
    if (url.includes('/observe')) return jsonResponse({ screen_id: 's1', app: 'app', activity: 'A', elements: [], keyboard_open: false });
    if (url.endsWith('/act')) return jsonResponse({ ok: true });
    if (url.endsWith('/stop')) return jsonResponse({ ok: true });
    if (url.endsWith('/ask_user')) return jsonResponse({ ok: true, allowed: true, gesture_token: 'g1' });
    if (url.endsWith('/notifications')) return jsonResponse([]);
    if (url.endsWith('/notifications/act')) return jsonResponse({ ok: true });
    if (url.endsWith('/screenshot')) return jsonResponse({ width: 1, height: 1 });
    throw new Error('unexpected ' + url);
  });
  const client = createBridgeClient({ fetch: fetchImpl, ports: [8765], timeoutMs: 100, token });
  await client.connect();
  await client.observe();
  await client.act({ action: 'tap', ref: 'r1' });
  await client.openUrl('https://example.com');
  await client.stop();
  await client.askUser('login', 'please login');
  await client.notifications();
  await client.notificationAct('n1', 'dismiss');
  await client.screenshot();
  const health = seen.filter((c) => c.url.endsWith('/health'));
  assert.equal(health.length, 1);
  assert.equal(health[0].headers['X-Bridge-Token'], undefined, 'no token on /health');
  const rest = seen.filter((c) => !c.url.endsWith('/health'));
  assert.ok(rest.length >= 8);
  for (const c of rest) assert.equal(c.headers['X-Bridge-Token'], token, 'token missing on ' + c.url);
  const open = seen.find((c) => c.url.endsWith('/act') && c.headers['Content-Type']);
  assert.ok(JSON.parse(fetchImpl.calls.find((c) => c.url.endsWith('/act')).init.body).action);
  assert.equal(client.authRequired, false);
});

test('401 shows the token message, stops connect, does not loop ports, and never logs the token', async () => {
  const wrong = 'wrong-secret-token-xyz';
  const seen = [];
  const fetchImpl = makeFetch((url, init = {}) => {
    seen.push(url);
    if (url.endsWith('/health')) return jsonResponse({ ok: true });
    if (url.endsWith('/bridge/info')) return jsonResponse({ ok: false, error: 'unauthorized', code: 'token_required' }, 401);
    throw new Error('should not reach ' + url);
  });
  let authEvents = 0;
  const client = createBridgeClient({ fetch: fetchImpl, ports: [8765, 8766], timeoutMs: 100, token: wrong, onAuthError: () => { authEvents += 1; } });
  const info = await client.connect();
  assert.equal(info, null);
  assert.equal(client.connected, false);
  assert.equal(client.authRequired, true);
  assert.equal(client.authMessage, 'Token missing or wrong — paste the Bridge session token');
  assert.equal(client.lastError, 'Token missing or wrong — paste the Bridge session token');
  assert.equal(authEvents, 1);
  // Only /health (8765) and /bridge/info (8765). No 8766 probe, no retry loop.
  assert.deepEqual(seen, ['http://127.0.0.1:8765/health', 'http://127.0.0.1:8765/bridge/info']);
  assert.equal(client.lastError.includes(wrong), false);
  assert.equal(client.authMessage.includes(wrong), false);
  // A new token clears the auth state and connects.
  client.setToken('right-token');
  const fetchOk = makeFetch((url) => {
    if (url.endsWith('/health')) return jsonResponse({ ok: true });
    return jsonResponse({ name: 'M', version: '1', capabilities: [], apps_allowlist: [] });
  });
  const client2 = createBridgeClient({ fetch: fetchOk, ports: [8765], timeoutMs: 100, token: 'right-token' });
  assert.equal(client2.authRequired, false);
  assert.equal((await client2.connect()).name, 'M');
});

test('401 on a bridge call returns a token error result and marks authRequired', async () => {
  let authed = true;
  let authEvents = 0;
  const fetchImpl = makeFetch((url) => {
    if (url.endsWith('/health')) return jsonResponse({ ok: true });
    if (url.endsWith('/bridge/info')) return authed ? jsonResponse({ name: 'M', version: '1', capabilities: [], apps_allowlist: [] }) : jsonResponse({ ok: false, error: 'unauthorized', code: 'token_required' }, 401);
    if (url.includes('/observe')) return jsonResponse({ ok: false, error: 'unauthorized', code: 'token_required' }, 401);
    throw new Error('unexpected ' + url);
  });
  const client = createBridgeClient({ fetch: fetchImpl, ports: [8765], timeoutMs: 100, token: 'tok', onAuthError: () => { authEvents += 1; } });
  await client.connect();
  authed = false;
  const res = await client.observe();
  assert.equal(res.ok, false);
  assert.equal(res.status, 401);
  assert.equal(res.code, 'token_required');
  assert.equal(res.error, 'Token missing or wrong — paste the Bridge session token');
  assert.equal(client.authRequired, true);
  assert.equal(authEvents, 1);
});

test('websocket /events carries the token in the query and emits events', async () => {
  const token = 'ws-token-42';
  const sockets = [];
  class FakeWS {
    constructor(url) { this.url = url; this.handlers = {}; sockets.push(this); }
    addEventListener(type, fn) { (this.handlers[type] = this.handlers[type] || []).push(fn); }
    close() {}
    emit(type, data) { for (const fn of this.handlers[type] || []) fn({ data: JSON.stringify(data) }); }
  }
  const fetchImpl = makeFetch((url) => {
    if (url.endsWith('/health')) return jsonResponse({ ok: true });
    return jsonResponse({ name: 'M', version: '1', capabilities: [], apps_allowlist: [] });
  });
  const events = [];
  const client = createBridgeClient({ fetch: fetchImpl, ports: [8765], timeoutMs: 100, token, WebSocket: FakeWS, onEvent: (e) => events.push(e) });
  await client.connect();
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].url, `ws://127.0.0.1:8765/events?token=${encodeURIComponent(token)}`);
  let askEvents = 0;
  client.on('ask_user', () => { askEvents += 1; });
  sockets[0].emit('message', { type: 'ask_user', reason: 'login' });
  sockets[0].emit('message', { type: 'resumed' });
  assert.equal(askEvents, 1);
  assert.equal(events.length, 2);
  assert.equal(events[1].type, 'resumed');
});

test('bridge error helpers map 401, 409, 403 confirm_required, 429 step_limit', async () => {
  const { bridgeErrorKind, describeBridgeError, AUTH_MESSAGE, PAUSED_MESSAGE, CONFIRM_MESSAGE, STEP_LIMIT_MESSAGE } = await import('../src/core/bridge.js');
  assert.equal(bridgeErrorKind({ status: 401 }), 'token');
  assert.equal(bridgeErrorKind({ status: 409 }), 'paused');
  assert.equal(bridgeErrorKind({ status: 403, code: 'confirm_required' }), 'confirm_required');
  assert.equal(bridgeErrorKind({ status: 403, error: 'app_not_allowed' }), 'forbidden');
  assert.equal(bridgeErrorKind({ status: 429, code: 'step_limit' }), 'step_limit');
  assert.equal(describeBridgeError({ status: 401 }), AUTH_MESSAGE);
  assert.equal(describeBridgeError({ status: 409 }), PAUSED_MESSAGE);
  assert.equal(describeBridgeError({ status: 403, code: 'confirm_required' }), CONFIRM_MESSAGE);
  assert.equal(describeBridgeError({ status: 429, code: 'step_limit' }), STEP_LIMIT_MESSAGE);
});

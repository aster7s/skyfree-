import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createTaskRunner } from '../src/core/taskRunner.js';
import { createBridgeClient, bridgeErrorKind, AUTH_MESSAGE, PAUSED_MESSAGE, CONFIRM_MESSAGE, STEP_LIMIT_MESSAGE } from '../src/core/bridge.js';

const MOCK_TOKEN = 'test-bridge-token-123';

function baseObs(extra = []) {
  return {
    screen_id: 's1',
    app: 'com.example.app',
    activity: 'Main',
    keyboard_open: false,
    elements: [
      { ref: 'r1', role: 'button', text: 'Open', desc: '', clickable: true, editable: false, password: false },
      { ref: 'r2', role: 'button', text: 'Close', desc: '', clickable: true, editable: false, password: false },
      { ref: 'r3', role: 'text', text: 'Hello', desc: '', clickable: false, editable: false, password: false },
      ...extra,
    ],
  };
}

function makeBridge(overrides = {}) {
  const info = { name: 'Mock', version: '0.2', capabilities: ['observe', 'act', 'ask_user', 'screenshot'], apps_allowlist: ['com.example.app'] };
  const calls = { observe: [], act: [], askUser: [], screenshot: [], stop: 0 };
  let gestureSeq = 0;
  const bridge = {
    connected: true,
    info,
    allowlist: () => info.apps_allowlist,
    observe: async (since) => { calls.observe.push(since); return baseObs(); },
    act: async (a) => { calls.act.push(a); return { ok: true }; },
    askUser: async (a) => { calls.askUser.push(a); gestureSeq += 1; return { ok: true, allowed: true, done: true, gesture_token: 'g' + gestureSeq }; },
    screenshot: async () => { calls.screenshot.push(1); return { base64: 'AAA', width: 1, height: 1 }; },
    stop: async () => { calls.stop += 1; return { ok: true }; },
    ...overrides,
  };
  bridge._calls = calls;
  return bridge;
}

test('destructive bridge tap asks /ask_user and sends confirm=true + one-time gesture_token', async () => {
  const bridge = makeBridge();
  const planned = [
    { action: 'tap', ref: 'r1', risk: 'confirm' },
    { action: 'tap', ref: 'r2', risk: 'confirm' },
  ];
  const runner = createTaskRunner({ bridge, planner: () => ({ actions: planned }) });
  const res = await runner.runTask('send two messages');
  assert.equal(res.status, 'done');
  assert.equal(bridge._calls.askUser.length, 2);
  assert.equal(bridge._calls.askUser[0].reason, 'confirm');
  assert.equal(bridge._calls.act.length, 2);
  assert.equal(bridge._calls.act[0].confirm, true);
  assert.equal(bridge._calls.act[0].gesture_token, 'g1');
  // The gesture token is one-time: the next destructive action gets a fresh one.
  assert.equal(bridge._calls.act[1].confirm, true);
  assert.equal(bridge._calls.act[1].gesture_token, 'g2');
  assert.notEqual(bridge._calls.act[0].gesture_token, bridge._calls.act[1].gesture_token);
});

test('tapping a password field uses the confirm + gesture_token flow', async () => {
  const obs = baseObs([{ ref: 'p1', role: 'edit', text: '•••', desc: '', clickable: true, editable: true, password: true }]);
  const bridge = makeBridge({ observe: async () => obs });
  const runner = createTaskRunner({ bridge, planner: () => ({ actions: [{ action: 'tap', ref: 'p1' }] }) });
  const res = await runner.runTask('tap password');
  assert.equal(res.status, 'done');
  assert.equal(bridge._calls.askUser.length, 1);
  assert.equal(bridge._calls.askUser[0].reason, 'confirm');
  assert.equal(bridge._calls.act.length, 1);
  assert.equal(bridge._calls.act[0].confirm, true);
  assert.equal(bridge._calls.act[0].gesture_token, 'g1');
});

test('403 confirm_required shows the confirm card and retries once with a fresh gesture token', async () => {
  let n = 0;
  const actCalls = [];
  const bridge = makeBridge({
    act: async (a) => {
      actCalls.push(a);
      n += 1;
      if (n === 1) return { ok: false, status: 403, code: 'confirm_required', error: 'confirm_required' };
      return { ok: true };
    },
  });
  bridge._calls.act = actCalls;
  const confirms = [];
  const runner = createTaskRunner({
    bridge,
    planner: () => ({ actions: [{ action: 'tap', ref: 'r1', risk: 'confirm' }] }),
    confirm: async (a) => { confirms.push(a); return true; },
  });
  const res = await runner.runTask('pay');
  assert.equal(res.status, 'done');
  assert.equal(confirms.length, 1, 'confirm card shown on 403');
  assert.equal(actCalls.length, 2, 'retried once');
  assert.equal(actCalls[0].confirm, true);
  assert.equal(actCalls[0].gesture_token, 'g1');
  assert.equal(actCalls[1].confirm, true);
  assert.equal(actCalls[1].gesture_token, 'g2');
});

test('403 confirm_required with a declined confirm card skips the action', async () => {
  const bridge = makeBridge({
    act: async (a) => {
      bridge._calls.act.push(a);
      return { ok: false, status: 403, code: 'confirm_required', error: 'confirm_required' };
    },
  });
  const runner = createTaskRunner({
    bridge,
    planner: () => ({ actions: [{ action: 'tap', ref: 'r1', risk: 'confirm' }] }),
    confirm: async () => false,
  });
  const res = await runner.runTask('delete');
  assert.equal(bridge._calls.act.length, 1);
  assert.equal(res.audit[0].result, 'skipped');
});

test('409 paused is handled as a hand-over, not a network failure: observe pauses then resumes', async () => {
  let obsCalls = 0;
  const bridge = makeBridge({
    observe: async () => {
      obsCalls += 1;
      if (obsCalls === 1) return { ok: false, status: 409, code: 'paused', error: 'paused' };
      return baseObs();
    },
  });
  const paused = [];
  const resumed = [];
  const runner = createTaskRunner({
    bridge,
    planner: () => ({ actions: [{ action: 'tap', ref: 'r1' }] }),
    onPaused: (info) => paused.push(info),
    waitResume: async (info) => { resumed.push(info); return true; },
  });
  const res = await runner.runTask('continue after login');
  assert.equal(res.status, 'done');
  assert.equal(paused.length, 1);
  assert.equal(resumed.length, 1);
  assert.equal(obsCalls, 2);
  assert.equal(bridge._calls.act.length, 1);
  assert.equal(res.pausedCount, 1);
});

test('409 paused on act waits for Continue and retries the act', async () => {
  let actCalls = 0;
  const bridge = makeBridge({
    act: async (a) => {
      actCalls += 1;
      bridge._calls.act.push(a);
      if (actCalls === 1) return { ok: false, status: 409, code: 'paused', error: 'paused' };
      return { ok: true };
    },
  });
  let resumed = 0;
  const runner = createTaskRunner({
    bridge,
    planner: () => ({ actions: [{ action: 'tap', ref: 'r1' }] }),
    waitResume: async () => { resumed += 1; return true; },
  });
  const res = await runner.runTask('tap after hand-over');
  assert.equal(res.status, 'done');
  assert.equal(resumed, 1);
  assert.equal(actCalls, 2);
});

test('409 paused with Stop returns blocked reason paused with the hand-over message', async () => {
  const bridge = makeBridge({
    observe: async () => ({ ok: false, status: 409, code: 'paused', error: 'paused' }),
  });
  const runner = createTaskRunner({
    bridge,
    planner: () => ({ actions: [{ action: 'tap', ref: 'r1' }] }),
    waitResume: async () => false,
  });
  const res = await runner.runTask('login');
  assert.equal(res.status, 'blocked');
  assert.equal(res.blockedReason, 'paused');
  assert.equal(res.message, PAUSED_MESSAGE);
  assert.equal(res.blocked, true);
});

test('429 step_limit stops with "Task paused: 12 steps reached" and /stop calls Bridge /stop', async () => {
  const bridge = makeBridge({
    act: async (a) => {
      bridge._calls.act.push(a);
      return { ok: false, status: 429, code: 'step_limit', error: 'step_limit' };
    },
  });
  const runner = createTaskRunner({ bridge, planner: () => ({ actions: [{ action: 'tap', ref: 'r1' }] }) });
  const res = await runner.runTask('tap a lot');
  assert.equal(res.status, 'step_limit');
  assert.equal(res.stepLimit, true);
  assert.equal(res.ok, false);
  assert.equal(res.message, 'Task paused: 12 steps reached');
  assert.equal(res.audit[0].result, 'step_limit');
  // The Stop button calls the task runner, which posts /stop to the Bridge.
  runner.stop();
  assert.equal(bridge._calls.stop, 1);
});

test('get the next action on 401: runner blocks with token message', async () => {
  const bridge = makeBridge({
    observe: async () => ({ ok: false, status: 401, code: 'token_required', error: AUTH_MESSAGE }),
  });
  const runner = createTaskRunner({ bridge, planner: () => ({ actions: [{ action: 'tap', ref: 'r1' }] }) });
  const res = await runner.runTask('tap');
  assert.equal(res.status, 'blocked');
  assert.equal(res.blockedReason, 'token_required');
  assert.equal(res.message, AUTH_MESSAGE);
  assert.equal(bridge._calls.act.length, 0);
});

test('open_url maps through POST /act', async () => {
  const bridge = makeBridge();
  const runner = createTaskRunner({ bridge, planner: () => ({ actions: [{ action: 'open_url', url: 'https://example.com' }] }) });
  const res = await runner.runTask('open site');
  assert.equal(res.status, 'done');
  assert.equal(bridge._calls.act.length, 1);
  assert.equal(bridge._calls.act[0].action, 'open_url');
  assert.equal(bridge._calls.act[0].url, 'https://example.com');
});

test('app wiring: token UI, onboarding, paused/step-limit cards, sw v16, protocol doc', async () => {
  const app = await readFile(fileURLToPath(new URL('../app.js', import.meta.url)), 'utf8');
  const sw = await readFile(fileURLToPath(new URL('../sw.js', import.meta.url)), 'utf8');
  const html = await readFile(fileURLToPath(new URL('../index.html', import.meta.url)), 'utf8');
  const doc = await readFile(fileURLToPath(new URL('../docs/BRIDGE_PROTOCOL.md', import.meta.url)), 'utf8');
  assert.match(app, /setBridgeToken/);
  assert.match(app, /bridge\.authRequired/);
  assert.match(app, /Token missing or wrong — paste the Bridge session token/);
  assert.match(app, /X-Bridge-Token/);
  assert.match(app, /bridge\.setToken\(/);
  assert.match(app, /showBridgeHandover/);
  assert.match(app, /Task paused: 12 steps reached/);
  assert.match(app, /bridge\.stop\(\)/);
  assert.match(app, /Start Bridge server, copy session token/);
  assert.match(sw, /const VERSION = 'skyfree-v16';/);
  assert.match(html, /app\.js\?v=16/);
  assert.match(doc, /X-Bridge-Token/);
  assert.match(doc, /Synced with the Skyfree Bridge APK/);
  assert.match(doc, /gesture_token/);
  assert.match(doc, /409/);
  assert.match(doc, /429/);
});

// ---------- mock bridge integration (real HTTP) ----------

async function freePort() {
  return await new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

let mockProc = null;
let mockPort = 0;
let mockBase = '';

async function waitHealth(base) {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(base + '/health');
      if (res.ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('mock bridge did not start');
}

async function api(path, { method = 'GET', token = MOCK_TOKEN, body, origin } = {}) {
  const headers = { Accept: 'application/json' };
  if (token) headers['X-Bridge-Token'] = token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (origin) headers.Origin = origin;
  const res = await fetch(mockBase + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  return { status: res.status, data, headers: res.headers };
}

before(async () => {
  mockPort = await freePort();
  mockBase = `http://127.0.0.1:${mockPort}`;
  const script = fileURLToPath(new URL('../scripts/mock_bridge.py', import.meta.url));
  mockProc = spawn('python3', [script, String(mockPort)], {
    env: { ...process.env, MOCK_BRIDGE_TOKEN: MOCK_TOKEN },
    stdio: 'ignore',
  });
  await waitHealth(mockBase);
});

after(() => {
  if (mockProc) mockProc.kill();
});

test('mock bridge requires X-Bridge-Token everywhere except /health and OPTIONS, with strict CORS', async () => {
  const health = await api('/health', { token: null });
  assert.equal(health.status, 200);
  assert.equal(health.data.ok, true);

  const noToken = await api('/bridge/info', { token: null });
  assert.equal(noToken.status, 401);
  assert.equal(noToken.data.code, 'token_required');

  const wrong = await api('/bridge/info', { token: 'wrong' });
  assert.equal(wrong.status, 401);

  const good = await api('/bridge/info');
  assert.equal(good.status, 200);
  assert.ok(Array.isArray(good.data.apps_allowlist));

  const origin = 'https://skyfree-fresh-kpm02v.freebuff.site';
  const pre = await api('/bridge/info', { method: 'OPTIONS', token: null, origin });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), origin);
  assert.match(pre.headers.get('access-control-allow-headers'), /X-Bridge-Token/);
  const local = await api('/bridge/info', { method: 'OPTIONS', token: null, origin: 'http://localhost:3000' });
  assert.equal(local.headers.get('access-control-allow-origin'), 'http://localhost:3000');
  const bad = await api('/bridge/info', { method: 'OPTIONS', token: null, origin: 'https://evil.example' });
  assert.equal(bad.headers.get('access-control-allow-origin'), null);
});

test('mock bridge: ask_user allow returns a one-time gesture_token, destructive act needs confirm + token', async () => {
  await api('/observe'); // full observe resets step counter
  const ask = await api('/ask_user', { method: 'POST', body: { reason: 'confirm', prompt: 'Send message?' } });
  assert.equal(ask.status, 200);
  assert.equal(ask.data.allowed, true);
  assert.ok(ask.data.gesture_token);

  const noConfirm = await api('/act', { method: 'POST', body: { action: 'tap', ref: 'r1', summary: 'send message' } });
  assert.equal(noConfirm.status, 403);
  assert.equal(noConfirm.data.code, 'confirm_required');

  const noTokenParam = await api('/act', { method: 'POST', body: { action: 'tap', ref: 'r1', summary: 'send message', confirm: true } });
  assert.equal(noTokenParam.status, 403);

  const ok = await api('/act', { method: 'POST', body: { action: 'tap', ref: 'r1', summary: 'send message', confirm: true, gesture_token: ask.data.gesture_token } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.ok, true);

  // Same token again is refused (one-time).
  const replay = await api('/act', { method: 'POST', body: { action: 'tap', ref: 'r1', summary: 'send message', confirm: true, gesture_token: ask.data.gesture_token } });
  assert.equal(replay.status, 403);
  assert.equal(replay.data.code, 'confirm_required');

  // Password field tap (e3) also needs the gesture flow.
  const pwNo = await api('/act', { method: 'POST', body: { action: 'tap', ref: 'e3' } });
  assert.equal(pwNo.status, 403);
  const ask2 = await api('/ask_user', { method: 'POST', body: { reason: 'confirm', prompt: 'Allow?' } });
  const pwOk = await api('/act', { method: 'POST', body: { action: 'tap', ref: 'e3', confirm: true, gesture_token: ask2.data.gesture_token } });
  assert.equal(pwOk.status, 200);
});

test('mock bridge: 409 paused blocks act/observe/screenshot/ask_user until resume', async () => {
  await api('/observe');
  const ask = await api('/ask_user', { method: 'POST', body: { reason: 'login', prompt: 'Please login', pause: true } });
  assert.equal(ask.status, 200);
  assert.equal(ask.data.allowed, true);

  assert.equal((await api('/act', { method: 'POST', body: { action: 'tap', ref: 'e1' } })).status, 409);
  assert.equal((await api('/observe')).status, 409);
  assert.equal((await api('/screenshot', { method: 'POST', body: {} })).status, 409);
  assert.equal((await api('/ask_user', { method: 'POST', body: { reason: 'other', prompt: 'x' } })).status, 409);
  const paused = await api('/observe');
  assert.equal(paused.data.code, 'paused');

  const resume = await api('/resume', { method: 'POST', body: {} });
  assert.equal(resume.status, 200);
  assert.equal(resume.data.resumed, true);
  assert.equal((await api('/observe')).status, 200);
});

test('mock bridge: 12-step limit -> 429 on the 13th action; full /observe and /stop reset', async () => {
  const full = await api('/observe');
  assert.equal(full.status, 200);
  for (let i = 0; i < 12; i++) {
    const r = await api('/act', { method: 'POST', body: { action: 'tap', ref: 'e1' } });
    assert.equal(r.status, 200, 'action ' + (i + 1));
  }
  const over = await api('/act', { method: 'POST', body: { action: 'tap', ref: 'e1' } });
  assert.equal(over.status, 429);
  assert.equal(over.data.code, 'step_limit');

  // Diff observe does not reset the counter.
  const diff = await api('/observe?since=s1');
  assert.equal(diff.status, 200);
  assert.equal((await api('/act', { method: 'POST', body: { action: 'tap', ref: 'e1' } })).status, 429);

  // Full observe resets it.
  assert.equal((await api('/observe')).status, 200);
  assert.equal((await api('/act', { method: 'POST', body: { action: 'tap', ref: 'e1' } })).status, 200);

  // /stop resets it too.
  assert.equal((await api('/stop', { method: 'POST', body: {} })).status, 200);
  assert.equal((await api('/act', { method: 'POST', body: { action: 'tap', ref: 'e1' } })).status, 200);
});

test('mock bridge: Brains BridgeClient connects with token and runs a password tap through gesture flow', async () => {
  const bad = createBridgeClient({ ports: [mockPort], timeoutMs: 1000, token: 'wrong-token' });
  assert.equal(await bad.connect(), null);
  assert.equal(bad.authRequired, true);
  assert.equal(bad.authMessage, AUTH_MESSAGE);

  const client = createBridgeClient({ ports: [mockPort], timeoutMs: 1000, token: MOCK_TOKEN });
  const info = await client.connect();
  assert.equal(info.name, 'Skyfree Bridge Mock');
  assert.equal(client.authRequired, false);

  // Full observe resets the step counter for this task.
  const full = await client.observe();
  assert.equal(full.screen_id, 's1');

  // Direct destructive act without confirm is 403 confirm_required.
  const denied = await client.act({ action: 'tap', ref: 'e1', summary: 'send message' });
  assert.equal(denied.ok, false);
  assert.equal(denied.status, 403);
  assert.equal(denied.code, 'confirm_required');
  assert.equal(bridgeErrorKind(denied), 'confirm_required');
  assert.equal(denied.error, CONFIRM_MESSAGE);

  // Task runner: password tap e3 -> ask_user gesture_token -> act confirm+token.
  await api('/stop', { method: 'POST', body: {} });
  const runner = createTaskRunner({
    bridge: client,
    planner: () => ({ actions: [{ action: 'tap', ref: 'e3' }] }),
  });
  const res = await runner.runTask('tap password');
  assert.equal(res.status, 'done');
  assert.equal(res.audit.length, 1);
  assert.equal(res.audit[0].result, 'ok');
  assert.equal(res.audit[0].ref, 'e3');
});

test('mock bridge: task runner handles a real 409 paused hand-over from mock ask_user', async () => {
  await api('/stop', { method: 'POST', body: {} });
  const client = createBridgeClient({ ports: [mockPort], timeoutMs: 1000, token: MOCK_TOKEN });
  await client.connect();
  // Hold a hand-over open so the next observe returns 409 paused.
  await api('/ask_user', { method: 'POST', body: { reason: 'login', prompt: 'Please login', pause: true } });
  let resumed = 0;
  const runner = createTaskRunner({
    bridge: client,
    planner: () => ({ actions: [{ action: 'tap', ref: 'e1' }] }),
    waitResume: async () => {
      resumed += 1;
      const r = await api('/resume', { method: 'POST', body: {} });
      return r.data.resumed === true;
    },
  });
  const res = await runner.runTask('tap after login hand-over');
  assert.equal(res.status, 'done');
  assert.equal(resumed, 1);
  assert.equal(res.pausedCount, 1);
  assert.equal(res.audit[0].result, 'ok');
});

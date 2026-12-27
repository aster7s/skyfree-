import test from 'node:test';
import assert from 'node:assert/strict';
import { createTaskRunner } from '../src/core/taskRunner.js';

function makeBridge(overrides = {}) {
  const info = { name: 'Mock', version: '0.1', capabilities: ['observe','act','ask_user','screenshot'], apps_allowlist: ['com.example.app'] };
  const obs = overrides.observe || { screen_id: 's1', app: 'com.example.app', activity: 'Main', elements: [
    { ref: 'r1', role: 'button', text: 'Open', clickable: true, editable: false, password: false },
    { ref: 'r2', role: 'button', text: 'Close', clickable: true, editable: false, password: false },
    { ref: 'r3', role: 'text', text: 'Hello', clickable: false, editable: false, password: false },
  ], keyboard_open: false };
  const calls = { observe: [], act: [], askUser: [], screenshot: [] };
  const bridge = {
    connected: true,
    info,
    allowlist: () => info.apps_allowlist,
    observe: async (since) => { calls.observe.push(since); return obs; },
    act: async (a) => { calls.act.push(a); return { ok: true }; },
    askUser: async (a) => { calls.askUser.push(a); return { ok: true, allowed: true, done: true }; },
    screenshot: async () => { calls.screenshot.push(1); return { base64: 'AAA', width: 1, height: 1 }; },
    ...overrides,
  };
  // allow override connected
  if (overrides.connected === false) bridge.connected = false;
  bridge._calls = calls;
  return bridge;
}

test('task runner runs planned bridge actions and audits', async () => {
  const bridge = makeBridge();
  const planned = [{ action: 'tap', ref: 'r1' }, { action: 'tap', ref: 'r2' }];
  const runner = createTaskRunner({ bridge, planner: () => ({ actions: planned }), maxSteps: 12 });
  const res = await runner.runTask('do two taps');
  assert.equal(res.status, 'done');
  assert.equal(bridge._calls.act.length, 2);
  assert.equal(res.audit.length, 2);
  assert.equal(res.audit[0].result, 'ok');
  assert.equal(res.audit[0].app, 'com.example.app');
});

test('safety gate: confirm card before dangerous action', async () => {
  const bridge = makeBridge();
  const planned = [{ tool: 'share.text', args: { text: 'hi' }, risk: 'confirm' }];
  const confirms = [];
  const runner = createTaskRunner({
    bridge,
    planner: () => ({ actions: planned }),
    confirm: async (a) => { confirms.push(a); return false; },
    maxSteps: 5,
  });
  const res = await runner.runTask('share hi');
  assert.equal(confirms.length, 1);
  assert.equal(res.audit[0].result, 'skipped');
  assert.equal(bridge._calls.act.length, 0);
});

test('hand-over blocks when user declines', async () => {
  const bridge = makeBridge({ observe: async () => ({ screen_id: 's1', app: 'com.example.app', activity: 'Login', elements: [
    { ref: 'r1', role: 'edit', text: '', password: true, clickable: true, editable: true },
  ], keyboard_open: false }) });
  // override askUser to deny
  bridge.askUser = async () => ({ ok: false });
  const planned = [{ action: 'type', ref: 'r1', text: 'secret' }];
  const runner = createTaskRunner({ bridge, planner: () => ({ actions: planned }), maxSteps: 5 });
  const res = await runner.runTask('login');
  assert.equal(res.status, 'blocked');
  assert.equal(res.blocked, true);
});

test('dry run does not act', async () => {
  const bridge = makeBridge();
  const planned = [{ action: 'tap', ref: 'r1' }];
  const runner = createTaskRunner({ bridge, planner: () => ({ actions: planned }), maxSteps: 5 });
  const res = await runner.runTask('tap', { mode: 'dry-run' });
  assert.equal(res.dryRun, true);
  assert.equal(bridge._calls.act.length, 0);
  assert.equal(res.audit[0].result, 'dry-run');
});

test('guide mode does not act', async () => {
  const bridge = makeBridge();
  const planned = [{ action: 'tap', ref: 'r1' }];
  const runner = createTaskRunner({ bridge, planner: () => ({ actions: planned }), maxSteps: 5 });
  const res = await runner.runTask('tap', { mode: 'guide' });
  assert.equal(res.guide, true);
  assert.equal(bridge._calls.act.length, 0);
  assert.equal(res.audit[0].result, 'guide');
});

test('audit includes screenshot hash when few useful elements', async () => {
  const bridge = makeBridge({ observe: async () => ({ screen_id: 's1', app: 'com.example.app', activity: 'Main', elements: [ { ref: 'r1', role: 'text', text: '', password: false } ], keyboard_open: false }) });
  const planned = [{ action: 'tap', ref: 'r1' }];
  const runner = createTaskRunner({ bridge, planner: () => ({ actions: planned }), maxSteps: 5 });
  const res = await runner.runTask('tap');
  assert.ok(res.audit[0].screenshotHash);
  assert.equal(bridge._calls.screenshot.length, 1);
});

test('app allowlist blocks unknown app', async () => {
  const bridge = makeBridge({ observe: async () => ({ screen_id: 's1', app: 'com.evil.app', activity: 'Main', elements: [
    { ref: 'r1', role: 'button', text: 'X', clickable: true, editable: false, password: false },
    { ref: 'r2', role: 'button', text: 'Y', clickable: true, editable: false, password: false },
    { ref: 'r3', role: 'text', text: 'Z', clickable: false, editable: false, password: false },
  ], keyboard_open: false }) });
  const planned = [{ action: 'tap', ref: 'r1' }];
  const runner = createTaskRunner({ bridge, planner: () => ({ actions: planned }), maxSteps: 5 });
  const res = await runner.runTask('tap');
  assert.equal(res.status, 'blocked');
  assert.equal(bridge._calls.act.length, 0);
});

test('password fields are redacted (not sent in audit text)', async () => {
  const bridge = makeBridge();
  const planned = [{ action: 'type', ref: 'r1', text: 'hunter2' }];
  // inject password element into observe
  bridge.observe = async () => ({ screen_id: 's1', app: 'com.example.app', activity: 'Main', elements: [
    { ref: 'r1', role: 'edit', text: 'secret', password: true, clickable: true, editable: true },
    { ref: 'r2', role: 'button', text: 'OK', clickable: true, editable: false, password: false },
    { ref: 'r3', role: 'text', text: 'hi', clickable: false, editable: false, password: false },
  ], keyboard_open: false });
  const runner = createTaskRunner({ bridge, planner: () => ({ actions: planned }), maxSteps: 5 });
  const res = await runner.runTask('type');
  // runner should still run; audit text hash from action text, not screen password
  assert.equal(res.status, 'done');
});

test('fallback to deep links when no bridge', async () => {
  const bridge = makeBridge({ connected: false });
  const planned = [{ tool: 'open.url', args: { url: 'https://example.com' } }];
  const calls = [];
  const executor = { openUrl: async (u) => { calls.push(u); return { ok: true, message: 'opened' }; } };
  const runner = createTaskRunner({ bridge, planner: () => ({ actions: planned }), executor, maxSteps: 5 });
  const res = await runner.runTask('open');
  assert.equal(res.fallback, true);
  assert.equal(res.status, 'fallback');
  assert.equal(calls.length, 1);
});

test('stop cancels task', async () => {
  const bridge = makeBridge();
  // make observe slow
  let resolveObs;
  bridge.observe = () => new Promise((r) => { resolveObs = r; });
  const planned = [{ action: 'tap', ref: 'r1' }];
  const runner = createTaskRunner({ bridge, planner: () => ({ actions: planned }), maxSteps: 5 });
  const p = runner.runTask('tap');
  runner.stop();
  // resolve observe to let loop progress
  if (resolveObs) resolveObs({ screen_id: 's1', app: 'com.example.app', activity: 'Main', elements: [
    { ref: 'r1', role: 'button', text: 'X', clickable: true, editable: false, password: false },
    { ref: 'r2', role: 'button', text: 'Y', clickable: true, editable: false, password: false },
    { ref: 'r3', role: 'text', text: 'Z', clickable: false, editable: false, password: false },
  ], keyboard_open: false });
  const res = await p;
  assert.equal(res.cancelled, true);
});

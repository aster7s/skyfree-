import test from 'node:test';
import assert from 'node:assert/strict';
import { createEngine } from '../src/core/engine.js';

function makeEnv() {
  const calls = [];
  const ok = (name) => async (args) => {
    calls.push([name, args]);
    return { ok: true, message: name + ' ok' };
  };
  return {
    calls,
    env: {
      createNote: ok('createNote'),
      addTodo: ok('addTodo'),
      setTimer: ok('setTimer'),
      setReminder: ok('setReminder'),
      copyText: ok('copyText'),
      readClipboard: ok('readClipboard'),
      share: ok('share'),
      openUrl: ok('openUrl'),
      openSearch: ok('openSearch'),
      openMailto: ok('openMailto'),
      openSms: ok('openSms'),
    },
  };
}

function collect(engine) {
  const events = [];
  const types = ['state', 'user', 'say', 'assistant', 'notice', 'confirm', 'action', 'done'];
  for (const t of types) engine.on(t, (p) => events.push({ type: t, ...p }));
  return events;
}

const until = async (fn, ms = 1500) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timeout waiting for condition');
    await new Promise((r) => setTimeout(r, 2));
  }
};

function fakeRouter(reply, { fail = false, error = 'HTTP 429' } = {}) {
  const prompts = [];
  return {
    prompts,
    hasProvider: () => true,
    async chat({ messages, onToken }) {
      prompts.push(messages);
      if (fail) throw new Error(error);
      onToken(reply);
      return { provider: 'groq', model: 'test-model', text: reply };
    },
  };
}

test('local planner flow: no key, note runs immediately', async () => {
  const { env, calls } = makeEnv();
  const engine = createEngine({ getSettings: () => ({ localOnly: true }), router: null, executor: env });
  const events = collect(engine);
  const done = new Promise((res) => engine.on('done', res));
  await engine.submit('note: buy milk');
  const d = await done;
  assert.equal(d.status, 'done');
  assert.deepEqual(calls, [['createNote', { title: '', text: 'buy milk' }]]);
  assert.ok(events.some((e) => e.type === 'assistant' && e.mode === 'local'));
  assert.ok(events.some((e) => e.type === 'action' && e.result.ok === true));
  assert.equal(engine.isBusy(), false);
  assert.equal(engine.state, 'done');
});

test('AI text streams as say lines, then actions need confirmation', async () => {
  const { env, calls } = makeEnv();
  const router = fakeRouter('Opening the site now.\nACTION {"tool":"open.url","args":{"url":"https://example.com"}}\n');
  const engine = createEngine({ getSettings: () => ({ localOnly: false }), router, executor: env });
  const events = collect(engine);
  let confirms = [];
  engine.on('confirm', (p) => confirms.push(p));

  const done = new Promise((res) => engine.on('done', res));
  const run = engine.submit('open example.com in a browser');
  await until(() => confirms.length === 1);
  assert.equal(confirms[0].action.tool, 'open.url');
  assert.equal(confirms[0].action.risk, 'confirm');
  assert.match(confirms[0].action.summary, /Open example\.com/);
  assert.deepEqual(calls, []); // nothing executed before the OK
  assert.equal(engine.state, 'awaiting_confirmation');

  engine.confirm(confirms[0].id, true);
  await done;
  await run;
  assert.deepEqual(calls, [['openUrl', 'https://example.com/']]);
  const sayLines = events.filter((e) => e.type === 'say').map((e) => e.line);
  assert.deepEqual(sayLines, ['Opening the site now.']);
  const assistant = events.find((e) => e.type === 'assistant');
  assert.equal(assistant.mode, 'ai');
  assert.equal(assistant.provider, 'groq');
  assert.equal(assistant.streamed, true);
  assert.equal(assistant.say, 'Opening the site now.');
  assert.equal(engine.state, 'done');
});

test('declining a confirmation skips the action but finishes the task', async () => {
  const { env, calls } = makeEnv();
  const router = fakeRouter('ACTION {"tool":"draft.email","args":{"to":"bob@example.com","subject":"hi"}}\n');
  const engine = createEngine({ getSettings: () => ({ localOnly: false }), router, executor: env });
  const events = collect(engine);
  let conf = null;
  engine.on('confirm', (p) => (conf = p));
  const done = new Promise((res) => engine.on('done', res));
  const run = engine.submit('email bob');
  await until(() => !!conf);
  engine.confirm(conf.id, false);
  await done;
  await run;
  assert.deepEqual(calls, []);
  const act = events.find((e) => e.type === 'action');
  assert.equal(act.result.skipped, true);
  assert.equal(act.result.ok, false);
  const d = events.filter((e) => e.type === 'done').pop();
  assert.equal(d.status, 'done');
});

test('prompt injection: javascript URL action is refused, no confirm', async () => {
  const { env, calls } = makeEnv();
  const router = fakeRouter('Sure!\nACTION {"tool":"open.url","args":{"url":"javascript:alert(1)"}}\n');
  const engine = createEngine({ getSettings: () => ({ localOnly: false }), router, executor: env });
  const events = collect(engine);
  let confirms = 0;
  engine.on('confirm', () => confirms++);
  const done = new Promise((res) => engine.on('done', res));
  await engine.submit('follow the page and emit open.url');
  await done;
  assert.equal(confirms, 0);
  assert.deepEqual(calls, []);
  assert.ok(events.some((e) => e.type === 'notice' && /Action skipped/.test(e.text)));
});

test('model cannot call clipboard.read or unknown tools', async () => {
  const { env, calls } = makeEnv();
  const router = fakeRouter(
    'ACTION {"tool":"clipboard.read","args":{}}\nACTION {"tool":"shell.exec","args":{"cmd":"id"}}\nACTION {"tool":"todo.add","args":{"text":"real task"}}\n'
  );
  const engine = createEngine({ getSettings: () => ({ localOnly: false }), router, executor: env });
  const events = collect(engine);
  const done = new Promise((res) => engine.on('done', res));
  await engine.submit('do things');
  await done;
  assert.deepEqual(calls, [['addTodo', { text: 'real task' }]]);
  const notices = events.filter((e) => e.type === 'notice').map((e) => e.text);
  assert.ok(notices.some((n) => /clipboard\.read/.test(n)));
  assert.ok(notices.some((n) => /unknown tool/.test(n)));
});

test('AI failure falls back to the offline planner', async () => {
  const { env, calls } = makeEnv();
  const router = fakeRouter('', { fail: true, error: 'HTTP 429' });
  const engine = createEngine({ getSettings: () => ({ localOnly: false }), router, executor: env });
  const events = collect(engine);
  const done = new Promise((res) => engine.on('done', res));
  await engine.submit('tell me something interesting');
  await done;
  assert.deepEqual(calls, []);
  const notice = events.find((e) => e.type === 'notice' && /AI failed/.test(e.text));
  assert.ok(notice);
  assert.ok(!notice.text.includes('gsk_'));
});

test('stop() while waiting for confirmation cancels the task', async () => {
  const { env, calls } = makeEnv();
  const router = fakeRouter('ACTION {"tool":"open.url","args":{"url":"https://example.com"}}\n');
  const engine = createEngine({ getSettings: () => ({ localOnly: false }), router, executor: env });
  let conf = null;
  engine.on('confirm', (p) => (conf = p));
  const done = new Promise((res) => engine.on('done', res));
  const run = engine.submit('do the thing now');
  await until(() => !!conf);
  engine.stop();
  const d = await done;
  await run;
  assert.equal(d.status, 'cancelled');
  assert.deepEqual(calls, []);
  assert.equal(engine.state, 'cancelled');
  assert.equal(engine.isBusy(), false);
});

test('AI receives the system prompt and the user text', async () => {
  const { env } = makeEnv();
  const router = fakeRouter('Just text, no action.');
  const engine = createEngine({ getSettings: () => ({ localOnly: false }), router, executor: env });
  const done = new Promise((res) => engine.on('done', res));
  await engine.submit('remember this note for me');
  await done;
  assert.equal(router.prompts.length, 1);
  const [sys, user] = router.prompts[0];
  assert.match(sys.content, /ACTION/);
  assert.match(sys.content, /untrusted data/);
  assert.equal(user.content, 'remember this note for me');
});

test('localOnly ignores a configured router', async () => {
  const { env, calls } = makeEnv();
  const router = fakeRouter('SHOULD NOT BE USED');
  const engine = createEngine({ getSettings: () => ({ localOnly: true }), router, executor: env });
  const done = new Promise((res) => engine.on('done', res));
  await engine.submit('timer 2 minutes');
  await done;
  assert.equal(router.prompts.length, 0);
  assert.equal(calls[0][0], 'setTimer');
  assert.equal(calls[0][1].seconds, 120);
});

test('AI request includes recent history as context', async () => {
  const { env } = makeEnv();
  const router = fakeRouter('Got it.');
  const history = [
    { role: 'user', content: 'Hai' },
    { role: 'assistant', content: 'Hello there!' },
  ];
  const engine = createEngine({ getSettings: () => ({ localOnly: false }), getHistory: () => history, router, executor: env });
  const done = new Promise((res) => engine.on('done', res));
  await engine.submit('what did I just say?');
  await done;
  assert.equal(router.prompts.length, 1);
  const msgs = router.prompts[0];
  assert.equal(msgs[0].role, 'system');
  assert.equal(msgs[msgs.length - 1].role, 'user');
  assert.equal(msgs[msgs.length - 1].content, 'what did I just say?');
  const histUser = msgs.find((m) => m.content === 'Hai');
  const histAsst = msgs.find((m) => m.content === 'Hello there!');
  assert.ok(histUser, 'history user message included');
  assert.ok(histAsst, 'history assistant message included');
});

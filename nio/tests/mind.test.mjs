import test from 'node:test';
import assert from 'node:assert/strict';
import { createEngine, toolLines, buildSystemPrompt, isOpenQuestion, QA_SYSTEM_PROMPT } from '../src/core/engine.js';
import { createRouter, cleanHomeUrl } from '../src/core/router.js';
import { createThinkFilter, MIND_MODEL, MIND_MODELS, MIND_TIERS, resolveMindModel } from '../src/core/localai.js';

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
      searchNotes: ok('searchNotes'),
    },
  };
}

function fakeMind({ reply = '', fail = false } = {}) {
  const prompts = [];
  return {
    prompts,
    ready: () => true,
    async chat({ messages, onToken }) {
      prompts.push(messages);
      if (fail) throw new Error('boom');
      if (onToken) onToken(reply);
      return { text: reply };
    },
  };
}

const tick = () => new Promise((r) => setTimeout(r, 5));

test('system prompt lists all AI tools with argument hints', () => {
  const lines = toolLines();
  assert.match(lines, /note\.create \{"text"/);
  assert.match(lines, /qr\.create/);
  assert.match(lines, /random\.pick/);
  assert.doesNotMatch(lines, /clipboard\.read/); // brain-only tool
  const sys = buildSystemPrompt();
  assert.match(sys, /You are Skyfree/);
  assert.match(sys, /ACTION followed by JSON/);
});

test('Nio Mind is tried first when ready; cloud router is skipped', async () => {
  const { env, calls } = makeEnv();
  const mind = fakeMind({ reply: 'Saving that.\nACTION {"tool":"note.create","args":{"text":"from mind"}}\n' });
  let routerCalls = 0;
  const router = {
    hasProvider: () => true,
    async chat() {
      routerCalls += 1;
      throw new Error('should not be called');
    },
  };
  const engine = createEngine({ getSettings: () => ({ localOnly: false }), router, mind, executor: env });
  const events = [];
  for (const t of ['assistant', 'notice', 'action']) engine.on(t, (p) => events.push({ type: t, ...p }));
  const done = new Promise((res) => engine.on('done', res));
  await engine.submit('remember this');
  await done;
  assert.equal(routerCalls, 0);
  assert.equal(mind.prompts.length, 1);
  assert.equal(mind.prompts[0][0].role, 'system');
  assert.equal(mind.prompts[0][1].content, 'remember this');
  assert.deepEqual(calls, [['createNote', { title: '', text: 'from mind' }]]);
  const a = events.find((e) => e.type === 'assistant');
  assert.equal(a.mode, 'mind');
  assert.equal(a.provider, 'mind');
});

test('when Nio Mind fails, the cloud key is tried next', async () => {
  const { env, calls } = makeEnv();
  const mind = fakeMind({ fail: true });
  const router = {
    hasProvider: () => true,
    async chat({ onToken }) {
      onToken('ACTION {"tool":"todo.add","args":{"text":"from cloud"}}\n');
      return { provider: 'groq', model: 'm', text: '' };
    },
  };
  const engine = createEngine({ getSettings: () => ({ localOnly: false }), router, mind, executor: env });
  const notices = [];
  engine.on('notice', (p) => notices.push(p.text));
  const done = new Promise((res) => engine.on('done', res));
  await engine.submit('what should I do about cloud');
  await done;
  assert.ok(notices.some((n) => /Nio Mind failed/.test(n)));
  assert.deepEqual(calls, [['addTodo', { text: 'from cloud' }]]);
});

test('when Nio Mind fails and no key is set, Nio Brain answers', async () => {
  const { env, calls } = makeEnv();
  const mind = fakeMind({ fail: true });
  const engine = createEngine({ getSettings: () => ({ localOnly: false }), router: null, mind, executor: env });
  const notices = [];
  const assistants = [];
  engine.on('notice', (p) => notices.push(p.text));
  engine.on('assistant', (p) => assistants.push(p));
  const done = new Promise((res) => engine.on('done', res));
  await engine.submit('remember to breathe');
  await done;
  assert.ok(notices.some((n) => /Nio Mind failed/.test(n)));
  assert.equal(calls.length, 0);
  assert.equal(assistants[0].mode, 'local');
  assert.match(assistants[0].say, /simple commands/);
});

test('open questions use the plain answer prompt, not the tool prompt', async () => {
  const { env, calls } = makeEnv();
  const mind = fakeMind({ reply: 'Milo, Ash or Smokey.' });
  const engine = createEngine({ getSettings: () => ({ localOnly: false }), router: null, mind, executor: env });
  const assistants = [];
  engine.on('assistant', (p) => assistants.push(p));
  const done = new Promise((res) => engine.on('done', res));
  await engine.submit('tell me a joke');
  await done;
  assert.equal(isOpenQuestion('tell me a joke'), true);
  assert.equal(isOpenQuestion('remember this'), false);
  assert.equal(mind.prompts[0][0].content, QA_SYSTEM_PROMPT);
  assert.doesNotMatch(mind.prompts[0][0].content, /ACTION/);
  assert.equal(calls.length, 0);
  assert.equal(assistants[0].say, 'Milo, Ash or Smokey.');
  assert.equal(assistants[0].mode, 'mind');
});

test('Nio Brain known commands skip a ready Mind for speed', async () => {
  const { env, calls } = makeEnv();
  const mind = fakeMind({ reply: 'SHOULD NOT RUN' });
  const engine = createEngine({ getSettings: () => ({ localOnly: false }), router: null, mind, executor: env });
  const assistants = [];
  engine.on('assistant', (p) => assistants.push(p));
  const done = new Promise((res) => engine.on('done', res));
  await engine.submit('note: instant command');
  await done;
  assert.equal(mind.prompts.length, 0);
  assert.deepEqual(calls, [['createNote', { title: '', text: 'instant command' }]]);
  assert.equal(assistants[0].mode, 'local');
});

test('brain-only mode skips a ready mind', async () => {
  const { env, calls } = makeEnv();
  const mind = fakeMind({ reply: 'SHOULD NOT RUN' });
  const engine = createEngine({ getSettings: () => ({ localOnly: true }), router: null, mind, executor: env });
  const done = new Promise((res) => engine.on('done', res));
  await engine.submit('timer 2 minutes');
  await done;
  assert.equal(mind.prompts.length, 0);
  assert.equal(calls[0][0], 'setTimer');
});

test('think filter strips reasoning blocks from the stream, even when split', () => {
  const out = [];
  const f = createThinkFilter((s) => out.push(s));
  for (const chunk of ['<thi', 'nk>secret plan</th', 'ink>Hello ', 'world']) f.push(chunk);
  f.finish();
  assert.equal(out.join(''), 'Hello world');
  const out2 = [];
  const f2 = createThinkFilter((s) => out2.push(s));
  f2.push('Line one\nLine two');
  f2.finish();
  assert.equal(out2.join(''), 'Line one\nLine two');
});

test('mind model metadata: three open Qwen3 GGUF sizes, Max by default', () => {
  assert.deepEqual(MIND_TIERS, ['lite', 'pro', 'max']);
  assert.equal(MIND_MODEL, MIND_MODELS.max);
  assert.equal(MIND_MODEL.name, 'Qwen3-4B');
  assert.equal(MIND_MODEL.quant, 'Q4_K_M');
  assert.equal(MIND_MODEL.bytes, 2497280640);
  assert.equal(MIND_MODELS.pro.name, 'Qwen3-1.7B');
  assert.equal(MIND_MODELS.pro.bytes, 1282439264);
  assert.equal(MIND_MODELS.lite.name, 'Qwen3-0.6B');
  assert.equal(MIND_MODELS.lite.bytes, 428970080);
  for (const id of MIND_TIERS) {
    const m = MIND_MODELS[id];
    assert.equal(m.license, 'Apache-2.0');
    assert.match(m.url, /^https:\/\/huggingface\.co\/ggml-org\/Qwen3-[\d.]+B-GGUF\/resolve\/main\/.+\.gguf$/);
    assert.ok(m.nCtx >= 2048);
  }
  assert.equal(resolveMindModel('nope'), MIND_MODEL);
  assert.equal(resolveMindModel('pro'), MIND_MODELS.pro);
});

test('Nio Home: cleanHomeUrl allows https and localhost only', () => {
  assert.equal(cleanHomeUrl('http://localhost:11434/v1/'), 'http://localhost:11434/v1');
  assert.equal(cleanHomeUrl('http://127.0.0.1:1234/v1'), 'http://127.0.0.1:1234/v1');
  assert.equal(cleanHomeUrl('https://box.tail1234.ts.net/v1'), 'https://box.tail1234.ts.net/v1');
  assert.equal(cleanHomeUrl('http://192.168.1.5:11434/v1'), '');
  assert.equal(cleanHomeUrl('ftp://example.com'), '');
  assert.equal(cleanHomeUrl('https://user:pass@example.com/v1'), '');
  assert.equal(cleanHomeUrl('javascript:alert(1)'), '');
  assert.equal(cleanHomeUrl(42), '');
});

test('Nio Home router: no key needed, posts to the user server, streams SSE', async () => {
  const seen = [];
  const fetchImpl = async (url, opts) => {
    seen.push({ url, opts });
    const body = new ReadableStream({
      start(controller) {
        const enc = new TextEncoder();
        controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"Hi "}}]}\n'));
        controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"there"}}]}\n'));
        controller.enqueue(enc.encode('data: [DONE]\n'));
        controller.close();
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  const router = createRouter({
    getKeys: () => ({}),
    getModels: () => ({}),
    getOrder: () => ['home'],
    getHomeUrl: () => 'http://localhost:11434/v1',
    fetchImpl,
  });
  assert.equal(router.hasProvider(), true);
  let streamed = '';
  const res = await router.chat({ messages: [{ role: 'user', content: 'hi' }], onToken: (t) => (streamed += t) });
  assert.equal(res.provider, 'home');
  assert.equal(res.model, 'qwen3.5:4b');
  assert.equal(res.text, 'Hi there');
  assert.equal(streamed, 'Hi there');
  assert.equal(seen[0].url, 'http://localhost:11434/v1/chat/completions');
  assert.equal(seen[0].opts.headers.Authorization, 'Bearer ollama');
  const payload = JSON.parse(seen[0].opts.body);
  assert.equal(payload.stream, true);
});

test('router skips home when no URL is set', () => {
  const router = createRouter({ getKeys: () => ({}), getModels: () => ({}), getOrder: () => ['home'], getHomeUrl: () => '', getFreeLive: () => false });
  assert.equal(router.hasProvider(), false);
  return tick();
});

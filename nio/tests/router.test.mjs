import test from 'node:test';
import assert from 'node:assert/strict';
import { createSSEParser, extractDelta, streamChat, createRouter, PROVIDERS } from '../src/core/router.js';
import { createRateLimiter } from '../src/core/guards.js';

const enc = new TextEncoder();

function sseResponse(parts, { status = 200, headers = {} } = {}) {
  const stream = new ReadableStream({
    start(c) {
      for (const p of parts) c.enqueue(enc.encode(p));
      c.close();
    },
  });
  return new Response(stream, { status, headers: { 'content-type': 'text/event-stream', ...headers } });
}

function jsonResponse(obj, { status = 200 } = {}) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
}

const delta = (text) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`;

test('SSE parser handles split chunks and multi-line events', () => {
  const got = [];
  const p = createSSEParser((d) => got.push(d));
  p.push('data: a\n\ndata: b');
  p.push('c\n\ndata: d\n');
  p.flush();
  assert.deepEqual(got, ['a', 'bc', 'd']);
});

test('extractDelta reads streaming and non-streaming shapes', () => {
  assert.equal(extractDelta(JSON.stringify({ choices: [{ delta: { content: 'hi' } }] })), 'hi');
  assert.equal(extractDelta(JSON.stringify({ choices: [{ message: { content: 'full' } }] })), 'full');
  assert.equal(extractDelta('not json'), '');
  assert.equal(extractDelta('{}'), '');
});

test('streamChat streams tokens and stops at [DONE]', async () => {
  const tokens = [];
  const fetchImpl = async (url, init) => {
    assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(init.method, 'POST');
    assert.equal(init.headers.Authorization, 'Bearer test-key');
    const body = JSON.parse(init.body);
    assert.equal(body.model, 'openai/gpt-oss-20b');
    assert.equal(body.stream, true);
    return sseResponse([delta('Hel'), delta('lo'), 'data: [DONE]\n\n', delta('ignored')]);
  };
  const res = await streamChat({
    baseUrl: PROVIDERS.groq.base,
    apiKey: 'test-key',
    model: 'openai/gpt-oss-20b',
    messages: [{ role: 'user', content: 'hi' }],
    onToken: (t) => tokens.push(t),
    fetchImpl,
  });
  assert.equal(res.text, 'Hello');
  assert.deepEqual(tokens, ['Hel', 'lo']);
});

test('streamChat rejects HTTP errors with status and redacted detail', async () => {
  const fetchImpl = async () =>
    new Response('bad key gsk_abcdefghijklmnopqrstuvwxyz', { status: 401, headers: { 'content-type': 'text/plain' } });
  await assert.rejects(
    () =>
      streamChat({
        baseUrl: PROVIDERS.groq.base,
        apiKey: 'k',
        model: 'm',
        messages: [],
        fetchImpl,
      }),
    (err) => {
      assert.equal(err.status, 401);
      assert.ok(!err.detail.includes('gsk_abcdefghijklmnopqrstuvwxyz'));
      assert.match(err.detail, /\[redacted\]/);
      return true;
    }
  );
});

test('streamChat caps large responses', async () => {
  const big = delta('x'.repeat(5000));
  const parts = Array.from({ length: 80 }, () => big);
  const fetchImpl = async () => sseResponse(parts);
  await assert.rejects(
    () =>
      streamChat({
        baseUrl: 'https://x.test/v1',
        apiKey: 'k',
        model: 'm',
        messages: [],
        fetchImpl,
        maxBytes: 4096,
      }),
    /too large/
  );
});

test('streamChat handles non-stream JSON responses', async () => {
  const fetchImpl = async () => jsonResponse({ choices: [{ message: { content: 'plain answer' } }] });
  const tokens = [];
  const res = await streamChat({
    baseUrl: 'https://x.test/v1',
    apiKey: 'k',
    model: 'm',
    messages: [],
    onToken: (t) => tokens.push(t),
    fetchImpl,
  });
  assert.equal(res.text, 'plain answer');
  assert.deepEqual(tokens, ['plain answer']);
});

test('router fails over from a 429 provider to the next and cools down the first', async () => {
  let now = 1_000_000;
  const guard = createRateLimiter({ now: () => now });
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.startsWith(PROVIDERS.groq.base)) {
      return new Response('rate limited', { status: 429, headers: { 'retry-after': '90' } });
    }
    return sseResponse([delta('from gemini'), 'data: [DONE]\n\n']);
  };
  const router = createRouter({
    getKeys: () => ({ groq: 'g-key', gemini: 'gem-key' }),
    getModels: () => ({}),
    getOrder: () => ['groq', 'gemini', 'openrouter'],
    guard,
    fetchImpl,
  });
  assert.equal(router.hasProvider(), true);

  const res = await router.chat({ messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(res.provider, 'gemini');
  assert.equal(res.model, 'gemini-3.8-flash');
  assert.equal(res.text, 'from gemini');
  assert.equal(calls.length, 2);
  assert.equal(guard.check('groq').ok, false);

  // Second call must skip groq (cooling down) and go straight to gemini.
  const res2 = await router.chat({ messages: [{ role: 'user', content: 'again' }] });
  assert.equal(res2.provider, 'gemini');
  assert.equal(calls.length, 3);
  now += 120_000;
  assert.equal(guard.check('groq').ok, true);
});

test('router throws NO_PROVIDER when no key is set or all fail', async () => {
  const router = createRouter({
    getKeys: () => ({}),
    getModels: () => ({}),
    getOrder: () => ['groq'],
    guard: null,
    getFreeLive: () => false,
    fetchImpl: async () => {
      throw new Error('should not be called');
    },
  });
  assert.equal(router.hasProvider(), false);
  await assert.rejects(() => router.chat({ messages: [] }), (e) => e.code === 'NO_PROVIDER');

  const failing = createRouter({
    getKeys: () => ({ groq: 'k', openrouter: 'k2' }),
    getModels: () => ({ groq: 'custom-model' }),
    getOrder: () => ['groq', 'openrouter'],
    guard: null,
    fetchImpl: async (url) => {
      if (url.includes('openrouter')) return sseResponse([delta('ok'), 'data: [DONE]\n\n']);
      throw new TypeError('fetch failed');
    },
  });
  const res = await failing.chat({ messages: [] });
  assert.equal(res.provider, 'openrouter');
  assert.equal(res.model, 'openrouter/free');
});

test('router respects local guard limits without calling fetch', async () => {
  let now = 2_000_000;
  const guard = createRateLimiter({ limits: { groq: { perMin: 1, perDay: 5 } }, now: () => now });
  let count = 0;
  const fetchImpl = async () => {
    count++;
    return sseResponse([delta('one'), 'data: [DONE]\n\n']);
  };
  const router = createRouter({
    getKeys: () => ({ groq: 'k' }),
    getModels: () => ({}),
    getOrder: () => ['groq'],
    guard,
    getFreeLive: () => false,
    fetchImpl,
  });
  await router.chat({ messages: [] });
  await assert.rejects(() => router.chat({ messages: [] }), /per-minute guard/);
  assert.equal(count, 1);
  now += 61_000;
  const res = await router.chat({ messages: [] });
  assert.equal(res.provider, 'groq');
  assert.equal(count, 2);
});

test('router stops on an aborted signal', async () => {
  const ctl = new AbortController();
  const router = createRouter({
    getKeys: () => ({ groq: 'k', gemini: 'k2' }),
    getModels: () => ({}),
    getOrder: () => ['groq', 'gemini'],
    guard: null,
    fetchImpl: async (url, init) => {
      await new Promise((_, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    },
  });
  const p = router.chat({ messages: [], signal: ctl.signal });
  ctl.abort();
  await assert.rejects(() => p);
});

test('free live fails over flm -> pollinations -> free.ai', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url === 'https://flm.stonech.at/v1/chat/completions') {
      return new Response('nope', { status: 429 });
    }
    if (url === 'https://text.pollinations.ai/openai') {
      return new Response('bad', { status: 500 });
    }
    if (url === 'https://api.free.ai/v1/chat/completions') {
      return jsonResponse({ choices: [{ message: { content: 'hi from free.ai' } }] });
    }
    throw new Error('unexpected url ' + url);
  };
  const router = createRouter({
    getKeys: () => ({}),
    getModels: () => ({}),
    getOrder: () => [],
    guard: null,
    getFreeLive: () => true,
    fetchImpl,
  });
  assert.equal(router.hasProvider(), true);
  const res = await router.chat({ messages: [{ role: 'user', content: 'Hai' }] });
  assert.equal(res.provider, 'freeai');
  assert.equal(res.text, 'hi from free.ai');
  assert.equal(calls.length, 3);
  assert.equal(calls[0], 'https://flm.stonech.at/v1/chat/completions');
  assert.equal(calls[1], 'https://text.pollinations.ai/openai');
  assert.equal(calls[2], 'https://api.free.ai/v1/chat/completions');
});

test('free live first endpoint succeeds and short-circuits', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return jsonResponse({ choices: [{ message: { content: 'hi from flm' } }] });
  };
  const router = createRouter({
    getKeys: () => ({}),
    getModels: () => ({}),
    getOrder: () => [],
    guard: null,
    getFreeLive: () => true,
    fetchImpl,
  });
  const res = await router.chat({ messages: [{ role: 'user', content: 'Hai' }] });
  assert.equal(res.provider, 'flm');
  assert.equal(res.text, 'hi from flm');
  assert.equal(calls.length, 1);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { redact, clip, createRateLimiter } from '../src/core/guards.js';

test('redact removes common key shapes', () => {
  const out = redact('key gsk_abcdefghijklmno and AIzaSyA123456789012345678901234567890 and sk-or-v1-abcdefghijkl');
  assert.ok(!out.includes('gsk_abcdefghijklmno'));
  assert.ok(!out.includes('AIzaSyA1234567890'));
  assert.ok(!out.includes('sk-or-v1-abcdefghijkl'));
  assert.match(out, /\[redacted\]/);
  assert.equal(redact('plain text'), 'plain text');
  assert.equal(clip('abcdef', 3), 'abc…');
});

test('rate limiter enforces per-minute and per-day caps', () => {
  let now = 1_000_000;
  const limiter = createRateLimiter({
    limits: { groq: { perMin: 2, perDay: 3 } },
    now: () => now,
  });
  assert.equal(limiter.check('groq').ok, true);
  limiter.record('groq');
  limiter.record('groq');
  const blocked = limiter.check('groq');
  assert.equal(blocked.ok, false);
  assert.match(blocked.reason, /per-minute/);

  now += 61_000;
  assert.equal(limiter.check('groq').ok, true);
  limiter.record('groq');
  const daily = limiter.check('groq');
  assert.equal(daily.ok, false);
  assert.match(daily.reason, /daily/);

  now += 24 * 3600 * 1000;
  assert.equal(limiter.check('groq').ok, true);
  assert.equal(limiter.check('unknown-provider').ok, true);
});

test('fail() sets a cooldown; 429 waits longer', () => {
  let now = 5_000_000;
  const limiter = createRateLimiter({ now: () => now });
  limiter.fail('gemini', { status: 500 });
  assert.equal(limiter.check('gemini').ok, false);
  now += 20_000;
  assert.equal(limiter.check('gemini').ok, true);

  limiter.fail('groq', { status: 429, retryAfter: 120 });
  now += 60_000;
  assert.equal(limiter.check('groq').ok, false);
  now += 70_000;
  assert.equal(limiter.check('groq').ok, true);

  limiter.fail('openrouter', { status: 401 });
  now += 60_000;
  assert.equal(limiter.check('openrouter').ok, false);
  now += 4 * 60_000;
  assert.equal(limiter.check('openrouter').ok, true);
});

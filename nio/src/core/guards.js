// Guards: secret redaction, text clipping, and a client-side rate limiter.
// The rate limiter is a speed bump, not a security control: the real limit
// lives at the provider. It stops accidental bursts and marks cooldowns.

const KEY_PATTERNS = [
  /(gsk_[A-Za-z0-9]{10,})/g,
  /(AIza[0-9A-Za-z\-_]{20,})/g,
  /(sk-or-v1-[A-Za-z0-9]{10,})/g,
  /(sk-[A-Za-z0-9\-_]{20,})/g,
  /\b(Bearer\s+)[A-Za-z0-9._\-]{10,}/gi,
];

export function redact(text) {
  let s = String(text ?? '');
  for (const re of KEY_PATTERNS) s = s.replace(re, '[redacted]');
  return s;
}

export function clip(text, max = 200) {
  const s = String(text ?? '');
  return s.length > max ? s.slice(0, max) + '…' : s;
}

export const DEFAULT_LIMITS = {
  groq: { perMin: 10, perDay: 100 },
  gemini: { perMin: 10, perDay: 50 },
  openrouter: { perMin: 15, perDay: 45 },
  home: { perMin: 60, perDay: 2000 },
};

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

function memoryStore() {
  const m = new Map();
  return {
    get: (k) => (m.has(k) ? m.get(k) : null),
    set: (k, v) => m.set(k, v),
  };
}

export function createRateLimiter({ limits = DEFAULT_LIMITS, now = Date.now, store = memoryStore() } = {}) {
  const KEY = 'nio.rl.v1';

  function readAll() {
    const data = store.get(KEY);
    return data && typeof data === 'object' ? data : {};
  }
  function writeAll(data) {
    store.set(KEY, data);
  }

  function check(provider) {
    const lim = limits[provider];
    if (!lim) return { ok: true };
    const data = readAll();
    const p = data[provider] || {};
    const t = now();
    if (p.cooldownUntil && t < p.cooldownUntil) {
      return { ok: false, reason: `cooling down for ${Math.ceil((p.cooldownUntil - t) / 1000)} s` };
    }
    if (p.day && t - p.day.start < DAY && p.day.count >= lim.perDay) {
      return { ok: false, reason: `daily guard reached (${lim.perDay}/day)` };
    }
    if (p.min && t - p.min.start < MINUTE && p.min.count >= lim.perMin) {
      return { ok: false, reason: `per-minute guard reached (${lim.perMin}/min)` };
    }
    return { ok: true };
  }

  function record(provider) {
    const lim = limits[provider];
    if (!lim) return;
    const data = readAll();
    const p = data[provider] || {};
    const t = now();
    if (!p.min || t - p.min.start >= MINUTE) p.min = { start: t, count: 0 };
    if (!p.day || t - p.day.start >= DAY) p.day = { start: t, count: 0 };
    p.min.count += 1;
    p.day.count += 1;
    data[provider] = p;
    writeAll(data);
  }

  // Mark a cooldown after a provider failure. 429 waits longer.
  function fail(provider, err) {
    const data = readAll();
    const p = data[provider] || {};
    const t = now();
    const status = err && err.status;
    let wait = 15 * 1000;
    if (status === 429) wait = Math.min(15 * 60 * 1000, Math.max(30 * 1000, (Number(err.retryAfter) || 60) * 1000));
    else if (status === 401 || status === 403) wait = 5 * 60 * 1000;
    p.cooldownUntil = t + wait;
    data[provider] = p;
    writeAll(data);
  }

  function reset() {
    writeAll({});
  }

  return { check, record, fail, reset };
}

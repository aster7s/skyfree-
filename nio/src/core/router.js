// Provider router. Calls free, OpenAI-compatible chat endpoints directly from
// the browser with the user's own key (BYOK). "Nio Home" is the user's own
// model server (Ollama, LM Studio, llama.cpp, Jan) with no key. Tries
// providers in order and fails over on 429, auth errors, network errors or
// local guard limits.

import { redact } from './guards.js';

export const PROVIDERS = {
  groq: {
    label: 'Groq',
    base: 'https://api.groq.com/openai/v1',
    defaultModel: 'openai/gpt-oss-20b',
    models: ['openai/gpt-oss-20b', 'openai/gpt-oss-120b'],
    keyUrl: 'https://console.groq.com/keys',
    freeNote: 'Free plan (Dec 2026): 10 requests/min and 100 requests/day per model. No card.',
  },
  gemini: {
    label: 'Google Gemini',
    base: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-3.8-flash',
    models: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemma-4'],
    keyUrl: 'https://aistudio.google.com/apikey',
    freeNote: 'Free tier, no card. Limits are per project (about 5–15 requests/min, 20–500/day). Free prompts may train Google.',
  },
  openrouter: {
    label: 'OpenRouter',
    base: 'https://openrouter.ai/api/v1',
    defaultModel: 'openrouter/free',
    models: ['openrouter/free', 'nvidia/nemotron-3.5-super-vl:free', 'z-ai/glm-5.3:free'],
    keyUrl: 'https://openrouter.ai/settings/keys',
    freeNote: 'Free models: 20 requests/min and 50/day (1,000/day after a one-time $10 credit purchase).',
  },
  home: {
    label: 'Nio Home',
    base: '',
    defaultModel: 'qwen3.5:4b',
    models: ['qwen3.5:4b', 'qwen3.5:2b', 'qwen3.5:0.8b', 'gemma4:e2b', 'granite4.2:3b', 'llama3.2:3b'],
    keyUrl: '',
    freeNote: 'Your own model server (Ollama, LM Studio, llama.cpp or Jan) on this computer or a private tunnel. No key and no cloud.',
  },
};

export const FREE_LIVE = [
  { id: 'flm', label: 'Free live (flm)', url: 'https://flm.stonech.at/v1/chat/completions', model: 'auto', auth: 'flm_anonymous' },
  { id: 'pollinations', label: 'Free live (Pollinations)', url: 'https://text.pollinations.ai/openai', model: 'openai-fast', auth: null },
  { id: 'freeai', label: 'Free live (free.ai)', url: 'https://api.free.ai/v1/chat/completions', model: 'auto', auth: null },
];

async function callFreeLive(ep, { messages, signal, onToken = () => {}, fetchImpl = fetch, timeoutMs = 20000 }) {
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort();
  }, timeoutMs);
  const onAbort = () => ctl.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      const e = new Error('cancelled');
      e.cancelled = true;
      throw e;
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (ep.auth) headers.Authorization = `Bearer ${ep.auth}`;
    const body = { model: ep.model, messages, stream: false };
    let res;
    try {
      res = await fetchImpl(ep.url, {
        method: 'POST',
        signal: ctl.signal,
        headers,
        body: JSON.stringify(body),
      });
    } catch (err) {
      if (signal && signal.aborted) {
        const e = new Error('cancelled');
        e.cancelled = true;
        throw e;
      }
      throw new Error(timedOut ? 'request timed out' : 'network error');
    }
    if (!res || !res.ok) {
      const status = res ? res.status : 0;
      let detail = '';
      try {
        detail = (await res.text()).slice(0, 200);
      } catch {
        /* ignore */
      }
      const err = new Error(`HTTP ${status}`);
      err.status = status;
      err.detail = detail;
      throw err;
    }
    const ctype = ((res.headers && typeof res.headers.get === 'function') ? res.headers.get('content-type') : '') || '';
    const lower = String(ctype).toLowerCase();
    if (lower.includes('text/event-stream')) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let full = '';
      let buf = '';
      let done = false;
      while (!done) {
        const { value, done: readDone } = await reader.read();
        if (readDone) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).replace(/\r$/, '');
          buf = buf.slice(idx + 1);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (!data || data === '[DONE]') {
            if (data === '[DONE]') done = true;
            continue;
          }
          const delta = extractDelta(data);
          if (delta) {
            full += delta;
            onToken(delta);
          }
        }
      }
      if (!full) throw new Error('empty response');
      return full;
    }
    const data = await res.json();
    const text = (data && data.choices && data.choices[0] && ((data.choices[0].message && data.choices[0].message.content) || data.choices[0].text)) || '';
    if (typeof text !== 'string' || !text.trim()) throw new Error('empty response');
    onToken(text);
    return text;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

// Only https URLs, or http on localhost / 127.0.0.1 (which browsers treat as secure).
export function cleanHomeUrl(input) {
  if (typeof input !== 'string') return '';
  const raw = input.trim().replace(/\/+$/, '');
  if (!raw || raw.length > 300 || /[\u0000-\u0020\u007F]/.test(raw)) return '';
  let u;
  try {
    u = new URL(raw);
  } catch {
    return '';
  }
  if (u.username || u.password) return '';
  const local = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  if (u.protocol !== 'https:' && !local) return '';
  return (u.origin + u.pathname).replace(/\/+$/, '');
}

// Incremental SSE reader. Calls onData for each complete "data:" line.
export function createSSEParser(onData) {
  let buf = '';
  function handle(line) {
    const clean = line.replace(/\r$/, '');
    if (!clean || clean.startsWith(':')) return;
    if (clean.startsWith('data:')) {
      const data = clean.slice(5).trim();
      if (data) onData(data);
    }
  }
  return {
    push(chunk) {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        handle(buf.slice(0, idx));
        buf = buf.slice(idx + 1);
      }
    },
    flush() {
      if (buf) {
        handle(buf);
        buf = '';
      }
    },
  };
}

export function extractDelta(jsonText) {
  try {
    const obj = JSON.parse(jsonText);
    const choice = obj && obj.choices && obj.choices[0];
    if (!choice) return '';
    const delta = (choice.delta && choice.delta.content) || (choice.message && choice.message.content) || '';
    return typeof delta === 'string' ? delta : '';
  } catch {
    return '';
  }
}

export function buildChatBody({ model, messages, maxTokens = 700, reasoning = false, reasoningEffort = null }) {
  const body = { model, messages, stream: true, temperature: 0.2, max_tokens: maxTokens };
  if (reasoning) {
    body.reasoning_effort = typeof reasoning === 'string' ? reasoning : (reasoningEffort || 'medium');
  }
  return body;
}

export async function streamChat({
  baseUrl,
  apiKey,
  model,
  messages,
  signal,
  onToken = () => {},
  fetchImpl = fetch,
  maxBytes = 262144,
  maxTokens = 700,
  timeoutMs = 30000,
  reasoning = false,
  reasoningEffort = null,
}) {
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort();
  }, timeoutMs);
  const onAbort = () => ctl.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      const e = new Error('cancelled');
      e.cancelled = true;
      throw e;
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    let res;
    try {
      res = await fetchImpl(baseUrl + '/chat/completions', {
        method: 'POST',
        signal: ctl.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify(buildChatBody({ model, messages, maxTokens, reasoning, reasoningEffort })),
      });
    } catch (err) {
      if (signal && signal.aborted) {
        const e = new Error('cancelled');
        e.cancelled = true;
        throw e;
      }
      throw new Error(timedOut ? 'request timed out' : 'network error (offline or CORS blocked)');
    }
    if (!res.ok) {
      let detail = '';
      try {
        detail = (await res.text()).slice(0, 400);
      } catch {
        /* ignore */
      }
      const headers = res.headers && typeof res.headers.get === 'function' ? res.headers : null;
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      err.retryAfter = headers ? Number(headers.get('retry-after')) || 0 : 0;
      err.detail = redact(detail);
      throw err;
    }
    const ctype = ((res.headers && res.headers.get && res.headers.get('content-type')) || '').toLowerCase();
    if (ctype.includes('application/json')) {
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content || '';
      if (text) onToken(text);
      return { text };
    }
    if (!res.body) throw new Error('empty response body');

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let full = '';
    let bytes = 0;
    let done = false;
    const parser = createSSEParser((data) => {
      if (data === '[DONE]') {
        done = true;
        return;
      }
      const delta = extractDelta(data);
      if (delta) {
        full += delta;
        onToken(delta);
      }
    });
    while (!done) {
      const { value, done: readDone } = await reader.read();
      if (readDone) break;
      bytes += value.byteLength || value.length || 0;
      if (bytes > maxBytes) throw new Error('response too large');
      parser.push(decoder.decode(value, { stream: true }));
      if (done) break;
    }
    parser.push(decoder.decode());
    if (!done) parser.flush();
    try {
      await reader.cancel();
    } catch {
      /* already closed */
    }
    if (signal && signal.aborted) {
      const e = new Error('cancelled');
      e.cancelled = true;
      throw e;
    }
    return { text: full };
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

export function createRouter({ getKeys, getModels, getOrder, getHomeUrl = () => '', guard, fetchImpl = fetch, getFreeLive = () => true }) {
  function hasProvider() {
    if (getFreeLive()) return true;
    if (cleanHomeUrl(getHomeUrl())) return true;
    const keys = getKeys() || {};
    return (getOrder() || []).some((pid) => PROVIDERS[pid] && typeof keys[pid] === 'string' && keys[pid].trim());
  }

  async function chat({ messages, signal, onToken = () => {}, reasoning = false }) {
    const keys = getKeys() || {};
    const models = getModels() || {};
    const order = (getOrder() || []).filter((pid) => PROVIDERS[pid]);
    const errors = [];

    for (const pid of order) {
      const info = PROVIDERS[pid];
      const isHome = pid === 'home';
      const base = isHome ? cleanHomeUrl(getHomeUrl()) : info.base;
      if (!base) continue;
      const key = isHome ? 'ollama' : (keys[pid] || '').trim();
      if (!key) continue;
      if (guard) {
        const g = guard.check(pid);
        if (!g.ok) {
          errors.push(`${info.label}: ${g.reason}`);
          continue;
        }
      }
      const model = String(models[pid] || info.defaultModel).trim() || info.defaultModel;
      try {
        if (guard) guard.record(pid);
        const res = await streamChat({
          baseUrl: base,
          apiKey: key,
          model,
          messages,
          signal,
          onToken,
          fetchImpl,
          reasoning,
        });
        return { provider: pid, model, text: res.text };
      } catch (err) {
        if (signal && signal.aborted) throw err;
        if (guard) guard.fail(pid, err);
        const detail = err && err.detail ? ` — ${clipDetail(err.detail)}` : '';
        errors.push(`${info.label}: ${err && err.message ? err.message : 'failed'}${detail}`);
      }
    }

    if (getFreeLive()) {
      // Try each free service; retry the whole chain once if all fail.
      for (let attempt = 0; attempt < 2; attempt++) {
        for (const ep of FREE_LIVE) {
          try {
            if (guard) {
              const g = guard.check(ep.id);
              if (!g.ok) {
                errors.push(`${ep.label}: ${g.reason}`);
                continue;
              }
            }
            if (guard) guard.record(ep.id);
            const text = await callFreeLive(ep, { messages, signal, onToken, fetchImpl, timeoutMs: 20000 });
            if (text) return { provider: ep.id, model: ep.model, text };
          } catch (err) {
            if (signal && signal.aborted) throw err;
            if (guard) guard.fail(ep.id, err);
            const detail = err && err.detail ? ` — ${clipDetail(err.detail)}` : '';
            errors.push(`${ep.label}: ${err && err.message ? err.message : 'failed'}${detail}`);
          }
        }
        // If at least one endpoint returned text we would have returned; reaching here means all failed.
        if (attempt === 0) {
          // quiet retry once
        }
      }
    }

    const e = new Error(errors.length ? errors.join(' | ') : 'No AI key set');
    e.code = 'NO_PROVIDER';
    throw e;
  }

  return { hasProvider, chat };
}

function clipDetail(s) {
  return String(s).replace(/\s+/g, ' ').slice(0, 100);
}

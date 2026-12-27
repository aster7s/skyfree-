// Nio Mind: your own AI that runs on this device.
// It uses wllama 4.0 (llama.cpp compiled to WebAssembly, vendored in
// vendor/wllama) with the open Qwen3 models (Apache-2.0). Three sizes:
//   lite  Qwen3-0.6B  Q4_0     429 MB
//   pro   Qwen3-1.7B  Q4_K_M    1.28 GB
//   max   Qwen3-4B    Q4_K_M    2.50 GB (default: the strongest that fits a phone)
// The model is downloaded once from Hugging Face and kept in the browser
// cache (OPFS). No API key, no account, no server of ours. Inference is local.
// If WebAssembly or storage is missing, the app stays on Nio Brain.

const WLLAMA_JS = new URL('../../vendor/wllama/wllama.js', import.meta.url).href;
const WLLAMA_WASM = new URL('../../vendor/wllama/wllama.wasm', import.meta.url).href;
const HF = 'https://huggingface.co/ggml-org';

export const MIND_TIERS = ['lite', 'pro', 'max'];
export const DEFAULT_MIND_TIER = 'max';
export const MIND_MODELS = {
  lite: {
    id: 'lite',
    label: 'Lite',
    name: 'Qwen3-0.6B',
    quant: 'Q4_0',
    bytes: 428970080,
    nCtx: 2048,
    license: 'Apache-2.0',
    note: 'Smallest and fastest. Light phones with 4 GB RAM.',
    url: `${HF}/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q4_0.gguf`,
  },
  pro: {
    id: 'pro',
    label: 'Pro',
    name: 'Qwen3-1.7B',
    quant: 'Q4_K_M',
    bytes: 1282439264,
    nCtx: 3072,
    license: 'Apache-2.0',
    note: 'Good balance. Phones with 6 GB RAM.',
    url: `${HF}/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q4_K_M.gguf`,
  },
  max: {
    id: 'max',
    label: 'Max',
    name: 'Qwen3-4B',
    quant: 'Q4_K_M',
    bytes: 2497280640,
    nCtx: 2048,
    license: 'Apache-2.0',
    note: 'The strongest size for a phone. Phones with 8 GB RAM or more. Slower.',
    url: `${HF}/Qwen3-4B-GGUF/resolve/main/Qwen3-4B-Q4_K_M.gguf`,
  },
};
export const MIND_MODEL = MIND_MODELS[DEFAULT_MIND_TIER];

export function resolveMindModel(tier) {
  return MIND_MODELS[tier] || MIND_MODEL;
}

export function mindSupported() {
  return typeof WebAssembly === 'object' && typeof Blob === 'function' && typeof Worker === 'function';
}

// Remove Qwen3 reasoning blocks from the token stream before the parser sees
// them. The tags are built from parts so nothing strips them by accident.
export const THINK_OPEN = '<' + 'think' + '>';
export const THINK_CLOSE = '<' + '/' + 'think' + '>';

export function createThinkFilter(onText) {
  let buf = '';
  let inThink = false;
  let passed = 0;
  function emit(s) {
    if (!s) return;
    passed += s.length;
    onText(s);
  }
  return {
    push(chunk) {
      buf += chunk;
      for (;;) {
        if (inThink) {
          const end = buf.indexOf(THINK_CLOSE);
          if (end === -1) {
            // Keep a small tail in case the tag is split across chunks.
            if (buf.length > 8) buf = buf.slice(-8);
            return;
          }
          buf = buf.slice(end + THINK_CLOSE.length).replace(/^\s+/, '');
          inThink = false;
          continue;
        }
        const start = buf.indexOf(THINK_OPEN);
        if (start === -1) {
          // Hold back a tail that could be a partial " thinking" tag.
          const hold = Math.max(0, buf.length - (THINK_OPEN.length - 1));
          emit(buf.slice(0, hold));
          buf = buf.slice(hold);
          return;
        }
        emit(buf.slice(0, start));
        buf = buf.slice(start + THINK_OPEN.length);
        inThink = true;
      }
    },
    finish() {
      if (!inThink && buf) emit(buf);
      buf = '';
      return passed;
    },
  };
}

export function stripThink(text) {
  const cut = (s) => {
    let out = s;
    for (;;) {
      const a = out.indexOf(THINK_OPEN);
      if (a === -1) return out;
      const b = out.indexOf(THINK_CLOSE, a + THINK_OPEN.length);
      if (b === -1) return out.slice(0, a);
      out = out.slice(0, a) + out.slice(b + THINK_CLOSE.length);
    }
  };
  return cut(String(text ?? ''));
}

export function extractThink(text) {
  const s = String(text ?? '');
  const out = [];
  let i = 0;
  for (;;) {
    const a = s.indexOf(THINK_OPEN, i);
    if (a === -1) break;
    const b = s.indexOf(THINK_CLOSE, a + THINK_OPEN.length);
    if (b === -1) break;
    out.push(s.slice(a + THINK_OPEN.length, b).trim());
    i = b + THINK_CLOSE.length;
  }
  return out.join('\n\n').trim();
}

export function createMind({ model = DEFAULT_MIND_TIER, onProgress = () => {}, onStatus = () => {}, fetchImpl = fetch } = {}) {
  let status = 'idle'; // idle | loading | ready | error
  let tier = MIND_MODELS[model] ? model : DEFAULT_MIND_TIER;
  let loadedModel = null;
  let wllama = null;
  let loading = null;
  let lastError = '';

  function setModel(next) {
    if (status === 'loading' || status === 'ready') return false;
    if (!MIND_MODELS[next] || next === tier) return true;
    tier = next;
    lastError = '';
    setStatus('idle');
    return true;
  }

  function setStatus(next) {
    status = next;
    onStatus(next, { error: lastError });
  }

  async function load() {
    if (wllama) return wllama;
    if (loading) return loading;
    if (!mindSupported()) {
      lastError = 'This browser cannot run the on-device mind.';
      setStatus('error');
      throw new Error(lastError);
    }
    setStatus('loading');
    onProgress({ phase: 'engine', loaded: 0, total: 0, percent: 0 });
    loading = (async () => {
      try {
        const mdl = resolveMindModel(tier);
        const mod = await import(/* @vite-ignore */ WLLAMA_JS);
        const Wllama = mod.Wllama || (mod.default && mod.default.Wllama);
        if (typeof Wllama !== 'function') throw new Error('Nio Mind engine did not load.');
        const quiet = { debug() {}, log() {}, warn() {}, error() {} };
        const w = new Wllama({ default: WLLAMA_WASM }, { logger: quiet });
        const threads = Math.min(4, Math.max(1, (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2));
        let lastSent = 0;
        await w.loadModelFromUrl(mdl.url, {
          n_ctx: mdl.nCtx,
          n_threads: threads,
          // CPU (WASM SIMD) is the safe default. Some phone GPUs and software
          // WebGPU adapters abort inside ggml-webgpu, so do not offload there.
          n_gpu_layers: 0,
          useCache: true,
          progressCallback: ({ loaded = 0, total = 0 }) => {
            const now = Date.now();
            if (now - lastSent < 200 && loaded < total) return;
            lastSent = now;
            onProgress({
              phase: 'download',
              loaded,
              total: total || mdl.bytes,
              percent: total ? Math.min(100, Math.round((loaded / total) * 100)) : 0,
              model: mdl,
            });
          },
        });
        wllama = w;
        loadedModel = mdl;
        lastError = '';
        onProgress({ phase: 'ready', loaded: mdl.bytes, total: mdl.bytes, percent: 100, model: mdl });
        setStatus('ready');
        return w;
      } catch (err) {
        lastError = shortError(err);
        wllama = null;
        loadedModel = null;
        loading = null;
        setStatus('error');
        throw err;
      }
    })();
    return loading;
  }

  async function chat({ messages, signal, onToken = () => {}, maxTokens = 260, thinking = false }) {
    const w = await load();
    const tuned = thinking
      ? messages
      : messages.map((m, i) =>
          i === 0 && m.role === 'system' ? { ...m, content: '/no_think\n' + m.content } : m
        );
    const options = {
      messages: tuned,
      max_tokens: maxTokens,
      temperature: 0.1,
      top_p: 0.85,
      chat_template_kwargs: { enable_thinking: !!thinking },
    };
    if (signal) {
      if (signal.aborted) {
        const e = new Error('cancelled');
        e.cancelled = true;
        throw e;
      }
      signal.addEventListener(
        'abort',
        () => {
          try {
            if (typeof w.abort === 'function') w.abort();
          } catch {
            /* ignore */
          }
        },
        { once: true }
      );
    }
    try {
      const res = await w.createChatCompletion(options);
      const raw =
        (res && res.choices && res.choices[0] && res.choices[0].message && res.choices[0].message.content) || '';
      const thinkingText = extractThink(raw).trim();
      const text = stripThink(raw).trim();
      if (text) onToken(text);
      return { text, thinking: thinkingText, model: (loadedModel && loadedModel.name) || resolveMindModel(tier).name };
    } catch (err) {
      if (signal && signal.aborted) {
        const e = new Error('cancelled');
        e.cancelled = true;
        throw e;
      }
      throw err;
    }
  }

  return {
    load,
    chat,
    setModel,
    ready: () => status === 'ready' && !!wllama,
    status: () => status,
    error: () => lastError,
    model: () => loadedModel || resolveMindModel(tier),
    tier: () => tier,
    async unload() {
      const w = wllama;
      wllama = null;
      loading = null;
      loadedModel = null;
      lastError = '';
      setStatus('idle');
      try {
        if (w && typeof w.exit === 'function') await w.exit();
      } catch {
        /* ignore */
      }
    },
  };
}

function shortError(err) {
  const msg = String((err && err.message) || err || 'failed');
  if (/no space|quota|StorageFull|FileSystemSyncAccessHandle/i.test(msg)) return 'This device has no free storage for this model. Free some space, or pick a smaller size in Settings.';
  if (/memory|alloc|OOM|out of bounds|range ?error/i.test(msg)) return 'This device ran out of memory for the model. Pick a smaller size in Settings, close other tabs and try again.';
  if (/fetch|network|Failed to fetch|load/i.test(msg)) return 'The model download was blocked. Check your connection and try again.';
  return msg.slice(0, 160);
}

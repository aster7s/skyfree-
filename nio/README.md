# Skyfree

**Say it, it is done.**

Live: https://skyfree-fresh-kpm02v.freebuff.site (fresh URL, no old cache). A private phone agent with its own on-device AI,
137 tools and a luxury-grade design. No account. No ads. No server
of ours. Free.

Skyfree is the upgrade of FreeDive. It keeps the phone-agent core and adds
**Nio Mind**: an open AI model that runs in the browser on this device.

> Honest scope: a PWA cannot tap other apps, read the screen, or run while the
> phone is locked. Nio acts in its own Vault and hands off to the system for
> links, calls, email, texts, WhatsApp and sharing. See
> [docs/BLUEPRINT.md](docs/BLUEPRINT.md) for the research waves, the parity
> matrix and the open unknowns.

## Three brains, one voice

Nio picks the brain for each message, best first:

| Brain | What it is | Needs | Runs when |
| --- | --- | --- | --- |
| **Nio Brain** | Built-in rule planner (no AI) | Nothing | Always. It is the safety net. |
| **Nio Mind** | Qwen3 on device: **Max** Qwen3-4B (2.5 GB, default), **Pro** Qwen3-1.7B (1.28 GB), **Lite** Qwen3-0.6B (429 MB); GGUF, Apache-2.0; wllama 4.0 (MIT, WebAssembly) | One download from Hugging Face, kept in the browser cache (OPFS) | Settings → power size → **Load Nio Mind** (or "Load when Nio starts") |
| **Nio Home** | Your own Ollama or LM Studio server on your Wi-Fi or LAN | The URL (no key) | Settings → Home AI URL |
| **Cloud (BYOK)** | Groq, Gemini or OpenRouter | A free key | Settings → Keys |

How a message is routed:

1. If **Nio Brain** knows the command (notes, lists, timers, reminders, math,
   conversions, QR, passwords, hash, base64, UUID, search, open, call, mail,
   SMS, WhatsApp, map, calendar, speak, and more), it runs at once. No model,
   no wait.
2. Otherwise **Nio Mind** answers, if it is loaded. Open questions and
   creative asks use a plain answer prompt; other asks use the tool prompt.
3. Otherwise **Nio Home**, then the cloud provider, in order.
4. If the AI fails or gives nothing, **Nio Brain** answers.

A **Local only** switch stops all network AI calls.

## Nio Mind: your own AI, on your phone

Three power sizes, same engine and same rules. Pick one in Settings:

| Size | Model | Quant | Download | Context | Good for |
| --- | --- | --- | --- | --- | --- |
| **Lite** | Qwen3-0.6B | Q4_0 | 428,970,080 bytes (429 MB) | 2048 | Light phones, 4 GB RAM |
| **Pro** | Qwen3-1.7B | Q4_K_M | 1,282,439,264 bytes (1.28 GB) | 3072 | Phones with 6 GB RAM |
| **Max** (default) | Qwen3-4B | Q4_K_M | 2,497,280,640 bytes (2.50 GB) | 2048 | The strongest size for a phone. 8 GB RAM or more. |

All three are Apache-2.0, from `ggml-org/Qwen3-*-GGUF` on Hugging Face.
Max is the ceiling for a phone browser today: 8B and larger need 5 GB or more
just for the weights and are too slow to be useful on a phone.

- Engine: **wllama 4.0** (MIT), vendored in `vendor/wllama/`. It runs
  llama.cpp as WebAssembly in a worker inside the page. No server, no key,
  no account. Prompts never leave the device.
- It runs on the **CPU** (WebAssembly SIMD). GPU offload is off on purpose:
  in our test browser the WebGPU backend aborted (`ggml-webgpu`
  `workgroup_size` error). On many phones WebGPU is absent anyway.
- The model file is downloaded once and kept in the site's origin-private
  file system. Later loads come from the cache (about 7 seconds for Lite in
  our test). Each size has its own cache entry; switching size loads that file.
- Settings show the size buttons (Lite / Pro / Max), the engine state, a
  progress bar and a status line.

**Speed and quality, honestly:** Lite (0.6B) was tested in the browser after
the size upgrade: a first load with download worked, a cached load took about
7 s, and one short answer took about 10–30 s. Pro and Max were not loaded in
the test VM: its cloud browser refused writes past about 640 MB of cache
("No space available"), so the 1.28 GB and 2.5 GB downloads stopped there.
They use the same wllama code path as Lite. Max is a much stronger model than
Lite: the same Qwen3 family at 4B gives fuller, more correct answers. It is
also 2–4× slower per word on CPU. If Max runs out of memory or storage, Nio
says so; pick Pro or Lite. Phone speed was not measured.

**Battery and data:** load it when you need it. The model stays in memory
until you unload it or close the page.

## Native Android app (more power)

The web app above cannot listen in the background or launch other apps.
For that power, see `../skyfree-android/`: a native Android app that wraps
this web app and adds a background listening service, voice replies, and
app launching by voice. Build it in Android Studio (free).

## Run it locally

```bash
# from the repo root
python3 -m http.server 8080 --bind 0.0.0.0 --directory nio
# open http://localhost:8080
```

There is no build step and no dependency install. Everything is plain
ES modules, HTML and CSS.

## Run the tests

```bash
cd nio
npm test        # or: node --test tests/*.test.mjs
```

**87 tests** cover the action-line parser, tool validation and URL safety,
the offline planner, the 50 tools (math, units, FX, ICS, QR payloads,
passwords, hash, base64, UUID, random pick, text stats, JSON), the task
state machine, rate guards, the provider router (failover, caps, SSE, Home
URL cleaning), the engine (Brain-first routing, Mind-first fallback, plain
answer prompt for questions, confirmation, injection, cancel), Nio Mind
(think filter, model facts, prompt), and the vault (caps, export, import).

Regenerate the icons (no image libraries needed):

```bash
python3 icons/gen_icons.py
```

## Use it on your phone

1. Open the app over HTTPS (any free host below, or a tunnel to your laptop).
2. **iPhone:** Safari → Share → Add to Home Screen. It opens as a web app by
   default on iOS 26+.
3. **Android:** Chrome menu → Install app (or Add to Home screen).
4. Tap the mic and speak, or type. Tap **Stop** to cancel. Esc twice also
   stops.
5. For Nio Mind: Settings → **Load Nio Mind** (use Wi-Fi for the download).
6. For AI answers with a key: Settings → paste a free key → Save.

## Get a free key (December 2026 status)

| Provider | Free limits (per vendor docs, Dec 2026) | Card | Notes |
| --- | --- | --- | --- |
| Groq | 10 req/min, 100 req/day, 8K tokens/min per model (`openai/gpt-oss-20b`, `openai/gpt-oss-120b`) | No | Cut from 30/min on 14 Dec 2026. CORS reported both ways; Nio fails over if blocked. |
| Google Gemini | Free tier, limits per project (about 5–15 req/min, 20–500 req/day; not published per model) | No | Free prompts may train Google (not in EEA/UK/CH). |
| OpenRouter | 20 req/min, 50 req/day on `:free` models; 1,000/day after a one-time $10 credit purchase | No | Free model list changes; edit the model field if needed. |

Keys live in this browser only (`localStorage`, not in the service worker
cache) and are sent only to `api.groq.com`, `generativelanguage.googleapis.com`
or `openrouter.ai`. They are excluded from backups. Use a dedicated key with a
spending limit and rotate it if you share the device.

## Nio Home (your own server)

If you run Ollama or LM Studio on your computer, put its URL in Settings →
Home AI URL (for example `http://192.168.1.20:11434`). Nio calls the
OpenAI-compatible `/v1/chat/completions` endpoint on that address, with no
key. The CSP allows `localhost` and `127.0.0.1`; for a LAN address add it to
`connect-src` in `index.html` and `_headers`. If the request fails, Nio moves
on to the next brain.

## What it can do: 137 tools

| Group | Tools |
| --- | --- |
| Notes and lists | `note.create`, `note.search`, `todo.add` |
| Time | `timer.set`, `reminder.set`, `date.calc` |
| Phone hand-offs | `clipboard.copy`, `clipboard.read`, `share.text`, `open.url`, `search.web`, `draft.email`, `draft.sms`, `call.dial`, `maps.search`, `whatsapp.message`, `calendar.event` |
| Lookups | `fx.convert`, `wiki.lookup` |
| Numbers and text | `calc.eval`, `convert.unit`, `text.stats`, `json.format`, `password.generate`, `hash.text`, `base64`, `uuid.generate`, `random.pick` |
| Media and voice | `qr.create`, `speak.text` |

Risk levels:

- **Low** (run at once): notes, lists, timers, reminders, search, lookups,
  math, units, text tools, QR, passwords, hash, base64, UUID, random, speak,
  clipboard read (only from Nio Brain, never from a model).
- **Confirm** (bottom sheet with the exact payload, one tap to allow): open
  link, email, SMS, call, WhatsApp, map, calendar, share, clipboard copy.

## Design: Ink & Champagne, Ivory & Brass

- Two themes: **Ink & Champagne** (dark: ink `#0B0A09`, champagne gold
  `#C8A96A`) and **Ivory & Brass** (light: ivory `#F4EFE4`, brass). Switch in
  Settings or from the mode chip.
- Type: **Marcellus** for display (self-hosted), **Inter** 300/400/500 for
  text, **IBM Plex Mono** for labels and numbers. All fonts are local
  `.woff2` files; no CDN, no tracking.
- Hairline rules, wide letter-spaced labels, restrained gold, a paper grain
  overlay, and a new gold **N** mark and icon set.
- Five tabs: **Dive** (the feed), **Tools**, **Vault**, **History**,
  **Settings**.

## Known limits (read this)

- **No cross-app control.** Nio cannot tap in other apps or read your screen.
- **Nio Mind is slow on a phone, and even Max is not ChatGPT.** Qwen3-4B
  is strong for its size, but it can be wrong or odd. Phone speed and memory
  were not measured; Pro and Max were not tried on a phone.
- **The first Nio Mind download needs Wi-Fi.** Max is 2.5 GB and needs a
  phone with 8 GB RAM or more. If the download is blocked, or the phone runs
  out of memory or storage, Nio says so; pick Pro or Lite, or keep using Nio
  Brain. Max and Pro were not loaded in our test browser (it had no room for
  more than about 640 MB of cache).
- **WebGPU is off.** CPU WebAssembly only. Some older phones may run it at
  less than one word per second.
- **Voice input depends on the browser.** Chrome Android uses Google's online
  speech service; Safari/iOS has quirks in installed web apps. Typing always
  works.
- **Reminders fire only while the app is running.**
- **Free-tier numbers are a snapshot (Dec 2026).** They change without notice.
- **Skydive** is OpenAI's product name; Nio is not affiliated with OpenAI.
- **Nio Home needs a LAN URL in the CSP.** See above.
- **The tester browser was Chromium on Windows (cloud VM).** iOS Safari was
  not tested for Nio 1.1.

## Deploy for free

**Cloudflare Pages (recommended)**

```bash
npx wrangler pages deploy nio --project-name nio
```

Static requests are free with no bandwidth cap, custom domains and HTTPS are
free, and the `_headers` file applies the strict CSP and security headers.

**GitHub Pages, Netlify Drop, Vercel Hobby** also work as static hosts. Read
their current free-tier terms before you pick. HTTPS is required for the
service worker, the install prompt and Nio Mind's cache.

## Project layout

```
nio/
  index.html            app shell, CSP meta tag
  app.css               Ink & Champagne / Ivory & Brass themes
  app.js                UI controller: voice, feed, tools, vault, history, settings, Nio Mind UI
  manifest.webmanifest  PWA manifest (192/512/maskable icons)
  sw.js                 offline app-shell cache (same-origin GET only)
  _headers              CSP + security headers for Cloudflare Pages/Netlify
  icons/                gold N icons + generator script
  fonts/                Marcellus, Inter, IBM Plex Mono (woff2)
  vendor/wllama/        wllama 4.0 (MIT) engine + wasm
  vendor/qrcode/        qrcode.js (MIT)
  src/core/
    protocol.js         ACTION-line streaming parser
    actions.js          30-tool registry, validators, mailto/sms builders
    toolkit.js          math, units, FX, ICS, QR payloads, password, hash, base64, UUID, random, JSON, dates
    planner.js          Nio Brain: offline rule planner
    localai.js          Nio Mind: wllama engine, model facts, think filter
    engine.js           task engine: Brain-first, Mind, Home, cloud, confirm, events
    state.js            task state machine
    router.js           provider router (cloud + Home), SSE, failover
    guards.js           key redaction, client rate limiter
    vault.js            pure data ops: notes, todos, timers, sessions, settings, backup
    store.js            IndexedDB persistence with localStorage fallback
  tests/                node:test suites (87 tests)
  docs/BLUEPRINT.md     research, architecture, design, parity matrix, spec, audit
  docs/shot-*.png       screenshots
```

## Licences and credits

- Nio code: this project.
- **Qwen3** models (0.6B, 1.7B, 4B): Apache-2.0 (Alibaba Qwen team).
- **wllama 4.0**: MIT (Ing. Luca Segato / contributors), built on **llama.cpp**
  (MIT, ggml-org).
- **qrcode.js**: MIT (davidshimjs).
- Fonts: Marcellus (SIL OFL), Inter (SIL OFL), IBM Plex Mono (SIL OFL).

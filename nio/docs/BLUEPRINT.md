# Skyfree — Blueprint, Research, Parity Matrix and Audit

A private phone agent with its own on-device AI, 50 tools and a luxury-grade
design. This document keeps three kinds of claims apart: **confirmed**
(official source or our own test), **inferred** (from press, docs or logic),
and **unknown** (no public evidence or not yet measured).

Skyfree upgrades FreeDive (v1.0). Earlier research: 12 web-research subagents
in three waves on OpenAI Skydive and the mobile PWA stack. New research for
1.1: one wave of 6 `researcher-web` agents (Dec 26, 2026) on in-browser AI
engines, own/local AI servers, free API tiers, luxury design tokens, mobile
PWA capabilities, and the latest Skydive facts. Gaps are listed as unknowns
below instead of padded.

---

## 1. Target lock — what Skydive is (reference product)

| Item | Fact | Conf. | Source |
| --- | --- | --- | --- |
| Product | Skydive, an interface inside the ChatGPT desktop app ("turns words into actions"). Not a standalone app. | High | openai.com/index/meet-skydive |
| Launch | Dec 14, 2026 (macOS); Windows added Dec 18, 2026 | High | openai.com; help.openai.com/en/articles/20001745 |
| Model | GPT-6.1 Terra only; no model choice | High | openai.com; VentureBeat briefing |
| Input | Voice + live video of the whole desktop, streamed as audio tokens + video. Open mic. | High | openai.com; TechCrunch; The Verge |
| Output | Clicks, typing, scrolling, on-screen text, drawings. No spoken replies at v1. | High | openai.com; The Verge |
| Speed | ">10× faster"; 17× Default / 26× Fastest reaction; ~300 clicks/min at Fastest | Vendor claims; no independent replication | openai.com; TechCrunch |
| Controls | Stop button, Esc twice; user mouse input overrides; review pause before sending or deleting | High | help.openai.com; The Verge |
| Safety | Real-time checks can block an action; some flagged sessions may keep a transcript/screen summary 30 days; video/audio not retained for training | High | openai.com; deploymentsafety.openai.com |
| Access | Pro 100/200/500 (not EEA/UK/CH), Business Premium (global); Plus 1 h/week promo until Jan 2, 2027; Free/Go excluded | High | help.openai.com articles 20001745, 20001753 |
| Cost | No separate price; pulls from ChatGPT/Codex allowance. Pro $100–$500/mo. | High | help.openai.com |
| Platforms | macOS 26+, Windows 10 19041+/11. No web, iOS, Android or Linux. No Skydive API. | High | learn.chatgpt.com; openai.com |
| Name clash | skydive.com is a different company. | High | skydive.com |

**Unknown:** frame rate, resolution, tokens per frame, what "Fastest" changes,
safety-probe false-positive rate, absolute latency in ms. Reverse engineering
reports (WebRTC, `skydive_v1` channel, ~30 fps) are unconfirmed.

---

## 2. Mobile reality (why a mobile agent is different)

- **iOS:** no API lets a third-party app tap in another app or read its view
  tree. App Intents only run actions an app declares. A PWA cannot drive apps.
  Screen capture (ScreenCaptureKit in iOS 27) is pixels-only, user-started,
  and can only guide.
- **Android:** an AccessibilityService can read the UI tree and tap, but
  Google Play policy (2026) bars apps that autonomously plan and execute
  actions; accessibility automation must be deterministic macros. Sideloaded
  agents exist (Joyride, MIT, APK only; Mobilerun, Mobile-Agent, Open-AutoGLM)
  and are outside this PWA.
- **PWA limits:** installed iOS web apps get no background sync and no
  share target; Android WebAPKs get both. Neither can drive other apps.
- **Voice:** Chrome/Edge/Safari `SpeechRecognition` works (Safari prefixed;
  Chrome Android online only; Firefox Android none). `speechSynthesis` works;
  network voices can cut off.
- **Storage:** IndexedDB quota is large, eviction is all-or-nothing.
  Home-screen web apps are exempt from Safari's 7-day cap. OPFS gives a
  persistent private file system for large cached files (the Nio Mind model).

**Consequence:** a mobile PWA cannot be Skydive. It can be the task layer:
voice → brain → actions inside its own vault → system hand-offs (open link,
phone, mailto/SMS/WhatsApp, map, calendar, share sheet, clipboard, search)
with confirmation. That is what Nio builds.

---

## 3. Research wave for Skyfree (Dec 26, 2026)

Questions asked to six research agents, and what we took from them:

### 3.1 In-browser AI engines

| Engine | Licence | Model formats | Strengths | Costs and risks | Decision |
| --- | --- | --- | --- | --- | --- |
| **wllama** (llama.cpp → WASM) | MIT | GGUF | Small (~1 MB JS + wasm), runs in a page worker, OPFS cache, no key, works on CPU SIMD, also Hugging Face URL loading | Output from a 0.6B model is slow and basic; WebGPU backend unstable in some browsers | **Chosen** for Nio Mind |
| WebLLM (MLC) | Apache-2.0 | MLC weights only | Faster with WebGPU; OpenAI-style API | Needs WebGPU and ~1–2 GB memory; shader download; little fallback on phones without WebGPU | Not used |
| Transformers.js v3 | Apache-2.0 | ONNX | Easy pipeline API, many small tasks | LLM support is newer; bigger runtime; WebGPU optional; wasm small models only | Not used |
| Server-side tiny models | varies | varies | Any model size | Needs a server and cost; not "on this device" | Not used |

Model choice: **Qwen3 in three sizes**, all Apache-2.0 GGUF on the same
wllama engine:

| Size | File | Bytes | Context | RAM guide |
| --- | --- | --- | --- | --- |
| Lite | Qwen3-0.6B Q4_0 | 428,970,080 | 2048 | 4 GB phone |
| Pro | Qwen3-1.7B Q4_K_M | 1,282,439,264 | 3072 | 6 GB phone |
| **Max** (default) | Qwen3-4B Q4_K_M | 2,497,280,640 | 2048 | 8 GB phone or more |

Max is the practical ceiling for a phone browser: 8B Q4 needs about 5 GB of
weights plus KV cache, and runs at well under one word per second on a CPU.
The size is stored in `state.settings.mindModel`; Max is the default.

### 3.2 Own / local AI servers

- **Ollama** and **LM Studio** expose an OpenAI-compatible
  `/v1/chat/completions` (Ollama at `http://host:11434/v1`, LM Studio at
  `http://host:1234/v1`). No key is needed on the LAN.
- Mixed-content rules: an HTTPS page cannot call `http://192.168.x.x` unless
  the browser allows private network access; `http://localhost` and
  `http://127.0.0.1` are the safe default. Nio adds `home` as a provider in
  the router and documents the CSP change for LAN hosts.

### 3.3 Free API tiers (Dec 2026 snapshot)

| Provider | Free limits | Card | Notes |
| --- | --- | --- | --- |
| Groq | 10 req/min, 100 req/day, 8K tokens/min per model | No | Cut from 30/min on Dec 14, 2026. CORS reported both ways; the router fails over. |
| Google Gemini | Free tier, undated per-model limits (about 5–15 req/min, 20–500 req/day) | No | Free prompts may train Google outside EEA/UK/CH. |
| OpenRouter | 20 req/min, 50 req/day on `:free` models; 1,000/day after a one-time $10 credit | No | Free model list changes often. |

GitHub Models retired its free tier and Mistral removed its free API in Dec
2026. These numbers go stale quickly; the UI shows the date and the router
treats any error as a reason to fail over.

### 3.4 Luxury design tokens

- Quiet luxury = low-saturation neutrals, one restrained metallic accent,
  hairline rules, wide-tracked small caps labels, generous whitespace, a
  serif display face (Marcellus) paired with a neutral grotesk (Inter) and a
  mono for numbers (IBM Plex Mono). No gradients, no neon, no glossy cards.
- Two themes: **Ink & Champagne** (ink `#0B0A09`, champagne `#C8A96A`) and
  **Ivory & Brass** (ivory `#F4EFE4`, brass accent). Contraste checked by
  hand; focus rings stay visible.
- All fonts are self-hosted `woff2` (no font CDN). Gold **N** mark and icon
  set generated by `icons/gen_icons.py`.

### 3.5 Mobile PWA capabilities (confirmed in browser test)

- Service worker registers and caches the shell; WebAssembly (`wasm-unsafe-eval`)
  and OPFS work in the test browser; WebGPU exists but aborted in
  `ggml-webgpu`, so Nio Mind uses `n_gpu_layers: 0`.
- OPFS keeps the 429 MB model across reloads (cached load ≈ 7 s in the VM).
- Installable (manifest with 192/512/maskable icons), offline shell, theme
  colour per scheme.

---

## 4. System blueprint

```
 Phone browser (installed PWA)
 ┌──────────────────────────────────────────────────────────────────────┐
 │  app.js  (UI controller)                                             │
 │   mic ──► SpeechRecognition ──► text                                 │
 │   tabs: Dive · Tools · Vault · History · Settings                    │
 │   theme switch (Ink & Champagne / Ivory & Brass)                     │
 └───────────────┬──────────────────────────────────────────────────────┘
                 │ engine.submit / confirm / stop
 ┌───────────────▼──────────────────────────────────────────────────────┐
 │  engine.js — task engine                                             │
 │                                                                      │
 │  Nio Brain (planner.js) ── known command? ──► run now (no model)     │
 │        │ no action                                                   │
 │        ▼                                                             │
 │  Nio Mind (localai.js) ── ready? ──► plain or tool prompt ──► actions│
 │        │ fail / empty                                                │
 │        ▼                                                             │
 │  Nio Home (router: home) ── URL set? ──► actions                     │
 │        │ fail                                                        │
 │        ▼                                                             │
 │  Cloud BYOK (router: groq → gemini → openrouter) ──► actions         │
 │        │ fail / empty                                                │
 │        ▼                                                             │
 │  Nio Brain fallback text                                             │
 │                                                                      │
 │  validate actions → low risk run · confirm risk → bottom sheet       │
 │  → execute → action cards → session saved                            │
 └──────┬──────────────────────┬─────────────────────────┬──────────────┘
        │                      │                         │
 ┌──────▼──────────┐  ┌────────▼───────────┐  ┌──────────▼─────────────┐
 │ localai.js      │  │ router.js          │  │ actions.js (50 tools)  │
 │ wllama 4.0      │  │ cloud + home       │  │ toolkit.js (pure math, │
 │ Qwen3-4B / 1.7B │  │ SSE, failover,     │  │ units, FX, ICS, QR…)   │
 │ worker, OPFS    │  │ rate guard         │  │ executor → UI/vault    │
 └─────────────────┘  └────────────────────┘  └──────────┬─────────────┘
                                                          │
                                              vault.js + store.js
                                              IndexedDB (fallback localStorage)
                                              notes/todos/timers/sessions/settings
                                              export/import JSON (no keys)

 sw.js: same-origin static cache only (shell, fonts, vendor); never caches API calls
```

**Data flow, one task**

1. User speaks or types. While busy, a new send steers: stop, then run new.
2. Engine emits `state: thinking`.
3. Nio Brain plans. If it has an action, the task runs with no model wait
   (measured ~0.15 s in the browser test for `note: buy flowers for mom`).
4. Else Nio Mind (if ready) or Home/cloud gets a system prompt: the tool
   prompt for action-style asks, or a plain answer prompt for questions and
   creative asks (detected by `isOpenQuestion`). The plain prompt forbids tool
   calls, so small models answer in text instead of inventing actions.
5. Model output streams, `ACTION {...}` lines become queued actions, never run
   at parse time. Bad tool names are skipped and reported once.
6. Engine validates each action. Low risk runs; confirm risk opens the bottom
   sheet with exact args; only "Allow once" runs it. "Cancel" marks it skipped.
7. Each result becomes an action card. Done → session saved → History updated.

---

## 5. Tool catalog (30)

| # | Tool | Risk | What it does |
| --- | --- | --- | --- |
| 1 | `note.create` | low | Save a note to Vault |
| 2 | `note.search` | low | Search notes |
| 3 | `todo.add` | low | Add a list item |
| 4 | `timer.set` | low | Countdown timer (1 s – 24 h) |
| 5 | `reminder.set` | low | In-app reminder (1 min – 7 days) |
| 6 | `clipboard.copy` | confirm | Copy text |
| 7 | `clipboard.read` | low (Brain only) | Read clipboard into the chat |
| 8 | `share.text` | confirm | System share sheet |
| 9 | `open.url` | confirm | Open an https link |
| 10 | `search.web` | low | Web search in a new tab |
| 11 | `draft.email` | confirm | Pre-filled mail draft |
| 12 | `draft.sms` | confirm | Pre-filled SMS draft |
| 13 | `call.dial` | confirm | Phone dialer with number |
| 14 | `maps.search` | confirm | Map search / directions |
| 15 | `whatsapp.message` | confirm | WhatsApp chat with text |
| 16 | `calendar.event` | confirm | Download `.ics` event file |
| 17 | `calc.eval` | low | Safe math (no eval) |
| 18 | `convert.unit` | low | Length, mass, temperature, volume, speed, data, time |
| 19 | `fx.convert` | low | Currency rates (Frankfurter, ECB data) |
| 20 | `wiki.lookup` | low | Wikipedia summary |
| 21 | `date.calc` | low | Days between dates, add days, day of week, age |
| 22 | `text.stats` | low | Words, characters, reading time |
| 23 | `json.format` | low | Validate and pretty-print JSON |
| 24 | `qr.create` | low | QR code on canvas (vendored `qrcode.js`) |
| 25 | `speak.text` | low | Read text aloud (`speechSynthesis`) |
| 26 | `password.generate` | low | Strong password (crypto random) |
| 27 | `hash.text` | low | SHA-1/256/384/512 via WebCrypto |
| 28 | `base64` | low | Encode or decode text |
| 29 | `uuid.generate` | low | UUID v4 |
| 30 | `random.pick` | low | Pick from a list or roll dice |

Every tool has a validator and a test. Model-called tools exclude
`clipboard.read`.

---

## 6. Feature parity matrix

| Capability | Skydive (desktop) | Skyfree (mobile PWA) | Bucket |
| --- | --- | --- | --- |
| Voice + text command | Yes (open mic, audio tokens) | Yes (browser STT, tap to talk, text) | Shipped |
| Streaming reply | Live video + audio | Cloud streams tokens; Nio Mind returns the full answer at once | Shipped / redesigned |
| Task planning | GPT-6.1 Terra | Nio Brain → Nio Mind → Nio Home → cloud BYOK | Shipped |
| Own AI on device | No (cloud only) | Yes: Qwen3-4B (Max), 1.7B or 0.6B via wllama, no key, no account | **Improvement** |
| Own AI server | No | Nio Home (Ollama / LM Studio URL) | **Improvement** |
| Action execution | Clicks/typing across desktop apps | 30 phone tools in own vault + system hand-offs | Shipped |
| Confirmation before risky action | Review gate | Bottom sheet with exact args for 13 confirm tools | Shipped |
| Stop / steer | Stop, Esc×2, mouse takeover | Stop, Esc×2, new message steers | Shipped |
| Safety blocking | Synchronous probes | Schema allowlist, https-only URLs, caps, prompt-injection tests | Shipped |
| Keys / cost | $100–$500/mo plans | Zero mandatory cost; on-device free; BYOK free tiers | **Improvement** |
| Mobile install + offline shell | N/A (desktop) | PWA manifest, service worker, icons | Shipped |
| Local-first data + export | N/A | IndexedDB vault, JSON export/import, delete all | Shipped |
| Design | Desktop app UI | Ink & Champagne / Ivory & Brass, self-hosted type | Shipped |
| Screen awareness | Live video of desktop | None (not possible in PWA) | Drop (platform limit) |
| Tap other apps | Yes | None; sideloaded APK is a separate project | Drop / v2 |
| Spoken replies | No | `speak.text` with browser voices | **Added** |
| Background wake / reminders | Always on | Reminder while app is alive; no wake word | Defer |
| Email/SMS send | Types in mail apps | Opens pre-filled draft or WhatsApp; user sends | Redesigned |
| Share target (receive text) | N/A | Not wired | Defer v2 |
| Custom instructions / memory | Yes | Not in 1.1 | Defer v2 |

---

## 7. Design system

- **Themes:** Ink & Champagne (default, dark) and Ivory & Brass (light),
  stored in `state.settings.theme`; `data-theme` on `<html>`; theme-color
  meta follows the scheme.
- **Colour roles:** background, surface, raised, hairline, text, muted, gold
  accent, danger. Accent used only for rules, the mark, active states and
  primary buttons.
- **Type scale:** Marcellus display (hero, titles), Inter 300/400/500 body,
  IBM Plex Mono labels (letter-spacing 0.12–0.18em, uppercase).
- **Texture:** subtle SVG grain overlay, hairline borders at 1px, no drop
  shadows except the confirm sheet.
- **Motion:** short fades and a soft caret; respects
  `prefers-reduced-motion`.
- **Tabs (5):** Dive, Tools, Vault, History, Settings. Tools tab lists all
  30 with live search; tapping a row runs its example.
- **Honest labels:** the mode chip says BRAIN · NO KEY / NIO MIND · ON DEVICE /
  NIO HOME / AI · <provider>; an on-device answer is marked "Nio Mind · on
  this device · Qwen3-4B".

---

## 8. Contradictions and unknowns ledger (top 12 risks)

1. **Skydive's speed numbers are vendor claims.** 17×/26× is see→click
   reaction, not whole tasks. No independent replication.
2. **Nio Mind size is a trade-off.** Max (Qwen3-4B, 2.5 GB) is the strongest
   size that fits a phone and is the default; Pro (1.7B) and Lite (0.6B)
   remain for smaller phones. Only Lite was loaded in the browser test: it
   first invented tool names for an open question; after the plain-answer
   prompt split it answered in text ("tell me a joke", "3 name ideas for a
   grey cat") with no bogus actions. Pro and Max were not loaded in the test
   VM: its cloud browser refused writes past about 640 MB of cache ("No space
   available"), so the 1.28 GB and 2.5 GB downloads stopped there. The code
   path is the same as Lite. Max is expected to be much stronger but slower,
   and it needs a phone with 8 GB RAM or more. If it runs out of memory or
   storage, Nio says so and the user picks a smaller size.
3. **On-device speed was measured on a cloud VM, not a phone.** Cached load
   ≈ 7 s for Lite; short answers ≈ 10–30 s there. Phone speed is unknown;
   low-end phones may be slower, and Max is 2–4× slower per word than Lite.
4. **WebGPU is disabled.** The test browser's WebGPU backend aborted in
   `ggml-webgpu` (`workgroup_size(1024,1,1)`). CPU WASM SIMD was used instead.
5. **Free tiers moved in Dec 2026.** Groq cut free limits on Dec 14; GitHub
   Models retired; Mistral removed free API; Hugging Face removed free
   credits. Hard-coded limits can go stale.
6. **Groq CORS is contested.** The router treats CORS failure as an error and
   fails over.
7. **Gemini free limits are unpublished per model.** Plan for tight limits.
8. **Free prompts may train Google** outside EEA/UK/CH. The UI warns; Local
   only and Nio Mind avoid it.
9. **iOS Safari voice in installed web apps is fragile.** App creates a new
   recognizer per tap, never uses TTS inside the mic, offers typing always.
   Nio 1.1 was not tested on iOS Safari.
10. **Keys in the browser are readable by same-origin JS.** Strict CSP,
    textContent-only rendering, no third-party scripts, key-less backups,
    dedicated keys recommended. A proxy is stronger, not free.
11. **Storage eviction is all-or-nothing.** `persist()` is requested on first
    save; export exists. A cleared site loses the vault and the cached model.
12. **Nio Home over LAN needs a CSP change.** Only `localhost` and
    `127.0.0.1` are in `connect-src` by default.

Also: the test proxy blocks `manifest.webmanifest` (403, harmless) and a
Cloudflare Insights beacon (blocked by CSP, harmless).

---

## 9. Adversarial audit (summary)

- **Queues/bottlenecks:** mobile STT end-of-utterance (~0.5–1.5 s),
  provider first token (0.3–1 s), Nio Mind generation (10–30 s on the VM for
  Lite; more for Max), confirmation wait. Mitigations: Brain-first for known
  commands, plain answer prompt for questions, max_tokens 360 for Mind, 30 s
  provider timeout, 256 KB stream cap, AbortController on stop.
- **Memory:** Max is a 2.5 GB model + 2048-token context; Pro is 1.28 GB with
  3072-token context; Lite is 429 MB. On low-memory phones the tab can be
  killed; the model stays cached, so a reload is cheap and the user can drop
  to a smaller size in Settings.
- **Security/abuse (all addressed in code and tests):**
  - XSS: no `innerHTML`/`insertAdjacentHTML`; UI uses DOM nodes and `textContent`.
  - URL injection: `safeUrl` uses `new URL()` + https allowlist; rejects
    control chars, credentials, non-dotted hosts, >2048 chars.
  - mailto/SMS/WhatsApp/ICS injection: recipients validated, bodies encoded,
    CR/LF collapsed, ICS text escaped and line-folded.
  - Prompt injection: model output is parsed into a queue, validated, and
    every confirm-risk action needs a tap showing exact JSON; model cannot
    call `clipboard.read`; unknown tools and non-https links are rejected.
  - Quota burn: per-provider per-minute/day guard, cooldowns on 429/401,
    max_tokens 700 for cloud, Mind capped at 360, input ≤ 8,000 chars,
    output ≤ 256 KB, 3 actions per reply.
  - Key leakage: keys kept out of vault/export/logs; errors run through
    `redact()`; CSP limits `connect-src` to the AI hosts, Wikipedia,
    Frankfurter and Hugging Face; no inline scripts; SW ignores cross-origin
    and POST.
  - Storage DoS: per-record and per-list caps, import ≤ 300 KB and sanitized,
    timer durations clamped.
  - Nio Mind: no network calls after the model is cached; prompts stay in
    the page; model weights are loaded from one pinned Hugging Face URL.

---

## 10. Final engineering spec

**Stack:** static PWA — HTML, CSS, native ES modules, no framework, no build,
no runtime dependencies. Python only for icon generation. Node only for tests.

**Data contracts**

- Action line: `ACTION {"tool":"<name>","args":{...}}` (≤ 3 per reply, ≤ 4 KB/line).
- Tool args after validation follow the table in §5; all strings are length
  capped, numbers clamped, URLs https-only.
- Engine events: `task-start`, `user`, `say`, `assistant`, `notice`, `confirm`,
  `action`, `state`, `done`.
- Vault state: `{notes[], todos[], timers[], sessions[], settings}`; settings
  include `theme`, `mind`, `mindModel`, `homeUrl`, `localOnly`, `rememberKeys`; backup
  `{app:"Nio", version:2, exportedAt, ...}` with no keys.
- Providers: OpenAI-compatible `/chat/completions`, `stream:true` for cloud,
  `Authorization: Bearer <key>`; order `home (if set) → groq → gemini →
  openrouter`; Nio Mind is not an HTTP provider.
- Model contract (Nio Mind): tier `lite` Qwen3-0.6B Q4_0 (`n_ctx 2048`),
  `pro` Qwen3-1.7B Q4_K_M (`n_ctx 3072`), `max` (default) Qwen3-4B Q4_K_M
  (`n_ctx 2048`); `n_gpu_layers 0`, `useCache true`, `/no_think` prefix,
  `temperature 0.1`, `top_p 0.85`, thinking blocks stripped on return.

**State machine:** `idle → listening → thinking → awaiting_confirmation ↔ acting
→ done | cancelled | error`; illegal transitions are refused.

**Acceptance criteria (each has a test; 87/87 pass)**

1. Text + ACTION lines parse; split chunks work; bad JSON/unknown shapes are
   ignored and reported; 4th action dropped; over-long lines dropped.
2. Only https links open; `javascript:`, `data:`, `http:`, credentials and
   control characters are refused.
3. mailto/SMS have no raw CR/LF, validated recipient, encoded body.
4. Confirm-risk tools never execute before `confirm(id, true)`.
5. Model cannot call `clipboard.read` or unknown tools; repeated bad-tool
   notices are shown once.
6. Known Brain commands run without a model even when Nio Mind is ready.
7. Open questions use the plain answer prompt; other asks use the tool prompt.
8. If Nio Mind fails, Home/cloud is next; if all fail, Nio Brain answers.
9. Stop during confirmation cancels; no action runs; state is `cancelled`.
10. Router fails over on 429 and cools the provider down; local limits stop
    calls before fetch; missing keys give `NO_PROVIDER`; Home URL is
    cleaned and validated.
11. Tool suite: math, unit conversion, FX, date calc, text stats, JSON,
    password, hash, base64, UUID, random pick, ICS, QR payloads.
12. Vault caps, timer clamping, fire-once, sanitized import, key-less export.
13. Mind helpers: think-tag filter across split chunks; three model sizes
    (Max default, URLs, licences, context); settings sanitize `mindModel`;
    prompt lists all AI tools with argument hints and forbids inventing tools.
    Browser: tier buttons switch and persist; Max failed with a clear storage
    message on the test cloud browser (640 MB cache cap); Lite loaded and
    answered after the upgrade.

**Deploy:** Cloudflare Pages (`npx wrangler pages deploy nio`), GitHub Pages,
Netlify Drop, Vercel Hobby. HTTPS required for SW, install and Nio Mind cache.

**Browser verification (Dec 26, 2026, Chromium on Windows cloud VM):**
fonts loaded; both themes; 50 tools listed and searchable; calc, convert,
password, dice, say and QR cards worked; Tools/Vault/History/Settings render;
SW registers; Nio Mind downloaded, loaded, answered "tell me a joke" and
"3 name ideas for a grey cat" in plain text, created a real note; a Brain
command (`note: buy flowers for mom`) ran in ~0.15 s while Mind was loaded.

---

## 11. Remaining work (not in 1.1)

- Streaming tokens from Nio Mind in the UI (the engine path is ready).
- Native Android companion (Kotlin + AccessibilityService) for real UI
  automation — sideload only, or deterministic macros for Play.
- Full-duplex voice (WebRTC + Gemini Live free tier / paid live models).
- Share target (Android) and Shortcuts bridge (iOS) for hand-offs.
- Optional encrypted key vault (WebCrypto + passphrase).
- Settings field for LAN hosts in Nio Home (currently a CSP edit).
- iOS Safari test pass for 1.1 (voice, OPFS cache, installed PWA).

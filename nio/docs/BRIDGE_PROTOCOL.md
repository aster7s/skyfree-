# Skyfree Bridge Protocol

**Synced with the Skyfree Bridge APK contract (com.skyfree.bridge).**

Skyfree (brain) talks to the companion "Skyfree Bridge" APK (hands) over
loopback HTTP. The Bridge exposes an Android AccessibilityService. All endpoints
are JSON. Base URL is discovered by probing `http://127.0.0.1:PORT/health`
on ports 8765, 8766, 8080, 8081 (fallback). Chrome's Local Network Access
permission may be required on Chrome 138+.

## Authentication (X-Bridge-Token)

- `GET /health` is open (no token) for discovery only.
- **Every other endpoint requires the header `X-Bridge-Token: <session token>`.**
  A missing or wrong token returns `401` with
  `{ ok: false, error: "unauthorized", code: "token_required" }`.
- `OPTIONS` preflight is open (no token).
- The session token is shown in the Bridge app and rotates when the Bridge
  restarts. Paste it in Settings → Skyfree Bridge. Skyfree stores it locally
  with the other settings and never logs it.
- On `401` Skyfree shows "Token missing or wrong — paste the Bridge session
  token" and stops. It does not loop requests.
- WebSocket `/events` takes the token in the query string because a browser
  WebSocket cannot set headers: `ws://127.0.0.1:PORT/events?token=<token>`.

## CORS

The Bridge reflects only these origins:

- `https://skyfree-fresh-kpm02v.freebuff.site`
- `https://skyfree-882u3k.freebuff.site`
- `http://localhost:*` and `http://127.0.0.1:*`

`Access-Control-Allow-Headers: Authorization, Content-Type, X-Bridge-Token`.
`OPTIONS` returns 204 without a token.

## Discovery and handshake

- `GET /health` -> `{ ok: true, name, version }` (200, no token)
- `GET /bridge/info` (with `X-Bridge-Token`) ->
  `{ name, version, capabilities: string[], apps_allowlist: string[] }`

Skyfree Connect calls `/health`, then `/bridge/info` with the token. This
checks auth, not only discovery.

`capabilities` is a subset of `["observe","act","screenshot","notifications","shizuku"]`.

## Observe

- `GET /observe` -> `{ screen_id, app, activity, elements: Element[], keyboard_open: boolean }`
- `GET /observe?since=<screen_id>` -> diff only, same shape.
- FLAG_SECURE screens return `{ screen_secure: true, elements: [] }`.
- A full `/observe` (no `since`) resets the step counter for a new task.
- While a hand-over is paused, `/observe` returns `409 paused`.

Element:
```
{ ref, role, text, desc, bounds: [x1,y1,x2,y2], clickable, editable, password }
```

Password fields are redacted by the Bridge: `text: "•••"`, `desc: ""`,
`password: true`. Skyfree removes them before any text goes to a model.

## Act

- `POST /act` body `{ action, ref?, text?, x?, y?, package?, key?, ... }`
- `action` in `["tap","long_press","type","swipe","scroll","key","open_app","wait","open_url"]`
- response `{ ok: boolean, ... }`
- Extra APK fields: `open_url` uses `url`; `swipe` uses `x1,y1,x2,y2,ms`;
  `scroll` uses `dir`; `wait` uses `ms`; destructive calls use
  `confirm: true, gesture_token`.
- Out-of-list app -> `403 { ok: false, error: "app_not_allowed" }`.

### Confirm + gesture token

Destructive `tap`/`long_press` (send, pay, delete, install, call, post, share)
and a tap on a password field need BOTH:

1. `POST /ask_user` with an allow response. The allow response returns a
   one-time `gesture_token`.
2. `POST /act` with `confirm: true` and that `gesture_token`.

Without both, the Bridge returns
`403 { ok: false, error: "confirm_required", code: "confirm_required" }`.
Skyfree shows the confirm card and retries once with a fresh gesture token.
Each `gesture_token` works for one action only.

## Hand-over (human in the loop)

- `POST /ask_user` body `{ reason, prompt }`, `reason` in `["login","2fa","captcha","payment","other"]`
- Waits for the user; response `{ ok, allowed?, done?, gesture_token? }`.

While `ask_user` is paused, `/act`, `/observe`, `/screenshot` and a second
`/ask_user` return `409 { ok: false, error: "paused", code: "paused" }`.
Skyfree catches `409`, shows the hand-over prompt (login/2FA/CAPTCHA/payment),
waits for the user to tap Continue, then retries. It never treats `409` as a
generic network failure.

## Step limit

- 12 actions per task.
- The 13th `/act` returns `429 { ok: false, error: "step_limit", code: "step_limit" }`.
- A full `/observe` (no `since`) or `POST /stop` resets the counter.
- On `429 step_limit`, Skyfree shows "Task paused: 12 steps reached" and
  offers Stop task or a new task.

## Stop

- `POST /stop` body `{}` -> `{ ok: true }`. Stops the current task and resets
  the step counter. The Skyfree Stop button calls this route.

## Events (WebSocket)

- `ws://127.0.0.1:PORT/events?token=<token>`
- Emits `hello`, `status`, `step`, `ask_user`, `resumed`.
- Skyfree uses the socket when it is available and keeps HTTP polling otherwise.

## Notifications

- `GET /notifications` -> `[{ id, app, title, text, ts }]`
- `POST /notifications/act` body `{ id, action, text? }`, action in `["open","dismiss","reply"]`
- A reply needs `confirm=true`, a gesture token and non-empty user text.

## Screenshot (on demand only)

- `POST /screenshot` -> `{ path? , base64?, width, height }`
- Returns `409 paused` during a hand-over.

## Audit

The Bridge writes local JSONL audit entries `{ ts, action, app, ref, result }`.
No text and no password is written.

## Safety

Skyfree enforces: app allowlist, redaction of password fields, confirm cards
before send/pay/delete/install/call/post/share, hand-over for login/2FA/CAPTCHA/
payment/permission, step limit (12), STOP/Esc cancel, audit log per step.

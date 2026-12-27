# Skyfree Bridge Protocol

Skyfree (brain) talks to the companion "Skyfree Bridge" APK (hands) over
loopback HTTP. The Bridge exposes an Android AccessibilityService. All endpoints
are JSON. Base URL is discovered by probing `http://127.0.0.1:PORT/health`
on ports 8765, 8766, 8080, 8081 (fallback). Chrome's Local Network Access
permission may be required on Chrome 138+.

## Discovery and handshake

- `GET /health` -> `{ ok: true, name, version }` (200)
- `GET /bridge/info` -> `{ name, version, capabilities: string[], apps_allowlist: string[] }`

`capabilities` is a subset of `["observe","act","screenshot","notifications","shizuku"]`.

## Observe

- `GET /observe` -> `{ screen_id, app, activity, elements: Element[], keyboard_open: boolean }`
- `GET /observe?since=<screen_id>` -> diff only, same shape.

Element:
```
{ ref, role, text, desc, bounds: [x1,y1,x2,y2], clickable, editable, password }
```

Password fields must be redacted by Skyfree before the tree is sent to any model:
never send their text/desc.

## Act

- `POST /act` body `{ action, ref?, text?, x?, y?, package?, key? }`
- `action` in `["tap","long_press","type","swipe","scroll","key","open_app","wait"]`
- response `{ ok: boolean, ... }`

## Hand-over (human in the loop)

- `POST /ask_user` body `{ reason, prompt }`, `reason` in `["login","2fa","captcha","payment","other"]`
- Waits for the user; response `{ ok, allowed?, done? }`.

## Notifications

- `GET /notifications` -> `[{ id, app, title, text, ts }]`
- `POST /notifications/act` body `{ id, action, text? }`, action in `["open","dismiss","reply"]`

## Screenshot (on demand only)

- `POST /screenshot` -> `{ path? , base64?, width, height }`

## CORS

The Bridge must return CORS headers allowing the Skyfree origin (or `*` for
loopback) so the PWA can call it. Skyfree uses a short timeout and falls back
to deep links if the Bridge is unreachable.

## Safety

Skyfree enforces: app allowlist, redaction of password fields, confirm cards
before send/pay/delete/install/call/post/share, hand-over for login/2FA/CAPTCHA/
payment/permission, step limit (default 12), STOP/Esc cancel, audit log per
step.

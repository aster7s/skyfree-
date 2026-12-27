# Skyfree Bridge APK — install and connect

Skyfree Bridge is the Android companion ("the hands") for the Skyfree PWA ("the brain").
It runs a local server on `127.0.0.1:8765` and uses an AccessibilityService to read and act
in the apps you allow. No root. No ADB at runtime. No stealth. No auto-login. No CAPTCHA solving.

## 1. Get the APK

**Option A — GitHub Actions build (no Android Studio):**
1. Push the repo to GitHub (or use your fork).
2. Open **Actions → Build Skyfree Bridge APK → Run workflow** (it also runs on push).
3. Wait for the green job. Download the **app-debug.apk** artifact.

**Option B — build on a computer:**
```bash
cd bridge-android
./gradlew assembleDebug
# APK: app/build/outputs/apk/debug/app-debug.apk
```

The release build is smaller: `./gradlew assembleRelease` (R8 shrinks it toward the < 2.5 MB target).

## 2. Sideload on the phone

1. Copy `app-debug.apk` to the phone (USB, cloud drive, or direct download).
2. Open it in Files. If Android asks, allow **Install unknown apps** for Files or Chrome.
3. Tap **Install**, then **Open**. The app is named **Skyfree Bridge**.

## 3. Android 13+ — Allow restricted settings (required)

Android 13 and newer block Accessibility and Notification access for sideloaded apps until
you allow restricted settings for this app:

1. Open **Settings → Apps → Skyfree Bridge**.
2. Tap the **three-dot menu (⋮)** at the top right.
3. Tap **Allow restricted settings** and confirm with your screen lock.
4. Go back to the Skyfree Bridge app.

The same steps are on the main screen of the app, with an **Open app info** button.

## 4. Enable the two services

1. In Skyfree Bridge, tap **Enable Accessibility service**.
   - Turn on **Skyfree Bridge** under **Downloaded apps** (or **Installed apps**).
   - Confirm the warning. This lets the Bridge read the screen tree and act in allowed apps.
2. Tap **Enable Notification access** → turn on **Skyfree Bridge**.
3. Optional: tap **Allow display over other apps**. This shows the floating status bubble and
   the Continue / Stop bubble for `ask_user`. Without it, the foreground notification has the
   same Continue and Stop task buttons.
4. Optional, Android 13+: tap **Allow notifications** so the foreground notification is visible.
5. Optional screen-capture fallback: tap **Allow one-session screen capture** and accept the
   system dialog. On Android 11+ the Bridge first uses `AccessibilityService.takeScreenshot()`;
   MediaProjection is only a fallback.

## 5. Pick the allowlist

The Bridge starts narrow. On the main screen:

- **App Allowlist** — Settings, Chrome, YouTube are checked. Add or remove packages here.
  The Bridge refuses `/act` and `/screenshot` for apps that are not checked, even if Skyfree asks.
- **Notification access** — per-app opt-in. No app is listed in `/notifications` until you
  check it here.

Always keep the list small. Do not add banking, password-manager, or payment apps.

## 6. Start the server and copy the token

1. Tap **START SERVER**. A persistent notification appears: **Skyfree Bridge · Server on 127.0.0.1:8765**.
2. Tap **COPY TOKEN**. The token is shown on screen and changes each time the app or phone restarts.
3. Keep the app installed. The server binds only `127.0.0.1` and stops when you tap **STOP SERVER**
   or **Stop server** in the notification.

## 7. Connect from Skyfree

1. Open the Skyfree PWA: https://skyfree-fresh-kpm02v.freebuff.site
   (or https://skyfree-882u3k.freebuff.site).
2. Go to **Settings → Skyfree Bridge**.
3. Tap **CONNECT**. Skyfree probes `http://127.0.0.1:8765/health` and sends `X-Bridge-Token`
   from its Settings token field on every other request.
4. If Chrome 138+ asks for **Local Network Access**, tap **Allow**.
5. If Chrome blocks loopback access, open Skyfree from inside the Bridge app or use the Bridge
   notification to bring Skyfree to the front.

**Protocol note:** the frozen `BRIDGE_PROTOCOL.md` endpoints and JSON fields are implemented
as written. This APK also requires the `X-Bridge-Token` header (as the APK task specifies).
`/health` and CORS `OPTIONS` are the only unauthenticated responses, so port discovery still works.
The WebSocket `/events` accepts the token as `?token=<token>` because browsers cannot set
custom headers on WebSocket connections.

## 8. Use it

- Say a task in Skyfree (for example: "Open YouTube and search for lofi").
- Skyfree plans, observes, acts and verifies. The Bridge shows the current step in the bubble.
- On login, 2FA, CAPTCHA, payment, or other hand-over, the Bridge pauses and shows
  **Continue / Stop**. It refuses `/act` and `/screenshot` while paused.
- Destructive taps (Send, Pay, Delete, Install, Call, Post, Share, Buy, Order, Confirm, Transfer,
  Sign out, Purchase, Subscribe, Checkout) need `confirm=true` plus a one-time `gesture_token`
  from a fresh user gesture. The Bridge refuses otherwise.
- At most 12 actions run per task. A full `/observe` (no `since`) or `/stop` starts a new task.

## 9. Safety and privacy

- Password fields are redacted inside the Bridge: `text="•••"`, `desc=""`, `password=true`.
  No password text or description is serialized, hashed into a ref, or written to the audit log.
- `FLAG_SECURE` windows return `{screen_secure:true, elements:[]}`. Screenshot reports `secure`.
- Audit log: `files/bridge-audit.jsonl` (or the **Audit log** card on the phone). It records
  `ts, action, app, ref, result` only. It never records typed text or passwords.
- Every endpoint except `/health` and `OPTIONS` returns **401** when `X-Bridge-Token` is missing
  or wrong. The token rotates on every process start.
- CORS reflects only the two Skyfree origins and `http://localhost:*` / `http://127.0.0.1:*` for
  development. Preflight allows `Authorization, Content-Type, X-Bridge-Token`.
- Notifications are listed only for opted-in apps. Reply needs `confirm=true`, a gesture token,
  and non-empty user-supplied text. The Bridge never writes or sends a reply on its own.
- No root, no ADB at runtime, no stealth, no CAPTCHA solving, no auto-login, no background mic,
  no reading of ADB pairing codes.

## 10. Permissions in the manifest

| Permission | Why |
| --- | --- |
| `BIND_ACCESSIBILITY_SERVICE` | System-only binding for the screen tree and gestures |
| `BIND_NOTIFICATION_LISTENER_SERVICE` | System-only binding for notification access |
| `FOREGROUND_SERVICE` + `FOREGROUND_SERVICE_SPECIAL_USE` | Keeps the loopback server alive |
| `FOREGROUND_SERVICE_MEDIA_PROJECTION` | Optional per-session screen-capture fallback |
| `POST_NOTIFICATIONS` | Shows the foreground notification on Android 13+ |
| `SYSTEM_ALERT_WINDOW` | Optional floating status and ask_user bubble |
| `INTERNET` | Local loopback socket only |

## 11. Troubleshooting

- **Port 8765 busy:** another app owns it. Stop it, then tap START SERVER again.
- **401 unauthorized:** copy the token again. It changes after every app or phone restart.
- **`accessibility_not_connected`:** enable the Accessibility service (and allow restricted settings).
- **`app_not_allowed`:** add the package to the App Allowlist in the Bridge, then observe again.
- **`confirm_required`:** the action is destructive. Ask Skyfree to show the confirm card; after
  you allow it, Skyfree sends `confirm=true` and the one-time gesture token.
- **Chrome cannot reach loopback:** allow Local Network Access (Chrome 138+), or open Skyfree from
  the Bridge notification.

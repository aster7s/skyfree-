#!/usr/bin/env python3
"""Mock Skyfree Bridge server.

Implements the HTTP contract documented in BRIDGE_PROTOCOL.md so Skyfree can be
tested without the Android APK. Listens on 127.0.0.1:8765 by default.

Contract synced with the Skyfree Bridge APK:
- /health and OPTIONS are open (no token).
- Every other route needs header X-Bridge-Token: <session token>. Missing or
  wrong token -> 401 {ok:false, error:"unauthorized", code:"token_required"}.
- CORS reflects only the Skyfree origins and localhost/127.0.0.1 loopback.
- /ask_user allow returns a one-time gesture_token.
- Destructive /act and password-field taps need confirm=true and a valid
  gesture_token, else 403 {ok:false, error:"confirm_required"}.
- While an ask_user hand-over is paused, /act, /observe, /screenshot and a
  second /ask_user return 409 {ok:false, error:"paused", code:"paused"}.
- Step limit: 12 actions per task. A full /observe or /stop resets it.
  The 13th /act returns 429 {ok:false, error:"step_limit", code:"step_limit"}.

Usage:
    python3 scripts/mock_bridge.py            # port 8765
    python3 scripts/mock_bridge.py 8766       # custom port

Env:
    MOCK_BRIDGE_TOKEN  session token (default: skyfree-test-token)
"""
import http.server
import json
import os
import re
import sys
import threading
import time
import urllib.parse

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
TOKEN = os.environ.get("MOCK_BRIDGE_TOKEN", "skyfree-test-token")

ALLOWED_ORIGINS = {
    "https://skyfree-fresh-kpm02v.freebuff.site",
    "https://skyfree-882u3k.freebuff.site",
}
LOCAL_ORIGIN_RE = re.compile(r"^http://(localhost|127\.0\.0\.1)(:\d+)?$")
DANGEROUS_WORDS = ("send", "message", "pay", "delete", "install", "call", "post", "share", "remove", "erase")
MAX_STEPS = 12

SCREEN = {
    "screen_id": "s1",
    "app": "com.example.app",
    "activity": "MainActivity",
    "elements": [
        {"ref": "e1", "role": "button", "text": "Sign in", "desc": "", "bounds": [10, 10, 100, 50], "clickable": True, "editable": False, "password": False},
        {"ref": "e2", "role": "edit", "text": "", "desc": "Email", "bounds": [10, 60, 200, 90], "clickable": True, "editable": True, "password": False},
        {"ref": "e3", "role": "edit", "text": "•••", "desc": "", "bounds": [10, 100, 200, 130], "clickable": True, "editable": True, "password": True},
        {"ref": "e4", "role": "button", "text": "Submit", "desc": "", "bounds": [10, 140, 100, 180], "clickable": True, "editable": False, "password": False},
    ],
    "keyboard_open": False,
}

NOTIFICATIONS = [
    {"id": "n1", "app": "com.example.app", "title": "New message", "text": "Hello from mock", "ts": int(time.time() * 1000)},
]

LOCK = threading.Lock()
STATE = {
    "paused": False,
    "steps": 0,
    "gesture_seq": 0,
    "issued": set(),
}


def new_gesture():
    STATE["gesture_seq"] += 1
    tok = "g-%d" % STATE["gesture_seq"]
    STATE["issued"].add(tok)
    return tok


def is_destructive(body):
    action = str(body.get("action") or body.get("tool") or "").lower()
    if action in ("long_press", "swipe_long"):
        return True
    ref = body.get("ref")
    if ref == "e3":
        return True
    if body.get("destructive") is True:
        return True
    blob = " ".join(str(body.get(k) or "") for k in ("action", "tool", "summary", "text", "title")).lower()
    return any(w in blob for w in DANGEROUS_WORDS)


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _cors(self):
        origin = self.headers.get("Origin")
        if origin and (origin in ALLOWED_ORIGINS or LOCAL_ORIGIN_RE.match(origin)):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Bridge-Token")

    def _json(self, obj, status=200):
        data = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self._cors()
        self.end_headers()
        self.wfile.write(data)

    def _authorized(self):
        got = self.headers.get("X-Bridge-Token") or ""
        if got != TOKEN:
            self._json({"ok": False, "error": "unauthorized", "code": "token_required"}, 401)
            return False
        return True

    def _paused(self):
        if STATE["paused"]:
            self._json({"ok": False, "error": "paused", "code": "paused"}, 409)
            return True
        return False

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)
        if path == "/health":
            # Open discovery only. No token.
            self._json({"ok": True, "name": "Skyfree Bridge Mock", "version": "0.2.0"})
            return
        if not self._authorized():
            return
        with LOCK:
            if path == "/bridge/info":
                self._json({
                    "name": "Skyfree Bridge Mock",
                    "version": "0.2.0",
                    "capabilities": ["observe", "act", "screenshot", "notifications", "shizuku"],
                    "apps_allowlist": ["com.example.app", "com.android.settings"],
                })
            elif path == "/observe":
                if self._paused():
                    return
                since = qs.get("since", [None])[0]
                if since:
                    # Diff observe does not reset the step counter.
                    self._json({"screen_id": "s1", "app": "com.example.app", "activity": "MainActivity", "elements": [], "keyboard_open": False, "diff": True})
                else:
                    # Full observe resets the step counter for a new task.
                    STATE["steps"] = 0
                    self._json(SCREEN)
            elif path == "/notifications":
                self._json(NOTIFICATIONS)
            else:
                self._json({"ok": False, "error": "not found"}, 404)

    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(length) if length else b"{}"
        try:
            body = json.loads(raw.decode("utf-8")) if raw else {}
        except Exception:
            body = {}
        if not isinstance(body, dict):
            body = {}
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if not self._authorized():
            return
        with LOCK:
            if path == "/act":
                if self._paused():
                    return
                if STATE["steps"] >= MAX_STEPS:
                    self._json({"ok": False, "error": "step_limit", "code": "step_limit"}, 429)
                    return
                if is_destructive(body):
                    tok = body.get("gesture_token")
                    ok = body.get("confirm") is True and isinstance(tok, str) and tok in STATE["issued"]
                    if ok:
                        STATE["issued"].discard(tok)
                    if not ok:
                        self._json({"ok": False, "error": "confirm_required", "code": "confirm_required"}, 403)
                        return
                STATE["steps"] += 1
                self._json({"ok": True, "result": "acted", "action": body.get("action"), "ref": body.get("ref")})
            elif path == "/ask_user":
                if self._paused():
                    return
                gesture = new_gesture()
                # pause=true is a mock helper: hold the hand-over open so the
                # next /act, /observe, /screenshot or /ask_user returns 409.
                if body.get("pause") is True:
                    STATE["paused"] = True
                self._json({"ok": True, "allowed": True, "done": True, "gesture_token": gesture})
            elif path == "/stop":
                STATE["steps"] = 0
                STATE["paused"] = False
                STATE["issued"].clear()
                self._json({"ok": True})
            elif path == "/resume":
                # Mock-only helper: stands for the user tapping Continue on the
                # Bridge notification after a hand-over.
                was = STATE["paused"]
                STATE["paused"] = False
                self._json({"ok": True, "resumed": was})
            elif path == "/notifications/act":
                self._json({"ok": True, "id": body.get("id"), "action": body.get("action")})
            elif path == "/screenshot":
                if self._paused():
                    return
                self._json({"path": "/tmp/mock.png", "base64": "iVBORw0KGgo=", "width": 1080, "height": 1920})
            else:
                self._json({"ok": False, "error": "not found"}, 404)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Mock Skyfree Bridge listening on http://127.0.0.1:{PORT}", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()

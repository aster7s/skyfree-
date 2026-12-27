package com.skyfree.bridge.core

// Pure HTTP routing for BRIDGE_PROTOCOL.md. The raw socket server parses the
// request and the Android backend does the actual accessibility work.
class HttpRouter(
    private val tokenAuth: TokenAuth,
    private val cors: Cors = Cors,
    private val allowlist: AppAllowlist,
    private val stepLimiter: StepLimiter,
    private val askGate: AskUserGate,
    private val gestureTokens: GestureTokens,
    private val audit: AuditLog,
    private val notifications: NotificationPolicy,
    private val backend: BridgeBackend,
    private val name: String = "Skyfree Bridge",
    private val version: String = "1.0.0",
) {
    private val allowedActions = setOf("tap", "long_press", "type", "swipe", "scroll", "key", "open_app", "open_url", "wait")
    private val reasons = setOf("login", "2fa", "captcha", "payment", "other")
    private val currentAppActions = setOf("tap", "long_press", "type", "swipe", "scroll", "key")

    fun handle(req: HttpRequest): HttpResponse {
        val origin = req.headers["origin"]
        val preflight = req.method.equals("OPTIONS", ignoreCase = true)
        val privateNet = req.headers["access-control-request-private-network"] == "true"
        val corsHeaders = Cors.headers(origin, preflight = preflight, privateNetwork = privateNet)
        if (preflight) return HttpResponse(204, corsHeaders, "")
        val path = if (req.path.length > 1) req.path.trimEnd('/') else req.path

        // /health is the discovery probe. It gives no screen data and needs no token.
        if (req.method.equals("GET", ignoreCase = true) && path == "/health") {
            return json(200, Json.obj("ok" to true, "name" to name, "version" to version), corsHeaders)
        }

        if (!tokenAuth.validate(req.headers["x-bridge-token"] ?: req.headers["X-Bridge-Token"])) {
            return json(401, Json.obj("ok" to false, "error" to "unauthorized"), corsHeaders)
        }

        return try {
            route(req, path, corsHeaders)
        } catch (e: Exception) {
            json(500, Json.obj("ok" to false, "error" to "internal_error"), corsHeaders)
        }
    }

    private fun route(req: HttpRequest, path: String, corsHeaders: Map<String, String>): HttpResponse {
        val method = req.method.uppercase()
        if (method == "GET" && path == "/bridge/info") {
            val info = LinkedHashMap<String, Any?>()
            info.putAll(backend.info())
            info["name"] = name
            info["version"] = version
            info["capabilities"] = backend.info()["capabilities"] ?: listOf("observe", "act", "screenshot", "notifications")
            info["apps_allowlist"] = allowlist.list()
            return json(200, info, corsHeaders)
        }

        if (method == "GET" && path == "/observe") {
            if (askGate.isPaused) return json(409, err("paused"), corsHeaders)
            val since = req.query["since"]?.takeIf { it.isNotBlank() }
            if (since == null) stepLimiter.reset()
            val obs = backend.observe(since)
            return json(200, obs, corsHeaders)
        }

        if (method == "POST" && path == "/act") return handleAct(req, corsHeaders)
        if (method == "POST" && path == "/ask_user") return handleAskUser(req, corsHeaders)
        if (method == "GET" && path == "/notifications") {
            val filtered = backend.notifications().filter { n ->
                val app = n["app"] as? String
                app != null && notifications.isOptedIn(app)
            }
            return json(200, filtered, corsHeaders)
        }
        if (method == "POST" && path == "/notifications/act") return handleNotificationAct(req, corsHeaders)
        if (method == "POST" && path == "/screenshot") {
            if (askGate.isPaused) return json(409, err("paused"), corsHeaders)
            val app = backend.currentApp()
            if (app.isNotBlank() && !allowlist.isAllowed(app)) {
                return json(403, err("app_not_allowed"), corsHeaders)
            }
            return json(200, backend.screenshot(), corsHeaders)
        }
        if (method == "POST" && path == "/stop") {
            askGate.stop()
            stepLimiter.reset()
            gestureTokens.clear()
            backend.stop()
            audit.log("stop", backend.currentApp(), null, "ok")
            return json(200, Json.obj("ok" to true), corsHeaders)
        }
        return json(404, err("not_found"), corsHeaders)
    }

    private fun handleAct(req: HttpRequest, corsHeaders: Map<String, String>): HttpResponse {
        if (askGate.isPaused) return json(409, err("paused"), corsHeaders)
        val body = parseObject(req.body) ?: return json(400, err("bad_json"), corsHeaders)
        val action = body["action"] as? String
        if (action == null || action !in allowedActions) return json(400, err("bad_action"), corsHeaders)
        val ref = body["ref"] as? String
        val app = backend.currentApp()

        if (action == "open_app") {
            val pkg = (body["package"] as? String)?.takeIf { it.isNotBlank() }
                ?: (body["name"] as? String)?.takeIf { it.isNotBlank() }
                ?: return json(400, err("package_required"), corsHeaders)
            val resolved = pkg.takeIf { it.contains('.') } ?: backend.resolvePackage(pkg)
            if (resolved.isNullOrBlank() || !allowlist.isAllowed(resolved)) {
                audit.log("open_app", resolved ?: pkg, null, "denied:allowlist")
                return json(403, err("app_not_allowed"), corsHeaders)
            }
            body["package"] = resolved
        } else if (action == "open_url") {
            val url = body["url"] as? String
            if (url.isNullOrBlank() || !(url.startsWith("https://") || url.startsWith("http://"))) {
                return json(400, err("bad_url"), corsHeaders)
            }
        } else if (action in currentAppActions) {
            if (app.isNotBlank() && !allowlist.isAllowed(app)) {
                audit.log(action, app, ref, "denied:allowlist")
                return json(403, err("app_not_allowed"), corsHeaders)
            }
        }

        if (action == "tap" || action == "long_press") {
            val target = backend.findTarget(ref)
            if (target != null && target.password) {
                // Never act on a password field without a user gesture.
                if (body["confirm"] != true || !gestureTokens.consume(body["gesture_token"] as? String)) {
                    audit.log(action, app, ref, "denied:confirm_required")
                    return json(403, err("confirm_required"), corsHeaders)
                }
            } else if (target != null && Destructive.requiresConfirm(action, target.text, target.desc)) {
                if (body["confirm"] != true || !gestureTokens.consume(body["gesture_token"] as? String)) {
                    audit.log(action, app, ref, "denied:confirm_required")
                    return json(403, err("confirm_required"), corsHeaders)
                }
            }
        }

        if (!stepLimiter.consume()) {
            audit.log(action, app, ref, "denied:step_limit")
            return json(429, err("step_limit"), corsHeaders)
        }
        backend.onStep("act: $action")
        val result = LinkedHashMap<String, Any?>()
        result.putAll(backend.act(body))
        if (!result.containsKey("ok")) result["ok"] = true
        val ok = result["ok"] == true
        audit.log(action, app, ref, if (ok) "ok" else (result["error"] as? String ?: "error"))
        return json(200, result, corsHeaders)
    }

    private fun handleAskUser(req: HttpRequest, corsHeaders: Map<String, String>): HttpResponse {
        if (askGate.isPaused) return json(409, err("paused"), corsHeaders)
        val body = parseObject(req.body) ?: return json(400, err("bad_json"), corsHeaders)
        val reason = (body["reason"] as? String) ?: "other"
        if (reason !in reasons) return json(400, err("bad_reason"), corsHeaders)
        val prompt = (body["prompt"] as? String) ?: ""
        val app = backend.currentApp()
        backend.onStep("waiting for you")
        val decision = askGate.waitForUser(reason, prompt) { backend.onPause(reason, prompt) }
        backend.onResume()
        if (decision.busy) {
            return json(409, err("paused"), corsHeaders)
        }
        if (decision.timedOut) {
            audit.log("ask_user", app, null, "timeout")
            return json(200, Json.obj("ok" to false, "allowed" to false, "done" to false, "error" to "timeout"), corsHeaders)
        }
        if (decision.allowed) {
            val token = gestureTokens.issue()
            audit.log("ask_user", app, null, "allowed")
            backend.onStep("")
            return json(
                200,
                Json.obj("ok" to true, "allowed" to true, "done" to false, "gesture_token" to token),
                corsHeaders,
            )
        }
        audit.log("ask_user", app, null, "denied")
        backend.onStep("stopped")
        return json(200, Json.obj("ok" to true, "allowed" to false, "done" to true), corsHeaders)
    }

    private fun handleNotificationAct(req: HttpRequest, corsHeaders: Map<String, String>): HttpResponse {
        val body = parseObject(req.body) ?: return json(400, err("bad_json"), corsHeaders)
        val id = body["id"] as? String
        val action = body["action"] as? String
        if (id.isNullOrBlank()) return json(400, err("id_required"), corsHeaders)
        if (action !in setOf("open", "dismiss", "reply")) return json(400, err("bad_action"), corsHeaders)
        val app = backend.notificationApp(id) ?: return json(404, err("notification_not_found"), corsHeaders)
        if (!notifications.isOptedIn(app)) {
            audit.log("notification_$action", app, id, "denied:not_opted_in")
            return json(403, err("app_not_opted_in"), corsHeaders)
        }
        if (action == "reply") {
            val text = body["text"] as? String
            if (text.isNullOrBlank()) return json(400, err("reply_text_required"), corsHeaders)
            // A reply is sent only after the user gives a fresh gesture token.
            if (body["confirm"] != true || !gestureTokens.consume(body["gesture_token"] as? String)) {
                audit.log("notification_reply", app, id, "denied:confirm_required")
                return json(403, err("confirm_required"), corsHeaders)
            }
        }
        val result = LinkedHashMap<String, Any?>()
        result.putAll(backend.notificationAct(body))
        if (!result.containsKey("ok")) result["ok"] = true
        audit.log("notification_$action", app, id, if (result["ok"] == true) "ok" else "error")
        return json(200, result, corsHeaders)
    }

    private fun parseObject(raw: String): LinkedHashMap<String, Any?>? {
        if (raw.isBlank()) return LinkedHashMap()
        return try {
            val parsed = Json.parse(raw)
            val map = parsed.asJsonMap() ?: return null
            LinkedHashMap(map)
        } catch (e: Exception) {
            null
        }
    }

    private fun err(code: String): Map<String, Any?> = Json.obj("ok" to false, "error" to code)

    private fun json(status: Int, value: Any?, extra: Map<String, String>): HttpResponse {
        val headers = LinkedHashMap<String, String>()
        headers.putAll(extra)
        headers["Content-Type"] = "application/json; charset=utf-8"
        return HttpResponse(status, headers, Json.stringify(value))
    }
}

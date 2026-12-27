package com.skyfree.bridge.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

private class FakeBackend : BridgeBackend {
    var app: String = "com.android.chrome"
    val targets = HashMap<String, ElementInfo>()
    val acts = ArrayList<Map<String, Any?>>()
    val notificationActs = ArrayList<Map<String, Any?>>()
    var notificationItems: List<Map<String, Any?>> = emptyList()
    val notificationOwners = HashMap<String, String>()
    var screenshots: Map<String, Any?> = Json.obj("path" to "/tmp/a.png", "base64" to "AAA", "width" to 10, "height" to 20)
    val packages = mapOf(
        "Settings" to "com.android.settings",
        "Chrome" to "com.android.chrome",
        "Evil" to "com.evil.app",
    )
    var stopped = false
    var paused = false
    var resumed = 0
    var stepCalls = 0
    var lastSince: String? = null
    var observeCalls = 0

    override fun info(): Map<String, Any?> = Json.obj(
        "name" to "Fake", "version" to "0.0",
        "capabilities" to listOf("observe", "act", "screenshot", "notifications"),
        "apps_allowlist" to emptyList<String>(),
    )

    override fun currentApp(): String = app

    override fun observe(since: String?): Map<String, Any?> {
        lastSince = since
        observeCalls++
        return Json.obj(
            "screen_id" to "s1", "app" to app, "activity" to "Main",
            "elements" to emptyList<Map<String, Any?>>(), "keyboard_open" to false,
        )
    }

    override fun act(body: Map<String, Any?>): Map<String, Any?> {
        acts.add(body)
        return Json.obj("ok" to true, "done" to true, "action" to body["action"])
    }

    override fun screenshot(): Map<String, Any?> = screenshots

    override fun notifications(): List<Map<String, Any?>> = notificationItems

    override fun notificationApp(id: String): String? = notificationOwners[id]

    override fun notificationAct(body: Map<String, Any?>): Map<String, Any?> {
        notificationActs.add(body)
        return Json.obj("ok" to true)
    }

    override fun findTarget(ref: String?): ElementInfo? = targets[ref]

    override fun resolvePackage(packageOrName: String): String? = packages[packageOrName]

    override fun stop(): Map<String, Any?> {
        stopped = true
        return Json.obj("ok" to true)
    }

    override fun onPause(reason: String, prompt: String) {
        paused = true
    }

    override fun onResume() {
        paused = false
        resumed++
    }

    override fun onStep(step: String) {
        stepCalls++
    }
}

class HttpRouterTest {
    private class Fixture {
        val tokenAuth = TokenAuth("test-token")
        val allowlist = AppAllowlist()
        val limiter = StepLimiter(12)
        val gate = AskUserGate()
        val gestures = GestureTokens()
        val sink = MemoryAuditSink()
        val audit = AuditLog(sink, clock = { 1000L })
        val policy = NotificationPolicy()
        val backend = FakeBackend()
        val router = HttpRouter(
            tokenAuth = tokenAuth,
            allowlist = allowlist,
            stepLimiter = limiter,
            askGate = gate,
            gestureTokens = gestures,
            audit = audit,
            notifications = policy,
            backend = backend,
            version = "1.0.0",
        )

        fun req(
            method: String,
            path: String,
            body: Map<String, Any?>? = null,
            token: String? = "test-token",
            query: Map<String, String> = emptyMap(),
            origin: String? = null,
            extraHeaders: Map<String, String> = emptyMap(),
        ): HttpRequest {
            val headers = LinkedHashMap<String, String>()
            if (token != null) headers["x-bridge-token"] = token
            if (body != null) headers["content-type"] = "application/json"
            if (origin != null) headers["origin"] = origin
            headers.putAll(extraHeaders)
            return HttpRequest(method, path, query, headers, if (body == null) "" else Json.stringify(body))
        }

        fun json(res: HttpResponse): Map<String, Any?> = Json.parse(res.body).asJsonMap()!!
        fun jsonList(res: HttpResponse): List<Any?> = Json.parse(res.body).asJsonList()!!
    }

    @Test
    fun healthIsOpenAndHasCorsForSkyfreeOrigin() {
        val f = Fixture()
        val origin = "https://skyfree-fresh-kpm02v.freebuff.site"
        val res = f.router.handle(f.req("GET", "/health", token = null, origin = origin))
        assertEquals(200, res.status)
        val body = f.json(res)
        assertEquals(true, body["ok"])
        assertEquals("Skyfree Bridge", body["name"])
        assertEquals("1.0.0", body["version"])
        assertEquals(origin, res.headers["Access-Control-Allow-Origin"])
        assertTrue(res.headers["Content-Type"]!!.startsWith("application/json"))
    }

    @Test
    fun everyProtectedEndpointRefusesMissingOrWrongToken() {
        val f = Fixture()
        val endpoints = listOf(
            "GET" to "/bridge/info", "GET" to "/observe", "POST" to "/act", "POST" to "/ask_user",
            "GET" to "/notifications", "POST" to "/notifications/act", "POST" to "/screenshot", "POST" to "/stop",
        )
        for ((method, path) in endpoints) {
            val missing = f.router.handle(f.req(method, path, token = null))
            assertEquals("missing token $path", 401, missing.status)
            assertEquals("unauthorized", f.json(missing)["error"])
            val wrong = f.router.handle(f.req(method, path, token = "wrong"))
            assertEquals("wrong token $path", 401, wrong.status)
        }
        assertTrue(f.backend.acts.isEmpty())
    }

    @Test
    fun preflightOptionsNeedsNoTokenAndListsHeaders() {
        val f = Fixture()
        val origin = "https://skyfree-882u3k.freebuff.site"
        val res = f.router.handle(
            f.req(
                "OPTIONS", "/act", token = null, origin = origin,
                extraHeaders = mapOf(
                    "access-control-request-method" to "POST",
                    "access-control-request-headers" to "content-type,x-bridge-token",
                    "access-control-request-private-network" to "true",
                ),
            )
        )
        assertEquals(204, res.status)
        assertEquals(origin, res.headers["Access-Control-Allow-Origin"])
        assertEquals("Authorization, Content-Type, X-Bridge-Token", res.headers["Access-Control-Allow-Headers"])
        assertEquals("true", res.headers["Access-Control-Allow-Private-Network"])
        assertEquals("GET, POST, OPTIONS", res.headers["Access-Control-Allow-Methods"])
        assertEquals("", res.body)
    }

    @Test
    fun bridgeInfoHasProtocolFieldsAndLiveAllowlist() {
        val f = Fixture()
        val res = f.router.handle(f.req("GET", "/bridge/info", origin = "https://evil.example"))
        assertEquals(200, res.status)
        val body = f.json(res)
        assertEquals(setOf("name", "version", "capabilities", "apps_allowlist"), body.keys)
        assertEquals("Skyfree Bridge", body["name"])
        assertEquals("1.0.0", body["version"])
        assertTrue(body["capabilities"] is List<*>)
        assertEquals(f.allowlist.list(), body["apps_allowlist"])
        assertFalse(res.headers.containsKey("Access-Control-Allow-Origin"))
    }

    @Test
    fun observeShapeResetsStepLimitOnlyOnFullObserve() {
        val f = Fixture()
        f.limiter.consume()
        f.limiter.consume()
        val full = f.router.handle(f.req("GET", "/observe"))
        assertEquals(200, full.status)
        val body = f.json(full)
        assertEquals(setOf("screen_id", "app", "activity", "elements", "keyboard_open"), body.keys)
        assertEquals("s1", body["screen_id"])
        assertEquals(0, f.limiter.used())

        f.limiter.consume()
        val diff = f.router.handle(f.req("GET", "/observe", query = mapOf("since" to "s1")))
        assertEquals(200, diff.status)
        assertEquals("s1", f.backend.lastSince)
        assertEquals(1, f.limiter.used())
    }

    @Test
    fun allowlistIsEnforcedForTapAndOpenApp() {
        val f = Fixture()
        f.backend.app = "com.evil.app"
        val tap = f.router.handle(f.req("POST", "/act", body = Json.obj("action" to "tap", "ref" to "e1")))
        assertEquals(403, tap.status)
        assertEquals("app_not_allowed", f.json(tap)["error"])
        assertTrue(f.backend.acts.isEmpty())

        val openEvil = f.router.handle(f.req("POST", "/act", body = Json.obj("action" to "open_app", "package" to "com.evil.app")))
        assertEquals(403, openEvil.status)
        assertTrue(f.backend.acts.isEmpty())

        val openFuzzyEvil = f.router.handle(f.req("POST", "/act", body = Json.obj("action" to "open_app", "name" to "Evil")))
        assertEquals(403, openFuzzyEvil.status)
        assertTrue(f.backend.acts.isEmpty())

        val openGood = f.router.handle(f.req("POST", "/act", body = Json.obj("action" to "open_app", "name" to "Settings")))
        assertEquals(200, openGood.status)
        assertEquals("com.android.settings", f.backend.acts.last()["package"])
    }

    @Test
    fun destructiveTapNeedsConfirmAndOneTimeGestureToken() {
        val f = Fixture()
        f.backend.targets["e1"] = ElementInfo("e1", "com.android.chrome", "Send message", "", false)
        val plain = f.router.handle(f.req("POST", "/act", body = Json.obj("action" to "tap", "ref" to "e1")))
        assertEquals(403, plain.status)
        assertEquals("confirm_required", f.json(plain)["error"])
        assertTrue(f.backend.acts.isEmpty())

        val noToken = f.router.handle(f.req("POST", "/act", body = Json.obj("action" to "tap", "ref" to "e1", "confirm" to true)))
        assertEquals(403, noToken.status)
        assertTrue(f.backend.acts.isEmpty())

        val token = f.gestures.issue()
        val ok = f.router.handle(f.req("POST", "/act", body = Json.obj("action" to "tap", "ref" to "e1", "confirm" to true, "gesture_token" to token)))
        assertEquals(200, ok.status)
        assertEquals(1, f.backend.acts.size)

        val replay = f.router.handle(f.req("POST", "/act", body = Json.obj("action" to "tap", "ref" to "e1", "confirm" to true, "gesture_token" to token)))
        assertEquals(403, replay.status)
        assertEquals(1, f.backend.acts.size)
        assertTrue(f.sink.lines.any { it.contains("\"result\":\"denied:confirm_required\"") })
    }

    @Test
    fun normalTapNeedsNoConfirm() {
        val f = Fixture()
        f.backend.targets["e2"] = ElementInfo("e2", "com.android.chrome", "Open", "Settings", false)
        val res = f.router.handle(f.req("POST", "/act", body = Json.obj("action" to "tap", "ref" to "e2")))
        assertEquals(200, res.status)
        assertEquals(true, f.json(res)["ok"])
        assertEquals(1, f.backend.acts.size)
        val line = Json.parse(f.sink.lines.last()).asJsonMap()!!
        assertEquals("tap", line["action"])
        assertEquals("com.android.chrome", line["app"])
        assertEquals("e2", line["ref"])
        assertEquals("ok", line["result"])
    }

    @Test
    fun passwordFieldCannotBeTappedWithoutGesture() {
        val f = Fixture()
        f.backend.targets["ePw"] = ElementInfo("ePw", "com.android.chrome", ElementSerializer.REDACTED, "", true)
        val plain = f.router.handle(f.req("POST", "/act", body = Json.obj("action" to "tap", "ref" to "ePw")))
        assertEquals(403, plain.status)
        assertTrue(f.backend.acts.isEmpty())
        val token = f.gestures.issue()
        val ok = f.router.handle(f.req("POST", "/act", body = Json.obj("action" to "tap", "ref" to "ePw", "confirm" to true, "gesture_token" to token)))
        assertEquals(200, ok.status)
    }

    @Test
    fun typedTextAndPasswordsNeverReachTheAuditLog() {
        val f = Fixture()
        f.backend.targets["ePw"] = ElementInfo("ePw", "com.android.chrome", ElementSerializer.REDACTED, "", true)
        val res = f.router.handle(
            f.req("POST", "/act", body = Json.obj("action" to "type", "ref" to "ePw", "text" to "hunter2"))
        )
        assertEquals(200, res.status)
        // The action reaches the backend, but the audit log holds only meta.
        assertEquals("hunter2", f.backend.acts.last()["text"])
        val all = f.sink.lines.joinToString("\n")
        assertFalse(all.contains("hunter2"))
        assertFalse(all.contains(ElementSerializer.REDACTED))
        for (line in f.sink.lines) {
            val entry = Json.parse(line).asJsonMap()!!
            assertEquals(setOf("ts", "action", "app", "ref", "result"), entry.keys)
        }
        // Serialized observe data would also redact the field (Bridge-side redaction).
        val element = ElementSerializer.serialize(
            "s1", "com.android.chrome", "Main", false,
            listOf(object : NodeSnapshot {
                override val viewId: String? = "pw"
                override val className: String? = "android.widget.EditText"
                override val text: String? = "hunter2"
                override val contentDescription: String? = "Password"
                override val bounds: List<Int> = listOf(0, 0, 10, 10)
                override val clickable: Boolean = true
                override val editable: Boolean = true
                override val password: Boolean = true
                override val visible: Boolean = true
                override val children: List<NodeSnapshot> = emptyList()
            }),
            RefRegistry(),
        )
        assertFalse(Json.stringify(element.toMap()).contains("hunter2"))
        assertEquals(ElementSerializer.REDACTED, element.elements.first().text)
    }

    @Test
    fun stepLimitIsTwelveAndFullObserveStartsANewTask() {
        val f = Fixture()
        for (i in 1..12) {
            val res = f.router.handle(f.req("POST", "/act", body = Json.obj("action" to "wait", "ms" to 1)))
            assertEquals("step $i", 200, res.status)
        }
        val over = f.router.handle(f.req("POST", "/act", body = Json.obj("action" to "wait", "ms" to 1)))
        assertEquals(429, over.status)
        assertEquals("step_limit", f.json(over)["error"])
        assertEquals(12, f.backend.acts.size)

        val observe = f.router.handle(f.req("GET", "/observe"))
        assertEquals(200, observe.status)
        assertEquals(0, f.limiter.used())
        val again = f.router.handle(f.req("POST", "/act", body = Json.obj("action" to "wait", "ms" to 1)))
        assertEquals(200, again.status)
        assertEquals(13, f.backend.acts.size)
    }

    @Test
    fun askUserPausesThenBlocksActObserveAndScreenshotUntilContinue() {
        val f = Fixture()
        val result = AtomicReference<HttpResponse>()
        val done = CountDownLatch(1)
        val thread = Thread {
            result.set(
                f.router.handle(
                    f.req("POST", "/ask_user", body = Json.obj("reason" to "login", "prompt" to "Please sign in"))
                )
            )
            done.countDown()
        }
        thread.start()
        val deadline = System.currentTimeMillis() + 3000
        while (!f.gate.isPaused && System.currentTimeMillis() < deadline) Thread.sleep(5)
        assertTrue("ask_user must pause", f.gate.isPaused)
        assertTrue(f.backend.paused)

        val act = f.router.handle(f.req("POST", "/act", body = Json.obj("action" to "wait", "ms" to 1)))
        assertEquals(409, act.status)
        assertEquals("paused", f.json(act)["error"])
        val observe = f.router.handle(f.req("GET", "/observe"))
        assertEquals(409, observe.status)
        val shot = f.router.handle(f.req("POST", "/screenshot"))
        assertEquals(409, shot.status)
        val again = f.router.handle(f.req("POST", "/ask_user", body = Json.obj("reason" to "other", "prompt" to "x")))
        assertEquals(409, again.status)
        assertTrue(f.backend.acts.isEmpty())

        assertTrue(f.gate.allow())
        assertTrue(done.await(2, TimeUnit.SECONDS))
        thread.join(1000)
        val res = result.get()
        assertEquals(200, res.status)
        val body = f.json(res)
        assertEquals(true, body["ok"])
        assertEquals(true, body["allowed"])
        assertEquals(false, body["done"])
        val gesture = body["gesture_token"] as? String
        assertNotNull(gesture)
        assertFalse(f.gate.isPaused)
        assertFalse(f.backend.paused)
        assertTrue(f.backend.resumed >= 1)

        // After Continue, actions and screenshots work again.
        val shot2 = f.router.handle(f.req("POST", "/screenshot"))
        assertEquals(200, shot2.status)
        val act2 = f.router.handle(f.req("POST", "/act", body = Json.obj("action" to "wait", "ms" to 1)))
        assertEquals(200, act2.status)
        // The gesture token from ask_user is one-time.
        assertTrue(f.gestures.consume(gesture))
        assertFalse(f.gestures.consume(gesture))
    }

    @Test
    fun askUserDenyReturnsAllowedFalseDoneTrue() {
        val f = Fixture()
        val result = AtomicReference<HttpResponse>()
        val done = CountDownLatch(1)
        val thread = Thread {
            result.set(
                f.router.handle(
                    f.req("POST", "/ask_user", body = Json.obj("reason" to "payment", "prompt" to "Pay 5 dollars"))
                )
            )
            done.countDown()
        }
        thread.start()
        val deadline = System.currentTimeMillis() + 3000
        while (!f.gate.isPaused && System.currentTimeMillis() < deadline) Thread.sleep(5)
        assertTrue(f.gate.stop())
        assertTrue(done.await(2, TimeUnit.SECONDS))
        val body = f.json(result.get())
        assertEquals(true, body["ok"])
        assertEquals(false, body["allowed"])
        assertEquals(true, body["done"])
        assertFalse(f.gate.isPaused)
    }

    @Test
    fun askUserValidatesReasonAndJson() {
        val f = Fixture()
        val badReason = f.router.handle(f.req("POST", "/ask_user", body = Json.obj("reason" to "hack", "prompt" to "x")))
        assertEquals(400, badReason.status)
        assertEquals("bad_reason", f.json(badReason)["error"])
        val badJson = HttpRequest("POST", "/act", headers = mapOf("x-bridge-token" to "test-token"), body = "{not json")
        val res = f.router.handle(badJson)
        assertEquals(400, res.status)
        assertEquals("bad_json", f.json(res)["error"])
    }

    @Test
    fun notificationsListOptInAndReplyNeedsConfirm() {
        val f = Fixture()
        f.policy.optIn("com.android.chrome")
        f.backend.notificationOwners["n1"] = "com.android.chrome"
        f.backend.notificationOwners["n2"] = "com.evil.app"
        f.backend.notificationItems = listOf(
            Json.obj("id" to "n1", "app" to "com.android.chrome", "title" to "T", "text" to "X", "ts" to 5L),
            Json.obj("id" to "n2", "app" to "com.evil.app", "title" to "E", "text" to "Y", "ts" to 6L),
        )
        val list = f.router.handle(f.req("GET", "/notifications"))
        assertEquals(200, list.status)
        val items = f.jsonList(list)
        assertEquals(1, items.size)
        val item = items[0] as Map<*, *>
        assertEquals(setOf("id", "app", "title", "text", "ts"), item.keys)
        assertEquals("n1", item["id"])

        val dismissedOther = f.router.handle(f.req("POST", "/notifications/act", body = Json.obj("id" to "n2", "action" to "dismiss")))
        assertEquals(403, dismissedOther.status)
        assertEquals("app_not_opted_in", f.json(dismissedOther)["error"])

        val replyNoConfirm = f.router.handle(f.req("POST", "/notifications/act", body = Json.obj("id" to "n1", "action" to "reply", "text" to "Hi")))
        assertEquals(403, replyNoConfirm.status)
        assertEquals("confirm_required", f.json(replyNoConfirm)["error"])
        assertTrue(f.backend.notificationActs.isEmpty())

        val replyEmpty = f.router.handle(f.req("POST", "/notifications/act", body = Json.obj("id" to "n1", "action" to "reply", "text" to "  ")))
        assertEquals(400, replyEmpty.status)
        assertEquals("reply_text_required", f.json(replyEmpty)["error"])

        val token = f.gestures.issue()
        val replyOk = f.router.handle(
            f.req(
                "POST", "/notifications/act",
                body = Json.obj("id" to "n1", "action" to "reply", "text" to "Hi", "confirm" to true, "gesture_token" to token),
            )
        )
        assertEquals(200, replyOk.status)
        assertEquals("Hi", f.backend.notificationActs.last()["text"])
        // Same gesture token cannot be reused.
        val token2Replay = f.gestures.consume(token)
        assertFalse(token2Replay)

        val dismiss = f.router.handle(f.req("POST", "/notifications/act", body = Json.obj("id" to "n1", "action" to "dismiss")))
        assertEquals(200, dismiss.status)

        val unknown = f.router.handle(f.req("POST", "/notifications/act", body = Json.obj("id" to "missing", "action" to "open")))
        assertEquals(404, unknown.status)
        val badAction = f.router.handle(f.req("POST", "/notifications/act", body = Json.obj("id" to "n1", "action" to "send")))
        assertEquals(400, badAction.status)
    }

    @Test
    fun screenshotMatchesShapeAndRespectsAllowlist() {
        val f = Fixture()
        val ok = f.router.handle(f.req("POST", "/screenshot"))
        assertEquals(200, ok.status)
        val body = f.json(ok)
        assertEquals(10L, body["width"])
        assertEquals(20L, body["height"])
        assertEquals("AAA", body["base64"])
        assertEquals("/tmp/a.png", body["path"])
        f.backend.app = "com.evil.app"
        val denied = f.router.handle(f.req("POST", "/screenshot"))
        assertEquals(403, denied.status)
        assertEquals("app_not_allowed", f.json(denied)["error"])
    }

    @Test
    fun stopResetsLimiterAndSignalsBackend() {
        val f = Fixture()
        repeat(4) { f.limiter.consume() }
        f.gestures.issue()
        val res = f.router.handle(f.req("POST", "/stop", body = Json.obj()))
        assertEquals(200, res.status)
        assertEquals(true, f.json(res)["ok"])
        assertTrue(f.backend.stopped)
        assertEquals(0, f.limiter.used())
        assertFalse(f.gestures.consume(null))
        val line = Json.parse(f.sink.lines.last()).asJsonMap()!!
        assertFalse(line.containsKey("text"))
    }

    @Test
    fun unknownRouteIs404() {
        val f = Fixture()
        val res = f.router.handle(f.req("GET", "/does-not-exist"))
        assertEquals(404, res.status)
        assertEquals("not_found", f.json(res)["error"])
    }
}

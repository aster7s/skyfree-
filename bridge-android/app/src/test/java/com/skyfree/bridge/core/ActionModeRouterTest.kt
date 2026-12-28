package com.skyfree.bridge.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

private class ActionFakeBackend : BridgeBackend {
    var app: String = "com.android.chrome"
    val acts = ArrayList<Map<String, Any?>>()
    var stopped = false
    val targets = HashMap<String, ElementInfo>()

    override fun info(): Map<String, Any?> = Json.obj(
        "name" to "Fake", "version" to "1.1.0",
        "capabilities" to listOf("observe", "act", "act_batch", "foreground", "frame_diff"),
        "apps_allowlist" to emptyList<String>(),
    )
    override fun currentApp(): String = app
    override fun currentActivity(): String = "MainActivity"
    override fun observe(since: String?): Map<String, Any?> = Json.obj(
        "screen_id" to "s1", "app" to app, "activity" to "MainActivity",
        "elements" to emptyList<Map<String, Any?>>(), "keyboard_open" to false,
    )
    override fun act(body: Map<String, Any?>): Map<String, Any?> {
        acts.add(LinkedHashMap(body))
        return Json.obj(
            "ok" to true, "action" to body["action"], "ref" to body["ref"],
            "count" to body["count"], "merged" to (body["merge_taps"] == true), "gestures" to 1,
        )
    }
    override fun screenshot(): Map<String, Any?> = Json.obj("ok" to true, "base64" to "AAA", "width" to 10, "height" to 20)
    override fun notifications(): List<Map<String, Any?>> = emptyList()
    override fun notificationApp(id: String): String? = null
    override fun notificationAct(body: Map<String, Any?>): Map<String, Any?> = Json.obj("ok" to true)
    override fun findTarget(ref: String?): ElementInfo? = targets[ref]
    override fun resolvePackage(packageOrName: String): String? = when (packageOrName.lowercase()) {
        "settings" -> "com.android.settings"
        "chrome" -> "com.android.chrome"
        "wechat" -> "com.tencent.mm"
        else -> null
    }
    override fun stop(): Map<String, Any?> { stopped = true; return Json.obj("ok" to true) }
}

class ActionModeRouterTest {
    private class Fixture {
        val tokenAuth = TokenAuth("test-token")
        val allowlist = AppAllowlist(listOf("com.android.chrome", "com.android.settings"))
        val limiter = StepLimiter(12)
        val actionLimiter = StepLimiter(ActionBatch.STEP_CAP)
        val rate = TapRateLimiter(40)
        val gate = AskUserGate()
        val gestures = GestureTokens()
        val sink = MemoryAuditSink()
        val audit = AuditLog(sink, clock = { 1000L })
        val backend = ActionFakeBackend()
        val router = HttpRouter(
            tokenAuth = tokenAuth,
            allowlist = allowlist,
            stepLimiter = limiter,
            askGate = gate,
            gestureTokens = gestures,
            audit = audit,
            notifications = NotificationPolicy(),
            backend = backend,
            version = "1.1.0",
            actionStepLimiter = actionLimiter,
            tapRateLimiter = rate,
        )

        fun req(method: String, path: String, body: Any? = null, token: String? = "test-token"): HttpRequest {
            val headers = LinkedHashMap<String, String>()
            if (token != null) headers["x-bridge-token"] = token
            val payload = when (body) {
                null -> ""
                is String -> body
                else -> Json.stringify(body)
            }
            if (payload.isNotEmpty()) headers["content-type"] = "application/json"
            return HttpRequest(method, path, emptyMap(), headers, payload)
        }
        fun json(res: HttpResponse): Map<String, Any?> = Json.parse(res.body).asJsonMap()!!
    }

    @Test
    fun newEndpointsRequireToken() {
        val f = Fixture()
        for ((method, path) in listOf("POST" to "/act_batch", "GET" to "/foreground", "POST" to "/frame_diff", "POST" to "/ocr")) {
            assertEquals("missing token $path", 401, f.router.handle(f.req(method, path, token = null)).status)
            assertEquals("wrong token $path", 401, f.router.handle(f.req(method, path, token = "nope")).status)
        }
    }

    @Test
    fun foregroundReturnsPackageAndActivity() {
        val f = Fixture()
        f.backend.app = "com.android.settings"
        val res = f.router.handle(f.req("GET", "/foreground"))
        assertEquals(200, res.status)
        val body = f.json(res)
        assertEquals(true, body["ok"])
        assertEquals("com.android.settings", body["package"])
        assertEquals("MainActivity", body["activity"])
    }

    @Test
    fun frameDiffAndOcrReportUnavailableByDefault() {
        val f = Fixture()
        val fd = f.router.handle(f.req("POST", "/frame_diff", mapOf("scale" to 0.3)))
        assertEquals(200, fd.status)
        assertEquals(false, f.json(fd)["changed"])
        assertEquals(0.0, (f.json(fd)["diff_ratio"] as Number).toDouble(), 0.0001)
        val ocr = f.router.handle(f.req("POST", "/ocr", mapOf("scale" to 1.0)))
        assertEquals(200, ocr.status)
        assertEquals("unavailable", f.json(ocr)["error"])
        assertTrue((f.json(ocr)["boxes"] as List<*>).isEmpty())
    }

    @Test
    fun actBatchRunsSequentiallyWithGapAndMergedTaps() {
        val f = Fixture()
        val body = mapOf(
            "gap_ms" to 15,
            "merge_taps" to true,
            "actions" to listOf(
                mapOf("action" to "tap", "ref" to "e1", "count" to 5),
                mapOf("action" to "wait", "ms" to 1),
            ),
        )
        val res = f.router.handle(f.req("POST", "/act_batch", body))
        assertEquals(200, res.status)
        val out = f.json(res)
        assertEquals(true, out["ok"])
        assertEquals(5L, out["taps"])
        assertEquals(1L, out["gestures"])
        assertEquals(true, out["merged"])
        assertEquals(15L, out["gap_ms"])
        assertEquals(200L, out["step_cap"])
        assertEquals(6L, out["steps_used"])
        assertTrue((out["actual_rate"] as Number).toDouble() <= 40.0)
        assertEquals(2, f.backend.acts.size)
        // N taps packed into ONE backend gesture call with merge_taps + count.
        assertEquals(true, f.backend.acts[0]["merge_taps"])
        assertEquals(5, f.backend.acts[0]["count"])
        assertEquals("wait", f.backend.acts[1]["action"])
    }

    @Test
    fun actBatchAcceptsRawArrayAndClampsGap() {
        val f = Fixture()
        val res = f.router.handle(f.req("POST", "/act_batch", listOf(mapOf("action" to "wait", "ms" to 1))))
        assertEquals(200, res.status)
        assertEquals(40L, f.json(res)["gap_ms"])
        val low = f.router.handle(f.req("POST", "/act_batch", mapOf("gap_ms" to 1, "actions" to listOf(mapOf("action" to "wait", "ms" to 1)))))
        assertEquals(15L, f.json(low)["gap_ms"])
        val high = f.router.handle(f.req("POST", "/act_batch", mapOf("gap_ms" to 9999, "actions" to listOf(mapOf("action" to "wait", "ms" to 1)))))
        assertEquals(200L, f.json(high)["gap_ms"])
    }

    @Test
    fun actBatchEnforcesActionStepCapTwoHundredAndStopResets() {
        val f = Fixture()
        // consume 199 with one merged tap of 10 + 189 waits? Use limiter directly then router.
        assertTrue(f.actionLimiter.consumeMany(199))
        val ok = f.router.handle(f.req("POST", "/act_batch", mapOf("actions" to listOf(mapOf("action" to "tap", "ref" to "e1", "count" to 1)))))
        assertEquals(200, ok.status)
        val over = f.router.handle(f.req("POST", "/act_batch", mapOf("actions" to listOf(mapOf("action" to "tap", "ref" to "e1", "count" to 1)))))
        assertEquals(429, over.status)
        assertEquals("step_limit", f.json(over)["error"])
        assertEquals(200L, f.json(over)["step_cap"])
        // Full observe resets the Action Mode cap; /stop resets too.
        f.router.handle(f.req("GET", "/observe"))
        assertEquals(0, f.actionLimiter.used())
        f.actionLimiter.consumeMany(50)
        f.router.handle(f.req("POST", "/stop", mapOf<String, Any?>()))
        assertEquals(0, f.actionLimiter.used())
        assertEquals(true, f.backend.stopped)
    }

    @Test
    fun actBatchRefusesWeChatQQAndBanking() {
        val f = Fixture()
        val wechat = f.router.handle(f.req("POST", "/act_batch", mapOf("actions" to listOf(mapOf("action" to "open_app", "package" to "com.tencent.mm")))))
        assertEquals(403, wechat.status)
        assertEquals("app_refused", f.json(wechat)["error"])
        val named = f.router.handle(f.req("POST", "/act_batch", mapOf("actions" to listOf(mapOf("action" to "open_app", "name" to "WeChat")))))
        assertEquals(403, named.status)
        assertEquals("app_refused", f.json(named)["error"])
        val single = f.router.handle(f.req("POST", "/act", mapOf("action" to "open_app", "package" to "com.tencent.mobileqq")))
        assertEquals(403, single.status)
        assertEquals("app_refused", f.json(single)["error"])
        val bank = f.router.handle(f.req("POST", "/act", mapOf("action" to "open_app", "package" to "com.example.bankapp")))
        assertEquals(403, bank.status)
        assertEquals("app_refused", f.json(bank)["error"])
        assertTrue(f.backend.acts.isEmpty())
    }

    @Test
    fun actBatchNeedsConfirmForDestructiveAndPasswordTaps() {
        val f = Fixture()
        f.backend.targets["send"] = ElementInfo("send", "com.android.chrome", "Send", "Send message", false)
        f.backend.targets["pw"] = ElementInfo("pw", "com.android.chrome", ElementSerializer.REDACTED, "", true)
        val denied = f.router.handle(f.req("POST", "/act_batch", mapOf("actions" to listOf(mapOf("action" to "tap", "ref" to "send")))))
        assertEquals(403, denied.status)
        assertEquals("confirm_required", f.json(denied)["error"])
        val deniedPw = f.router.handle(f.req("POST", "/act_batch", mapOf("actions" to listOf(mapOf("action" to "tap", "ref" to "pw")))))
        assertEquals(403, deniedPw.status)
        assertTrue(f.backend.acts.isEmpty())
        val token = f.gestures.issue()
        val ok = f.router.handle(f.req("POST", "/act_batch", mapOf("actions" to listOf(mapOf("action" to "tap", "ref" to "send", "confirm" to true, "gesture_token" to token)))))
        assertEquals(200, ok.status)
        assertEquals(1, f.backend.acts.size)
        // The gesture token is one-time.
        val token2 = f.gestures.issue()
        val ok2 = f.router.handle(f.req("POST", "/act_batch", mapOf("actions" to listOf(mapOf("action" to "tap", "ref" to "pw", "confirm" to true, "gesture_token" to token2)))))
        assertEquals(200, ok2.status)
        val replay = f.router.handle(f.req("POST", "/act_batch", mapOf("actions" to listOf(mapOf("action" to "tap", "ref" to "pw", "confirm" to true, "gesture_token" to token2)))))
        assertEquals(403, replay.status)
    }

    @Test
    fun actBatchRejectsBadInputAndAuditHasNoTextPasswords() {
        val f = Fixture()
        assertEquals(400, f.router.handle(f.req("POST", "/act_batch", "{not json")).status)
        assertEquals(400, f.router.handle(f.req("POST", "/act_batch", mapOf("actions" to emptyList<Any>()))).status)
        assertEquals(400, f.router.handle(f.req("POST", "/act_batch", mapOf("actions" to listOf(mapOf("action" to "hack"))))).status)
        val big = (1..51).map { mapOf("action" to "wait", "ms" to 0) }
        val tooLong = f.router.handle(f.req("POST", "/act_batch", mapOf("actions" to big)))
        assertEquals(400, tooLong.status)
        assertEquals("batch_too_long", f.json(tooLong)["error"])
        val res = f.router.handle(f.req("POST", "/act_batch", mapOf("actions" to listOf(mapOf("action" to "type", "text" to "hunter2-secret")))))
        assertEquals(200, res.status)
        val all = f.sink.lines.joinToString("\n")
        assertFalse(all.contains("hunter2"))
        for (line in f.sink.lines) {
            val entry = Json.parse(line).asJsonMap()!!
            assertEquals(setOf("ts", "action", "app", "ref", "result"), entry.keys)
        }
    }

    @Test
    fun screenshotAcceptsScaleAndFormat() {
        val f = Fixture()
        val res = f.router.handle(f.req("POST", "/screenshot", mapOf("scale" to 0.5, "format" to "jpeg")))
        assertEquals(200, res.status)
        val body = f.json(res)
        assertEquals(10L, body["width"])
        assertNotNull(body["base64"])
    }

    @Test
    fun tapRateLimiterCapsFortyPerSecond() {
        var now = 0L
        val limiter = TapRateLimiter(40, clock = { now })
        val waits = ArrayList<Long>()
        for (i in 0 until 40) {
            val w = limiter.acquire(1)
            waits.add(w)
            now += w
        }
        // 41st tap must wait for the 1-second window.
        val w41 = limiter.acquire(1)
        assertTrue("41st tap should wait, got $w41", w41 > 0)
        assertTrue(limiter.ratePerSec() <= 40.0)
        limiter.reset()
        assertEquals(0.0, limiter.ratePerSec(), 0.001)
    }
}

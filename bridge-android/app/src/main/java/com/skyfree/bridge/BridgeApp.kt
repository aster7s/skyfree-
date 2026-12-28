package com.skyfree.bridge

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Base64
import com.skyfree.bridge.core.AppAllowlist
import com.skyfree.bridge.core.StepLimiter
import com.skyfree.bridge.core.AuditLog
import com.skyfree.bridge.core.BridgeBackend
import com.skyfree.bridge.core.ElementInfo
import com.skyfree.bridge.core.FileAuditSink
import com.skyfree.bridge.core.GestureTokens
import com.skyfree.bridge.core.HttpRouter
import com.skyfree.bridge.core.Json
import com.skyfree.bridge.core.NotificationPolicy
import com.skyfree.bridge.core.TokenAuth
import java.io.File
import java.io.FileOutputStream
import java.lang.ref.WeakReference

class BridgeApp : Application() {
    override fun onCreate() {
        super.onCreate()
        BridgeRuntime.init(this)
    }
}

// Process-wide state. The token is made again on every process start, so it
// rotates on app or server restart.
object BridgeRuntime {
    const val VERSION = "1.1.0"
    const val DEFAULT_PORT = 8765
    private const val PREFS = "skyfree_bridge"

    lateinit var context: Context
        private set
    @Volatile
    private var initialized = false

    val tokenAuth = TokenAuth()
    val allowlist = AppAllowlist()
    val notificationPolicy = NotificationPolicy()
    val stepLimiter = StepLimiter(12)
    val actionStepLimiter = StepLimiter(200)
    val askGate = com.skyfree.bridge.core.AskUserGate()
    val gestureTokens = GestureTokens()
    lateinit var audit: AuditLog
        private set
    lateinit var backend: AndroidBridgeBackend
        private set
    lateinit var router: HttpRouter
        private set

    @Volatile
    var server: BridgeHttpServer? = null
        private set
    @Volatile
    var serverPort = DEFAULT_PORT
    @Volatile
    var lastError: String? = null
    @Volatile
    var mediaProjection: MediaProjection? = null
    @Volatile
    var lastStep: String = ""

    private var accRef: WeakReference<BridgeAccessibilityService>? = null
    @Volatile
    var notifier: BridgeNotificationListenerService? = null

    val isServerRunning: Boolean get() = server?.isRunning == true
    val isAccessibilityConnected: Boolean get() = accRef?.get() != null
    val isNotificationConnected: Boolean get() = notifier != null

    fun init(c: Context) {
        if (initialized) return
        synchronized(this) {
            if (initialized) return
            context = c.applicationContext
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            for (p in prefs.getStringSet("allowlist", null) ?: AppAllowlist.DEFAULT) allowlist.add(p)
            for (p in prefs.getStringSet("notifications", null) ?: emptySet()) notificationPolicy.optIn(p)
            audit = AuditLog(FileAuditSink(File(context.filesDir, "bridge-audit.jsonl")))
            backend = AndroidBridgeBackend()
            router = HttpRouter(
                tokenAuth = tokenAuth,
                allowlist = allowlist,
                stepLimiter = stepLimiter,
                askGate = askGate,
                gestureTokens = gestureTokens,
                audit = audit,
                notifications = notificationPolicy,
                backend = backend,
                version = VERSION,
                actionStepLimiter = actionStepLimiter,
            )
            initialized = true
        }
    }

    fun saveAllowlist() {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putStringSet("allowlist", allowlist.list().toSet()).apply()
    }

    fun saveNotifications() {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putStringSet("notifications", notificationPolicy.list().toSet()).apply()
    }

    fun attachAccessibility(service: BridgeAccessibilityService) {
        accRef = WeakReference(service)
        broadcast("status", Json.obj("accessibility" to true))
    }

    fun detachAccessibility(service: BridgeAccessibilityService) {
        if (accRef?.get() === service) accRef = null
        broadcast("status", Json.obj("accessibility" to false))
    }

    fun attachNotifier(service: BridgeNotificationListenerService) {
        notifier = service
        broadcast("status", Json.obj("notifications" to true))
    }

    fun detachNotifier(service: BridgeNotificationListenerService) {
        if (notifier === service) notifier = null
        broadcast("status", Json.obj("notifications" to false))
    }

    fun accessibility(): BridgeAccessibilityService? = accRef?.get()

    fun startServer(): Boolean {
        init(context)
        if (isServerRunning) return true
        val s = BridgeHttpServer(serverPort, router, tokenAuth)
        return try {
            s.start()
            server = s
            lastError = null
            broadcast("status", Json.obj("server" to true, "port" to serverPort))
            true
        } catch (e: Exception) {
            lastError = e.message ?: "bind_failed"
            null
            false
        }
    }

    fun stopServer() {
        server?.stop()
        server = null
        broadcast("status", Json.obj("server" to false))
    }

    fun broadcast(type: String, payload: Map<String, Any?> = emptyMap()) {
        server?.broadcast(type, payload)
    }

    fun setStep(step: String) {
        lastStep = step
        val text = if (step.isBlank()) "Ready" else step
        OverlayBubble.updateStatus(context, text)
        BridgeForegroundService.instance?.showNormal(text)
        broadcast("step", Json.obj("step" to step))
    }

    fun rotateToken(): String {
        val t = tokenAuth.rotate()
        broadcast("token_rotated", emptyMap())
        return t
    }
}

class AndroidBridgeBackend : BridgeBackend {
    private fun acc(): BridgeAccessibilityService? = BridgeRuntime.accessibility()
    private fun notif(): BridgeNotificationListenerService? = BridgeRuntime.notifier

    override fun info(): Map<String, Any?> {
        val caps = ArrayList<String>()
        val service = acc()
        if (service != null) {
            caps.add("observe")
            caps.add("act")
            caps.add("act_batch")
            caps.add("foreground")
            caps.add("frame_diff")
            if (Build.VERSION.SDK_INT >= 30 || BridgeRuntime.mediaProjection != null) caps.add("screenshot")
        }
        if (notif() != null) caps.add("notifications")
        return Json.obj(
            "name" to "Skyfree Bridge",
            "version" to BridgeRuntime.VERSION,
            "capabilities" to caps,
            "apps_allowlist" to BridgeRuntime.allowlist.list(),
            "action_step_cap" to BridgeRuntime.actionStepLimiter.maxSteps,
            "target_tap_gap_ms" to 40,
            "max_gestures_per_sec" to 40,
        )
    }

    override fun currentApp(): String = acc()?.currentApp() ?: ""

    override fun currentActivity(): String = acc()?.currentActivity() ?: ""

    override fun foreground(): Map<String, Any?> = Json.obj(
        "ok" to true,
        "package" to currentApp(),
        "activity" to currentActivity(),
    )

    // Frame diff for WebView / Flutter / RN fallback. Samples the screen at a
    // small scale and compares with the previous frame. On demand only.
    private var lastFrame: IntArray? = null
    private var lastFrameWidth = 0
    private var lastFrameHeight = 0

    @Synchronized
    override fun frameDiff(body: Map<String, Any?>): Map<String, Any?> {
        val scale = ((body["scale"] as? Number)?.toFloat() ?: 0.3f).coerceIn(0.05f, 1.0f)
        val shot = screenshot(mapOf("scale" to scale, "format" to "png"))
        if (shot["ok"] != true) {
            val err = shot["error"] as? String ?: "screenshot_failed"
            return Json.obj("ok" to false, "error" to err, "changed" to false, "diff_ratio" to 0.0, "width" to 0, "height" to 0)
        }
        val b64 = shot["base64"] as? String ?: return Json.obj("ok" to false, "error" to "no_frame", "changed" to false, "diff_ratio" to 0.0, "width" to 0, "height" to 0)
        val bytes = try { Base64.decode(b64, Base64.NO_WRAP) } catch (_: Exception) { null }
            ?: return Json.obj("ok" to false, "error" to "bad_frame", "changed" to false, "diff_ratio" to 0.0, "width" to 0, "height" to 0)
        val bmp = try { android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size) } catch (_: Exception) { null }
            ?: return Json.obj("ok" to false, "error" to "bad_frame", "changed" to false, "diff_ratio" to 0.0, "width" to 0, "height" to 0)
        val targetW = (bmp.width * scale).toInt().coerceAtLeast(1)
        val step = (bmp.width / targetW).coerceAtLeast(1)
        val gw = (bmp.width / step).coerceAtLeast(1)
        val gh = (bmp.height / step).coerceAtLeast(1)
        val pixels = IntArray(gw * gh)
        var idx = 0
        var y = 0
        while (y < bmp.height && idx < pixels.size) {
            var x = 0
            while (x < bmp.width && idx < pixels.size) {
                pixels[idx++] = bmp.getPixel(x, y)
                x += step
            }
            y += step
        }
        try { bmp.recycle() } catch (_: Exception) {}
        val prev = lastFrame
        var ratio = 0.0
        if (prev != null && prev.size == pixels.size) {
            var diff = 0
            for (i in pixels.indices) {
                val a = pixels[i]
                val b = prev[i]
                val dr = kotlin.math.abs(((a shr 16) and 0xFF) - ((b shr 16) and 0xFF))
                val dg = kotlin.math.abs(((a shr 8) and 0xFF) - ((b shr 8) and 0xFF))
                val db = kotlin.math.abs((a and 0xFF) - (b and 0xFF))
                if (dr + dg + db > 24) diff++
            }
            ratio = diff.toDouble() / pixels.size.toDouble()
        }
        lastFrame = pixels
        lastFrameWidth = gw
        lastFrameHeight = gh
        return Json.obj(
            "ok" to true,
            "changed" to (prev != null && ratio > 0.004),
            "diff_ratio" to ((ratio * 10000).toLong() / 10000.0),
            "width" to lastFrameWidth,
            "height" to lastFrameHeight,
        )
    }

    // ML Kit OCR is not bundled (keeps the APK small). Brain uses frame_diff.
    override fun ocr(body: Map<String, Any?>): Map<String, Any?> =
        Json.obj("ok" to false, "error" to "unavailable", "text" to "", "boxes" to emptyList<Any?>())

    // On-demand screenshot with optional scale and jpeg format.
    override fun screenshot(body: Map<String, Any?>): Map<String, Any?> {
        val raw = screenshot()
        if (raw["ok"] == false && raw["base64"] == null) return raw
        val scale = ((body["scale"] as? Number)?.toFloat() ?: 1.0f).coerceIn(0.1f, 1.0f)
        val fmt = ((body["format"] as? String) ?: "png").lowercase()
        if (scale >= 0.999f && fmt != "jpeg" && fmt != "jpg") return raw
        val b64 = raw["base64"] as? String ?: return raw
        return try {
            val bytes = Base64.decode(b64, Base64.NO_WRAP)
            val src = android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return raw
            val w = (src.width * scale).toInt().coerceAtLeast(1)
            val h = (src.height * scale).toInt().coerceAtLeast(1)
            val scaled = if (w == src.width && h == src.height) src else android.graphics.Bitmap.createScaledBitmap(src, w, h, true)
            val out = java.io.ByteArrayOutputStream()
            if (fmt == "jpeg" || fmt == "jpg") scaled.compress(android.graphics.Bitmap.CompressFormat.JPEG, 80, out)
            else scaled.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, out)
            val encoded = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
            if (scaled !== src) try { scaled.recycle() } catch (_: Exception) {}
            try { src.recycle() } catch (_: Exception) {}
            Json.obj("ok" to true, "base64" to encoded, "width" to w, "height" to h, "format" to (if (fmt == "jpeg" || fmt == "jpg") "jpeg" else "png"))
        } catch (_: Exception) {
            raw
        }
    }

    override fun observe(since: String?): Map<String, Any?> {
        val service = acc() ?: return Json.obj(
            "screen_id" to "none", "app" to "", "activity" to "",
            "elements" to emptyList<Any?>(), "keyboard_open" to false,
            "error" to "accessibility_not_connected",
        )
        return service.observe(since)
    }

    override fun act(body: Map<String, Any?>): Map<String, Any?> {
        val service = acc() ?: return Json.obj("ok" to false, "error" to "accessibility_not_connected")
        return service.act(body)
    }

    override fun screenshot(): Map<String, Any?> {
        val service = acc()
        if (service != null) {
            val result = service.screenshot()
            if (result["error"] != "screenshot_failed" && result["error"] != "not_supported") return result
        }
        val bitmap = MediaProjectionController.capture(BridgeRuntime.context)
            ?: return Json.obj("ok" to false, "error" to "screenshot_failed", "width" to 0, "height" to 0)
        return ScreenshotStore.save(BridgeRuntime.context, bitmap)
    }

    override fun notifications(): List<Map<String, Any?>> = notif()?.listNotifications() ?: emptyList()

    override fun notificationApp(id: String): String? = notif()?.appForNotification(id)

    override fun notificationAct(body: Map<String, Any?>): Map<String, Any?> {
        val service = notif() ?: return Json.obj("ok" to false, "error" to "notification_service_not_connected")
        return service.act(body)
    }

    override fun findTarget(ref: String?): ElementInfo? = acc()?.findTarget(ref)

    override fun resolvePackage(packageOrName: String): String? {
        val query = packageOrName.trim().lowercase()
        if (query.isEmpty()) return null
        val pm = BridgeRuntime.context.packageManager
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val resolved = pm.queryIntentActivities(intent, 0)
        var best: String? = null
        for (ri in resolved) {
            val pkg = ri.activityInfo?.packageName ?: continue
            val label = try { ri.loadLabel(pm).toString() } catch (_: Exception) { pkg }
            if (pkg.lowercase() == query || label.lowercase() == query) return pkg
            if (best == null && (label.lowercase().contains(query) || pkg.lowercase().contains(query))) best = pkg
        }
        return best
    }

    override fun stop(): Map<String, Any?> {
        lastFrame = null
        acc()?.clearTargets()
        BridgeRuntime.askGate.stop()
        OverlayBubble.hideAsk(BridgeRuntime.context)
        BridgeForegroundService.instance?.showNormal("Stopped")
        return Json.obj("ok" to true)
    }

    override fun onPause(reason: String, prompt: String) {
        BridgeRuntime.setStep("waiting for you")
        val shown = OverlayBubble.showAsk(
            BridgeRuntime.context, reason, prompt,
            onContinue = { BridgeRuntime.askGate.allow() },
            onStop = { BridgeRuntime.askGate.stop() },
        )
        if (!shown) BridgeForegroundService.instance?.showAsk(reason, prompt)
        BridgeRuntime.broadcast("ask_user", Json.obj("reason" to reason, "prompt" to prompt))
    }

    override fun onResume() {
        OverlayBubble.hideAsk(BridgeRuntime.context)
        BridgeForegroundService.instance?.showNormal(if (BridgeRuntime.lastStep.isBlank()) "Ready" else BridgeRuntime.lastStep)
        BridgeRuntime.broadcast("resumed", emptyMap())
    }

    override fun onStep(step: String) {
        BridgeRuntime.setStep(step)
    }
}

object ScreenshotStore {
    fun save(context: Context, bitmap: Bitmap): Map<String, Any?> {
        return try {
            val dir = File(context.filesDir, "screenshots").apply { mkdirs() }
            val file = File(dir, "shot-${System.currentTimeMillis()}.png")
            val scaled = if (bitmap.width > 1280) {
                val h = (bitmap.height.toLong() * 1280 / bitmap.width).toInt().coerceAtLeast(1)
                Bitmap.createScaledBitmap(bitmap, 1280, h, true)
            } else bitmap
            FileOutputStream(file).use { scaled.compress(Bitmap.CompressFormat.PNG, 100, it) }
            val bytes = file.readBytes()
            val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
            Json.obj(
                "ok" to true,
                "path" to file.absolutePath,
                "base64" to b64,
                "width" to scaled.width,
                "height" to scaled.height,
            )
        } catch (e: Exception) {
            Json.obj("ok" to false, "error" to "screenshot_save_failed", "width" to 0, "height" to 0)
        }
    }
}

// Optional MediaProjection fallback. The user grants consent per session in
// MainActivity. The foreground service keeps the mediaProjection type while
// this object holds a projection.
object MediaProjectionController {
    @Volatile
    private var projection: MediaProjection? = null

    fun setProjection(mp: MediaProjection?) {
        clear()
        projection = mp
        mp?.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() {
                if (projection === mp) projection = null
            }
        }, Handler(Looper.getMainLooper()))
        BridgeRuntime.mediaProjection = mp
    }

    fun clear() {
        val old = projection
        projection = null
        BridgeRuntime.mediaProjection = null
        try { old?.stop() } catch (_: Exception) {}
    }

    fun capture(context: Context): Bitmap? {
        val mp = projection ?: return null
        val dm = context.resources.displayMetrics
        val w = dm.widthPixels.coerceAtLeast(1)
        val h = dm.heightPixels.coerceAtLeast(1)
        var reader: ImageReader? = null
        var display: android.hardware.display.VirtualDisplay? = null
        return try {
            val ir = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2)
            reader = ir
            val vd = mp.createVirtualDisplay(
                "skyfree-shot", w, h, dm.densityDpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, ir.surface, null, null,
            )
            display = vd
            Thread.sleep(350)
            val image = ir.acquireLatestImage() ?: return null
            try {
                val plane = image.planes[0]
                val buffer = plane.buffer
                val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                bitmap.copyPixelsFromBuffer(buffer)
                bitmap
            } finally {
                image.close()
            }
        } catch (_: Exception) {
            null
        } finally {
            try { display?.release() } catch (_: Exception) {}
            try { reader?.close() } catch (_: Exception) {}
        }
    }
}

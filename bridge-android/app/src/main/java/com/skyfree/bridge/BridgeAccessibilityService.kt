package com.skyfree.bridge

import android.accessibilityservice.AccessibilityButtonController
import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Path
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.InputType
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import com.skyfree.bridge.core.ElementInfo
import com.skyfree.bridge.core.Json
import com.skyfree.bridge.core.NodeSnapshot
import com.skyfree.bridge.core.ObserveSession
import java.security.MessageDigest
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

// The hands of Skyfree. It reads the window tree, acts with gestures and the
// accessibility API, and redacts password fields before any data leaves.
class BridgeAccessibilityService : AccessibilityService() {
    private val session = ObserveSession()
    private val nodeByRef = LinkedHashMap<String, AccessibilityNodeInfo>()
    @Volatile private var activePackage: String = ""
    @Volatile private var activeActivity: String = ""
    @Volatile private var lastEventPackage: String = ""
    private val buttonCallback = object : AccessibilityButtonController.AccessibilityButtonCallback() {
        override fun onClicked(controller: AccessibilityButtonController) {
            openCommandSheet()
        }

        override fun onAvailabilityChanged(controller: AccessibilityButtonController, available: Boolean) {}
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        BridgeRuntime.attachAccessibility(this)
        try {
            getAccessibilityButtonController().registerAccessibilityButtonCallback(buttonCallback)
        } catch (_: Exception) {}
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        val pkg = event.packageName?.toString() ?: return
        if (pkg == packageName) return
        if (pkg.contains("inputmethod", ignoreCase = true)) return
        lastEventPackage = pkg
        if (event.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            activePackage = pkg
            event.className?.toString()?.let { activeActivity = it }
        }
    }

    override fun onInterrupt() {
        // No continuous stream to interrupt.
    }

    private fun openCommandSheet() {
        val open = Intent(this, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            putExtra(MainActivity.EXTRA_OPEN_SHEET, true)
        }
        try { startActivity(open) } catch (_: Exception) {}
    }

    override fun onDestroy() {
        try {
            getAccessibilityButtonController().unregisterAccessibilityButtonCallback(buttonCallback)
        } catch (_: Exception) {}
        clearTargets()
        BridgeRuntime.detachAccessibility(this)
        super.onDestroy()
    }

    @Synchronized
    fun currentApp(): String = activePackage.ifBlank { lastEventPackage }

    @Synchronized
    fun currentActivity(): String = activeActivity

    @Synchronized
    fun clearTargets() {
        nodeByRef.clear()
    }

    @Synchronized
    fun findTarget(ref: String?): ElementInfo? {
        if (ref == null) return null
        val node = nodeByRef[ref] ?: return null
        return ElementInfo(
            ref = ref,
            app = node.packageName?.toString() ?: activePackage,
            text = node.text?.toString() ?: "",
            desc = node.contentDescription?.toString() ?: "",
            password = isPasswordNode(node),
        )
    }

    private fun isPasswordNode(node: AccessibilityNodeInfo): Boolean {
        if (node.isPassword) return true
        val variation = node.inputType and InputType.TYPE_MASK_VARIATION
        val cls = node.inputType and InputType.TYPE_MASK_CLASS
        if (cls == InputType.TYPE_CLASS_TEXT && (variation == InputType.TYPE_TEXT_VARIATION_PASSWORD || variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD || variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD)) {
            return true
        }
        return false
    }

    @Synchronized
    fun observe(since: String?): Map<String, Any?> {
        val windows: List<AccessibilityWindowInfo> = try { windows ?: emptyList() } catch (_: Exception) { emptyList() }
        val imeOpen = windows.any { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD }
        val appWindows = windows.filter {
            it.type == AccessibilityWindowInfo.TYPE_APPLICATION || it.type == AccessibilityWindowInfo.TYPE_SYSTEM
        }.sortedByDescending { it.isFocused }

        val focusedWindow = appWindows.firstOrNull { it.isFocused } ?: appWindows.firstOrNull()
        val focusedRoot: AccessibilityNodeInfo? = try { focusedWindow?.root } catch (_: Exception) { null }
        val focusedPkg = focusedRoot?.packageName?.toString() ?: focusedWindow?.title?.toString()?.takeIf { it.contains('.') } ?: ""
        val looksSecure = try {
            focusedRoot?.extras?.getBoolean("isSecure", false) == true
        } catch (_: Exception) { false }

        if (focusedWindow != null && (focusedRoot == null || looksSecure)) {
            clearTargets()
            if (focusedPkg.isNotBlank()) activePackage = focusedPkg
            val app = focusedPkg.ifBlank { activePackage }
            val screenId = screenId(app, activeActivity)
            return session.observe(screenId, app, activeActivity, imeOpen, emptyList(), screenSecure = true).toMap()
        }

        val budget = intArrayOf(700)
        val roots = ArrayList<NodeSnapshot>()
        for (w in appWindows.take(4)) {
            val root = try { w.root } catch (_: Exception) { null } ?: continue
            val pkg = root.packageName?.toString() ?: ""
            if (pkg == packageName) continue
            roots.add(buildSnapshot(root, 0, budget))
        }

        val app = focusedPkg.ifBlank { lastEventPackage.ifBlank { activePackage } }
        val activity = focusedRoot?.className?.toString() ?: activeActivity
        if (app.isNotBlank()) activePackage = app
        if (activity.isNotBlank()) activeActivity = activity
        val id = screenId(app, activity)
        val full = session.observe(id, app, activity, imeOpen, roots, screenSecure = false)
        nodeByRef.clear()
        for ((ref, src) in full.sources) if (src is AccessibilityNodeInfo) nodeByRef[ref] = src
        if (since != null && since == id) {
            return session.diffOnly(full).toMap(includeDiff = true)
        }
        return full.toMap()
    }

    private fun screenId(app: String, activity: String): String {
        val digest = MessageDigest.getInstance("SHA-1").digest("$app|$activity".toByteArray(Charsets.UTF_8))
        return "s-" + digest.joinToString("") { "%02x".format(it) }.take(12)
    }

    private fun buildSnapshot(node: AccessibilityNodeInfo, depth: Int, budget: IntArray): NodeSnapshot {
        budget[0]--
        val rect = Rect()
        node.getBoundsInScreen(rect)
        val cls = node.className?.toString()
        val editable = node.isEditable || (cls?.contains("EditText", ignoreCase = true) == true)
        val password = isPasswordNode(node)
        val children = ArrayList<NodeSnapshot>()
        if (depth < 45 && budget[0] > 0) {
            val count = node.childCount.coerceAtMost(80)
            for (i in 0 until count) {
                if (budget[0] <= 0) break
                val child = try { node.getChild(i) } catch (_: Exception) { null } ?: continue
                children.add(buildSnapshot(child, depth + 1, budget))
            }
        }
        val bounds = listOf(rect.left, rect.top, rect.right, rect.bottom)
        val visible = node.isVisibleToUser
        val clickable = node.isClickable
        val viewId = node.viewIdResourceName
        val text = node.text?.toString()
        val desc = node.contentDescription?.toString()
        return object : NodeSnapshot {
            override val viewId: String? = viewId
            override val className: String? = cls
            override val text: String? = text
            override val contentDescription: String? = desc
            override val bounds: List<Int> = bounds
            override val clickable: Boolean = clickable
            override val editable: Boolean = editable
            override val password: Boolean = password
            override val visible: Boolean = visible
            override val children: List<NodeSnapshot> = children
            override val source: Any? = node
        }
    }

    @Synchronized
    fun act(body: Map<String, Any?>): Map<String, Any?> {
        val action = body["action"] as? String ?: return fail("bad_action")
        return when (action) {
            "tap" -> actTap(body, long = false)
            "merge_taps" -> actTap(body, long = false)
            "long_press" -> actTap(body, long = true)
            "swipe" -> actSwipe(body)
            "scroll" -> actScroll(body)
            "type" -> actType(body)
            "key" -> actKey(body)
            "open_app" -> actOpenApp(body)
            "open_url" -> actOpenUrl(body)
            "wait" -> actWait(body)
            else -> fail("bad_action")
        }
    }

    private fun displayPoint(x: Number, y: Number, normalized: Boolean): Pair<Float, Float> {
        if (normalized) {
            val dm = resources.displayMetrics
            return Pair(x.toFloat() * dm.widthPixels, y.toFloat() * dm.heightPixels)
        }
        return Pair(x.toFloat(), y.toFloat())
    }

    private fun actTap(body: Map<String, Any?>, long: Boolean): Map<String, Any?> {
        val ref = body["ref"] as? String
        val node: AccessibilityNodeInfo?
        val cx: Float
        val cy: Float
        if (ref != null) {
            val n = nodeByRef[ref] ?: return fail("element_not_found")
            val rect = Rect()
            n.getBoundsInScreen(rect)
            if (rect.isEmpty) return fail("element_has_no_bounds")
            node = n
            cx = rect.centerX().toFloat()
            cy = rect.centerY().toFloat()
        } else {
            val xn = body["x"] as? Number ?: return fail("ref_or_xy_required")
            val yn = body["y"] as? Number ?: return fail("ref_or_xy_required")
            val p = displayPoint(xn, yn, body["normalized"] == true)
            node = null
            cx = p.first
            cy = p.second
        }
        val rawCount = (body["count"] as? Number)?.toInt() ?: 1
        val count = rawCount.coerceIn(1, 10)
        val merge = body["merge_taps"] == true || body["action"] == "merge_taps"
        val duration = if (long) 700L else 70L
        var method = if (long) "gesture_long_press" else "gesture_tap"

        // Merged taps: 1-10 taps at the same point packed into ONE
        // GestureDescription. This amortizes the 5-7 ms dispatch round trip.
        if (!long && merge && count > 1 && !OverlayBubble.coversPoint(cx, cy)) {
            val builder = GestureDescription.Builder()
            for (i in 0 until count) {
                val path = Path().apply { moveTo(cx, cy); lineTo(cx, cy) }
                val stroke = GestureDescription.StrokeDescription(path, i * (duration + 12L), duration)
                builder.addStroke(stroke)
            }
            val status = dispatchStatus(builder.build())
            if (status == "ok") {
                return Json.obj("ok" to true, "action" to "tap", "ref" to ref, "method" to "gesture_merged_taps", "count" to count, "gestures" to 1)
            }
            if (status == "cancelled") return fail("gesture_cancelled")
        }

        var ok = false
        var status = "failed"
        // A system overlay (our bubble) or a covered node falls back to ACTION_CLICK.
        if (!OverlayBubble.coversPoint(cx, cy)) {
            val path = Path().apply { moveTo(cx, cy); lineTo(cx, cy) }
            val stroke = GestureDescription.StrokeDescription(path, 0L, duration.coerceAtLeast(1L))
            status = dispatchStatus(GestureDescription.Builder().addStroke(stroke).build())
            ok = status == "ok"
        }
        // A real finger touch cancels synthetic gestures. Never hide that.
        if (status == "cancelled") return fail("gesture_cancelled")
        if (!ok && node != null) {
            ok = node.performAction(if (long) AccessibilityNodeInfo.ACTION_LONG_CLICK else AccessibilityNodeInfo.ACTION_CLICK)
            method = if (long) "action_long_click" else "action_click"
        }
        if (!ok && node != null) {
            val parent = node.parent
            if (parent != null && parent.isClickable) {
                ok = parent.performAction(AccessibilityNodeInfo.ACTION_CLICK)
                method = "parent_action_click"
            }
        }
        if (!ok) return fail("tap_failed")
        return Json.obj("ok" to true, "action" to if (long) "long_press" else "tap", "ref" to ref, "method" to method, "count" to count)
    }

    private fun gestureTap(x: Float, y: Float, durationMs: Long): Boolean {
        val path = Path().apply { moveTo(x, y); lineTo(x, y) }
        val stroke = GestureDescription.StrokeDescription(path, 0L, durationMs.coerceAtLeast(1L))
        return dispatch(GestureDescription.Builder().addStroke(stroke).build())
    }

    private fun dispatchStatus(gesture: GestureDescription): String {
        if (Build.VERSION.SDK_INT < 24) return "failed"
        val latch = CountDownLatch(1)
        var completed = false
        var cancelled = false
        val ok = try {
            dispatchGesture(
                gesture,
                object : GestureResultCallback() {
                    override fun onCompleted(g: GestureDescription?) {
                        completed = true
                        latch.countDown()
                    }
                    override fun onCancelled(g: GestureDescription?) {
                        cancelled = true
                        latch.countDown()
                    }
                },
                Handler(Looper.getMainLooper()),
            )
        } catch (_: Exception) {
            false
        }
        if (!ok) return "failed"
        latch.await(2500, TimeUnit.MILLISECONDS)
        return when {
            completed -> "ok"
            cancelled -> "cancelled"
            else -> "failed"
        }
    }

    private fun dispatch(gesture: GestureDescription): Boolean = dispatchStatus(gesture) == "ok"

    private fun actSwipe(body: Map<String, Any?>): Map<String, Any?> {
        val x1 = (body["x1"] as? Number)?.toFloat() ?: return fail("x1_required")
        val y1 = (body["y1"] as? Number)?.toFloat() ?: return fail("y1_required")
        val x2 = (body["x2"] as? Number)?.toFloat() ?: return fail("x2_required")
        val y2 = (body["y2"] as? Number)?.toFloat() ?: return fail("y2_required")
        val ms = ((body["ms"] as? Number)?.toLong() ?: 300L).coerceIn(50L, 10_000L)
        val path = Path().apply { moveTo(x1, y1); lineTo(x2, y2) }
        val stroke = GestureDescription.StrokeDescription(path, 0L, ms)
        val ok = dispatch(GestureDescription.Builder().addStroke(stroke).build())
        return if (ok) Json.obj("ok" to true, "action" to "swipe")
        else fail("swipe_failed")
    }

    private fun actScroll(body: Map<String, Any?>): Map<String, Any?> {
        val dir = ((body["direction"] ?: body["dir"] ?: body["key"]) as? String)?.lowercase() ?: "down"
        val ref = body["ref"] as? String
        if ((dir == "down" || dir == "up") && ref != null) {
            val node = nodeByRef[ref]
            val action = if (dir == "down") AccessibilityNodeInfo.ACTION_SCROLL_FORWARD else AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
            if (node != null && node.performAction(action)) {
                return Json.obj("ok" to true, "action" to "scroll", "direction" to dir, "method" to "action_scroll")
            }
        }
        val dm = resources.displayMetrics
        val w = dm.widthPixels.toFloat()
        val h = dm.heightPixels.toFloat()
        val (x1, y1, x2, y2) = when (dir) {
            "up" -> listOf(w * 0.5f, h * 0.30f, w * 0.5f, h * 0.75f)
            "left" -> listOf(w * 0.25f, h * 0.5f, w * 0.80f, h * 0.5f)
            "right" -> listOf(w * 0.80f, h * 0.5f, w * 0.25f, h * 0.5f)
            else -> listOf(w * 0.5f, h * 0.75f, w * 0.5f, h * 0.30f)
        }
        val path = Path().apply { moveTo(x1, y1); lineTo(x2, y2) }
        val stroke = GestureDescription.StrokeDescription(path, 0L, 320L)
        val ok = dispatch(GestureDescription.Builder().addStroke(stroke).build())
        return if (ok) Json.obj("ok" to true, "action" to "scroll", "direction" to dir, "method" to "gesture_swipe")
        else fail("scroll_failed")
    }

    private fun focusedNode(): AccessibilityNodeInfo? {
        return try { findFocus(AccessibilityNodeInfo.FOCUS_INPUT) } catch (_: Exception) { null }
    }

    private fun editableNode(ref: String?): AccessibilityNodeInfo? {
        if (ref != null) nodeByRef[ref]?.let { return it }
        focusedNode()?.let { if (it.isEditable || it.isFocused) return it }
        val root = try { rootInActiveWindow } catch (_: Exception) { null }
        return findEditable(root, 0)
    }

    private fun findEditable(node: AccessibilityNodeInfo?, depth: Int): AccessibilityNodeInfo? {
        if (node == null || depth > 40) return null
        if (node.isEditable) return node
        if (node.isFocused) return node
        for (i in 0 until node.childCount.coerceAtMost(60)) {
            val c = try { node.getChild(i) } catch (_: Exception) { null } ?: continue
            val hit = findEditable(c, depth + 1)
            if (hit != null) return hit
        }
        return null
    }

    private fun actType(body: Map<String, Any?>): Map<String, Any?> {
        val text = body["text"] as? String ?: ""
        val node = editableNode(body["ref"] as? String) ?: return fail("no_editable_field")
        val password = isPasswordNode(node)
        // 1) Direct accessibility ACTION_SET_TEXT.
        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
        }
        var ok = try { node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args) } catch (_: Exception) { false }
        var method = "action_set_text"
        if (!ok) {
            // 2) Clipboard paste through the focused field (works on Android 13+).
            try {
                node.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("Skyfree", text))
                ok = node.performAction(AccessibilityNodeInfo.ACTION_PASTE)
                method = "clipboard_paste"
                try {
                    if (Build.VERSION.SDK_INT >= 28) cm.clearPrimaryClip()
                } catch (_: Exception) {}
            } catch (_: Exception) {
                ok = false
            }
        }
        if (!ok) return fail("type_failed")
        // Never keep a password on the clipboard. Text values never enter the audit log.
        if (password) {
            try {
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                if (Build.VERSION.SDK_INT >= 28) cm.clearPrimaryClip()
            } catch (_: Exception) {}
        }
        return Json.obj("ok" to true, "action" to "type", "method" to method, "password" to password)
    }

    private fun actKey(body: Map<String, Any?>): Map<String, Any?> {
        val key = ((body["key"] as? String) ?: "").lowercase()
        val ok: Boolean = when (key) {
            "back" -> performGlobalAction(GLOBAL_ACTION_BACK)
            "home" -> performGlobalAction(GLOBAL_ACTION_HOME)
            "recents" -> performGlobalAction(GLOBAL_ACTION_RECENTS)
            "notifications" -> performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS)
            "lock" -> if (Build.VERSION.SDK_INT >= 28) performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN) else false
            "enter" -> {
                val node = focusedNode()
                if (node != null && Build.VERSION.SDK_INT >= 30) node.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id) else false
            }
            "delete" -> {
                val node = focusedNode() ?: editableNode(null)
                if (node == null) false else {
                    val cur = node.text?.toString() ?: ""
                    val next = if (cur.isEmpty()) "" else cur.dropLast(1)
                    val args = Bundle().apply {
                        putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, next)
                    }
                    node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
                }
            }
            else -> return fail("bad_key")
        }
        return if (ok) Json.obj("ok" to true, "action" to "key", "key" to key) else fail("key_failed")
    }

    private fun actOpenApp(body: Map<String, Any?>): Map<String, Any?> {
        val pkg = body["package"] as? String ?: return fail("package_required")
        val launch = packageManager.getLaunchIntentForPackage(pkg) ?: return fail("app_not_installed")
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return try {
            startActivity(launch)
            Json.obj("ok" to true, "action" to "open_app", "package" to pkg)
        } catch (_: Exception) {
            fail("open_app_failed")
        }
    }

    private fun actOpenUrl(body: Map<String, Any?>): Map<String, Any?> {
        val url = body["url"] as? String ?: return fail("url_required")
        if (!(url.startsWith("https://") || url.startsWith("http://"))) return fail("bad_url")
        return try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            startActivity(intent)
            Json.obj("ok" to true, "action" to "open_url")
        } catch (_: Exception) {
            fail("no_app_for_url")
        }
    }

    private fun actWait(body: Map<String, Any?>): Map<String, Any?> {
        val ms = ((body["ms"] as? Number)?.toLong() ?: 250L).coerceIn(0L, 15_000L)
        try { Thread.sleep(ms) } catch (_: InterruptedException) { Thread.currentThread().interrupt() }
        return Json.obj("ok" to true, "action" to "wait", "ms" to ms)
    }

    // Screenshot: AccessibilityService.takeScreenshot on Android 11+. A secure
    // window reports error "secure". Other failures let the backend try
    // MediaProjection.
    fun screenshot(): Map<String, Any?> {
        if (Build.VERSION.SDK_INT < 30) {
            return Json.obj("ok" to false, "error" to "not_supported", "width" to 0, "height" to 0)
        }
        val latch = CountDownLatch(1)
        var bitmap: Bitmap? = null
        var errorCode = -1
        val handler = Handler(Looper.getMainLooper())
        val executor = java.util.concurrent.Executor { r -> handler.post(r) }
        handler.post {
            try {
                takeScreenshot(
                    Display.DEFAULT_DISPLAY,
                    executor,
                    object : TakeScreenshotCallback {
                        override fun onSuccess(result: ScreenshotResult) {
                            var buffer: android.hardware.HardwareBuffer? = null
                            try {
                                buffer = result.hardwareBuffer
                                val wrapped = Bitmap.wrapHardwareBuffer(buffer, result.colorSpace)
                                bitmap = wrapped?.copy(Bitmap.Config.ARGB_8888, false)
                            } catch (_: Exception) {
                                errorCode = -99
                            } finally {
                                try { buffer?.close() } catch (_: Exception) {}
                                latch.countDown()
                            }
                        }

                        override fun onFailure(code: Int) {
                            errorCode = code
                            latch.countDown()
                        }
                    },
                )
            } catch (_: Exception) {
                errorCode = -98
                latch.countDown()
            }
        }
        try { latch.await(4500, TimeUnit.MILLISECONDS) } catch (_: InterruptedException) { Thread.currentThread().interrupt() }
        val shot = bitmap
        if (shot != null) return ScreenshotStore.save(this, shot)
        if (errorCode == ERROR_TAKE_SCREENSHOT_SECURE_WINDOW) {
            return Json.obj("ok" to false, "error" to "secure", "width" to 0, "height" to 0)
        }
        return Json.obj("ok" to false, "error" to "screenshot_failed", "width" to 0, "height" to 0)
    }

    private fun fail(code: String): Map<String, Any?> = Json.obj("ok" to false, "error" to code)
}

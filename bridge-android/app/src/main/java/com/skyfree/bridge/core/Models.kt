package com.skyfree.bridge.core

data class ElementInfo(
    val ref: String,
    val app: String,
    val text: String,
    val desc: String,
    val password: Boolean,
)

// The router is pure Kotlin. Android code implements this interface with the
// AccessibilityService, NotificationListenerService and overlay bubble.
interface BridgeBackend {
    fun info(): Map<String, Any?>
    fun version(): String = "1.0.0"
    fun currentApp(): String
    fun observe(since: String?): Map<String, Any?>
    fun act(body: Map<String, Any?>): Map<String, Any?>
    fun screenshot(): Map<String, Any?>
    fun foreground(): Map<String, Any?> = Json.obj("ok" to true, "package" to currentApp(), "activity" to currentActivity())
    fun frameDiff(body: Map<String, Any?>): Map<String, Any?> =
        Json.obj("ok" to false, "error" to "unavailable", "changed" to false, "diff_ratio" to 0.0, "width" to 0, "height" to 0)
    fun ocr(body: Map<String, Any?>): Map<String, Any?> =
        Json.obj("ok" to false, "error" to "unavailable", "text" to "", "boxes" to emptyList<Any?>())
    // Default keeps old backends working; the Android backend applies scale/format.
    fun screenshot(body: Map<String, Any?>): Map<String, Any?> = screenshot()
    fun currentActivity(): String = ""
    fun notifications(): List<Map<String, Any?>>
    fun notificationApp(id: String): String?
    fun notificationAct(body: Map<String, Any?>): Map<String, Any?>
    fun findTarget(ref: String?): ElementInfo?
    fun resolvePackage(packageOrName: String): String?
    fun stop(): Map<String, Any?>
    fun onPause(reason: String, prompt: String) {}
    fun onResume() {}
    fun onStep(step: String) {}
}

data class HttpRequest(
    val method: String,
    val path: String,
    val query: Map<String, String> = emptyMap(),
    val headers: Map<String, String> = emptyMap(),
    val body: String = "",
)

data class HttpResponse(
    val status: Int,
    val headers: Map<String, String> = emptyMap(),
    val body: String = "",
)

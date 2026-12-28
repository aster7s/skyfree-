package com.skyfree.bridge.core

// Pure helpers for Skyfree 3.0 Action Mode: /act_batch limits, merged taps and
// the 40 synthetic gestures/sec ceiling.
object ActionBatch {
    val ALLOWED_ACTIONS = setOf(
        "tap", "long_press", "type", "swipe", "scroll", "key", "open_app", "open_url", "wait",
    )
    const val MIN_GAP_MS = 15
    const val MAX_GAP_MS = 200
    const val DEFAULT_GAP_MS = 40
    const val MAX_BATCH_ITEMS = 50
    const val MERGE_MIN = 1
    const val MERGE_MAX = 10
    const val STEP_CAP = 200

    fun normalizeGap(value: Int?): Int = (value ?: DEFAULT_GAP_MS).coerceIn(MIN_GAP_MS, MAX_GAP_MS)
    fun normalizeCount(value: Any?): Int {
        val n = when (value) {
            is Number -> value.toInt()
            is String -> value.toIntOrNull() ?: 1
            else -> 1
        }
        return n.coerceIn(MERGE_MIN, MERGE_MAX)
    }
    fun isAllowedAction(action: String?): Boolean = action != null && action in ALLOWED_ACTIONS
}

// Hard refuse list. WeChat, QQ and banking / financial apps are never automated.
object RefusedApps {
    private val packages = listOf(
        "com.tencent.mm", "com.tencent.mobileqq", "com.tencent.tim", "com.tencent.wework",
        "com.eg.android.alipaygphone", "com.alipay.android.app",
    )
    private val parts = listOf(
        "wechat", "weixin", "tencent.mm", "tencent.mobileqq", "alipay", "phonepe", "paypal",
        "binance", "coinbase", "robinhood", "revolut", "monzo", "venmo", "cash.app", "bank",
    )
    private val names = Regex(
        "\\b(wechat|weixin|qq|bank|banking|chase|wells\\s*fargo|bank\\s*of\\s*america|citi|hsbc|barclays|paypal|alipay|phonepe|google\\s*pay|gpay|wallet|upi|venmo|cash\\s*app|binance|coinbase|robinhood|revolut|wise|monzo|paytm)\\b|微信|支付宝",
        RegexOption.IGNORE_CASE,
    )

    fun isRefused(value: String?): Boolean {
        val s = (value ?: "").trim().lowercase()
        if (s.isEmpty()) return false
        for (p in packages) if (s == p || s.startsWith("$p.")) return true
        for (part in parts) if (s.contains(part)) return true
        return names.containsMatchIn(s)
    }
}

// One-time platform warning list (TikTok / Instagram / Douyin / Xiaohongshu).
object WarnedApps {
    private val packages = listOf(
        "com.zhiliaoapp.musically", "com.ss.android.ugc.trill", "com.instagram.android",
        "com.ss.android.ugc.aweme", "com.xingin.xhs",
    )
    private val names = Regex("\\b(tiktok|instagram|douyin|xiaohongshu|rednote)\\b|抖音|小红书", RegexOption.IGNORE_CASE)

    fun isWarned(value: String?): Boolean {
        val s = (value ?: "").trim().lowercase()
        if (s.isEmpty()) return false
        for (p in packages) if (s == p || s.startsWith("$p.")) return true
        return names.containsMatchIn(s)
    }
}

// Token-free sliding window limiter. 40 synthetic gestures per second is the
// typical Android ceiling. acquire() returns how long to wait before the taps.
class TapRateLimiter(
    val maxPerSec: Int = 40,
    private val clock: () -> Long = { System.nanoTime() / 1_000_000L },
) {
    private val stamps = ArrayDeque<Long>()

    @Synchronized
    fun acquire(count: Int = 1): Long {
        val n = count.coerceIn(1, ActionBatch.MERGE_MAX)
        val now = clock()
        prune(now)
        var wait = 0L
        if (stamps.size + n > maxPerSec) {
            val oldest = stamps.firstOrNull()
            if (oldest != null) wait = (1000L - (now - oldest)).coerceAtLeast(0L)
        }
        // Spread taps at 25 ms spacing so even small bursts stay at or below 40/s.
        val last = stamps.lastOrNull()
        if (last != null) {
            val spacing = 1000L / maxPerSec
            val gap = spacing - (now - last)
            if (gap > wait) wait = gap.coerceAtLeast(0L)
        }
        for (i in 0 until n) stamps.addLast(now + wait + i * (1000L / maxPerSec))
        return wait
    }

    @Synchronized
    fun reset() = stamps.clear()

    @Synchronized
    fun ratePerSec(): Double {
        val now = clock()
        prune(now)
        return stamps.count { it <= now }.toDouble()
    }

    private fun prune(now: Long) {
        while (stamps.isNotEmpty() && now - stamps.first() >= 1000L) stamps.removeFirst()
    }
}

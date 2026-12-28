package com.skyfree.bridge.core

import java.security.MessageDigest
import java.security.SecureRandom

// Per-session token. It rotates on every app or server restart.
class TokenAuth(token: String? = null) {
    @Volatile
    var token: String = token ?: generate()
        private set

    fun rotate(newToken: String? = null): String {
        token = newToken ?: generate()
        return token
    }

    fun validate(provided: String?): Boolean {
        if (provided.isNullOrEmpty()) return false
        return MessageDigest.isEqual(provided.toByteArray(Charsets.UTF_8), token.toByteArray(Charsets.UTF_8))
    }

    companion object {
        private val random = SecureRandom()
        fun generate(bytes: Int = 16): String {
            val data = ByteArray(bytes)
            random.nextBytes(data)
            return data.joinToString("") { "%02x".format(it) }
        }
    }
}

object Cors {
    val ALLOWED_ORIGINS = listOf(
        "https://skyfree-fresh-kpm02v.freebuff.site",
        "https://skyfree-882u3k.freebuff.site",
    )
    private val localDev = Regex("^http://(localhost|127\\.0\\.0\\.1)(:\\d{1,5})?$")

    fun isAllowedOrigin(origin: String?): Boolean {
        if (origin.isNullOrEmpty()) return false
        if (origin in ALLOWED_ORIGINS) return true
        return localDev.matches(origin)
    }

    // Returns an empty map for unknown origins. The Bridge never reflects "*".
    fun headers(origin: String?, preflight: Boolean = false, privateNetwork: Boolean = false): Map<String, String> {
        if (!isAllowedOrigin(origin)) return emptyMap()
        val m = LinkedHashMap<String, String>()
        m["Access-Control-Allow-Origin"] = origin!!
        m["Vary"] = "Origin"
        m["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
        m["Access-Control-Allow-Headers"] = "Authorization, Content-Type, X-Bridge-Token"
        m["Access-Control-Max-Age"] = "600"
        if (privateNetwork) m["Access-Control-Allow-Private-Network"] = "true"
        return m
    }
}

class AppAllowlist(initial: Collection<String> = DEFAULT) {
    private val set = LinkedHashSet<String>()

    init {
        for (p in initial) if (p.isNotBlank()) set.add(p.trim())
    }

    @Synchronized
    fun isAllowed(pkg: String?): Boolean = !pkg.isNullOrBlank() && set.contains(pkg.trim())

    @Synchronized
    fun list(): List<String> = set.toList()

    @Synchronized
    fun add(pkg: String) {
        if (pkg.isNotBlank()) set.add(pkg.trim())
    }

    @Synchronized
    fun remove(pkg: String) {
        set.remove(pkg.trim())
    }

    @Synchronized
    fun setAllowed(pkg: String, allowed: Boolean) {
        if (allowed) add(pkg) else remove(pkg)
    }

    companion object {
        val DEFAULT = listOf("com.android.settings", "com.android.chrome", "com.google.android.youtube")
    }
}

class StepLimiter(val maxSteps: Int = 12) {
    private var steps = 0

    @Synchronized
    fun reset() {
        steps = 0
    }

    @Synchronized
    fun consume(): Boolean {
        if (maxSteps <= 0 || steps >= maxSteps) return false
        steps++
        return true
    }

    @Synchronized
    fun consumeMany(count: Int): Boolean {
        val n = count.coerceAtLeast(1)
        if (maxSteps <= 0 || steps + n > maxSteps) return false
        steps += n
        return true
    }

    @Synchronized
    fun used(): Int = steps

    @Synchronized
    fun remaining(): Int = (maxSteps - steps).coerceAtLeast(0)
}

// One-time tokens for actions that need a human gesture. Skyfree receives one
// after the user taps Continue on an ask_user bubble. A token expires.
class GestureTokens(
    private val ttlMs: Long = 120_000,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private val tokens = HashMap<String, Long>()

    @Synchronized
    fun issue(): String {
        purge()
        val t = TokenAuth.generate(16)
        tokens[t] = clock() + ttlMs
        return t
    }

    @Synchronized
    fun consume(token: String?): Boolean {
        purge()
        if (token.isNullOrEmpty()) return false
        val expiry = tokens.remove(token) ?: return false
        return expiry >= clock()
    }

    @Synchronized
    fun clear() {
        tokens.clear()
    }

    private fun purge() {
        val now = clock()
        val it = tokens.entries.iterator()
        while (it.hasNext()) if (it.next().value < now) it.remove()
    }
}

class NotificationPolicy(initial: Collection<String> = emptyList()) {
    private val opted = LinkedHashSet<String>()

    init {
        for (p in initial) if (p.isNotBlank()) opted.add(p.trim())
    }

    @Synchronized
    fun isOptedIn(pkg: String?): Boolean = !pkg.isNullOrBlank() && opted.contains(pkg.trim())

    @Synchronized
    fun list(): List<String> = opted.toList()

    @Synchronized
    fun optIn(pkg: String) {
        if (pkg.isNotBlank()) opted.add(pkg.trim())
    }

    @Synchronized
    fun optOut(pkg: String) {
        opted.remove(pkg.trim())
    }

    @Synchronized
    fun setOpted(pkg: String, on: Boolean) {
        if (on) optIn(pkg) else optOut(pkg)
    }
}

object Destructive {
    private val words = listOf(
        "send", "pay", "delete", "remove", "uninstall", "install", "call", "post",
        "share", "buy", "order", "confirm", "transfer", "sign out", "sign in",
        "log out", "logout", "purchase", "subscribe", "checkout", "place order",
    )
    private val pattern = Regex("\\b(" + words.joinToString("|") { Regex.escape(it) } + ")\\b", RegexOption.IGNORE_CASE)

    fun isDestructiveText(text: String?): Boolean {
        if (text.isNullOrBlank()) return false
        return pattern.containsMatchIn(text)
    }

    fun requiresConfirm(action: String, text: String?, desc: String?): Boolean {
        if (action != "tap" && action != "long_press") return false
        return isDestructiveText(text) || isDestructiveText(desc)
    }
}

// Local JSONL audit. It records only ts, action, app, ref and result. The API
// has no text parameter, so a password can never be written here.
class AuditLog(
    private val sink: AuditSink,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    @Synchronized
    fun log(action: String, app: String?, ref: String?, result: String) {
        val entry = Json.obj(
            "ts" to clock(),
            "action" to clean(action),
            "app" to clean(app ?: ""),
            "ref" to clean(ref ?: ""),
            "result" to clean(result),
        )
        sink.write(Json.stringify(entry))
    }

    private fun clean(s: String): String = s.replace('\n', ' ').replace('\r', ' ').take(160)
}

interface AuditSink {
    fun write(line: String)
}

class FileAuditSink(private val file: java.io.File) : AuditSink {
    @Synchronized
    override fun write(line: String) {
        file.parentFile?.mkdirs()
        file.appendText(line + "\n", Charsets.UTF_8)
    }
}

class MemoryAuditSink : AuditSink {
    val lines = ArrayList<String>()
    override fun write(line: String) {
        synchronized(lines) { lines.add(line) }
    }
}

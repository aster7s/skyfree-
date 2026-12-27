package com.skyfree.bridge.core

import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

// Pause and resume for human hand-over. While a request waits here, the router
// refuses /act and /screenshot with 409.
class AskUserGate {
    data class Decision(
        val allowed: Boolean,
        val done: Boolean,
        val timedOut: Boolean = false,
        val busy: Boolean = false,
    )

    private val lock = Any()
    private var pending: CompletableFuture<Decision>? = null
    @Volatile
    private var pausedFlag = false

    val isPaused: Boolean get() = pausedFlag

    fun waitForUser(
        reason: String,
        prompt: String,
        timeoutMs: Long = 120_000,
        onPause: (() -> Unit)? = null,
    ): Decision {
        val future = CompletableFuture<Decision>()
        synchronized(lock) {
            if (pending != null) return Decision(false, false, busy = true)
            pending = future
            pausedFlag = true
        }
        try {
            onPause?.invoke()
            return future.get(timeoutMs, TimeUnit.MILLISECONDS)
        } catch (e: TimeoutException) {
            return Decision(false, false, timedOut = true)
        } catch (e: InterruptedException) {
            Thread.currentThread().interrupt()
            return Decision(false, true, timedOut = true)
        } catch (e: Exception) {
            return Decision(false, true)
        } finally {
            synchronized(lock) {
                if (pending === future) {
                    pending = null
                    pausedFlag = false
                }
            }
        }
    }

    // "Continue" on the floating bubble.
    fun allow(): Boolean = complete(Decision(allowed = true, done = false))

    // "Stop" on the floating bubble or /stop.
    fun deny(): Boolean = complete(Decision(allowed = false, done = true))

    fun stop(): Boolean = deny()

    private fun complete(decision: Decision): Boolean {
        val future = synchronized(lock) { pending } ?: return false
        return future.complete(decision)
    }
}

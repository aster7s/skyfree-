package com.skyfree.bridge.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PolicyTest {
    @Test
    fun tokenAuthAcceptsOnlyTheSessionToken() {
        val auth = TokenAuth("fixed-token-123")
        assertTrue(auth.validate("fixed-token-123"))
        assertFalse(auth.validate("wrong"))
        assertFalse(auth.validate(null))
        assertFalse(auth.validate(""))
        val next = auth.rotate("new-token")
        assertEquals("new-token", next)
        assertFalse(auth.validate("fixed-token-123"))
        assertTrue(auth.validate("new-token"))
        // Generated tokens are long and different.
        assertNotEquals(TokenAuth.generate(), TokenAuth.generate())
        assertTrue(TokenAuth.generate().length >= 32)
    }

    @Test
    fun corsReflectsOnlySkyfreeOriginsAndLocalDev() {
        val fresh = Cors.headers("https://skyfree-fresh-kpm02v.freebuff.site")
        assertEquals("https://skyfree-fresh-kpm02v.freebuff.site", fresh["Access-Control-Allow-Origin"])
        assertEquals("Authorization, Content-Type, X-Bridge-Token", fresh["Access-Control-Allow-Headers"])
        assertTrue(fresh["Access-Control-Allow-Methods"]!!.contains("POST"))
        val other = Cors.headers("https://skyfree-882u3k.freebuff.site")
        assertEquals("https://skyfree-882u3k.freebuff.site", other["Access-Control-Allow-Origin"])
        assertEquals("http://localhost:3000", Cors.headers("http://localhost:3000")["Access-Control-Allow-Origin"])
        assertEquals("http://127.0.0.1:8080", Cors.headers("http://127.0.0.1:8080")["Access-Control-Allow-Origin"])
        assertTrue(Cors.headers("https://evil.example").isEmpty())
        assertTrue(Cors.headers(null).isEmpty())
        assertFalse(Cors.isAllowedOrigin("http://localhost.evil.example"))
        val pre = Cors.headers("https://skyfree-fresh-kpm02v.freebuff.site", preflight = true, privateNetwork = true)
        assertEquals("true", pre["Access-Control-Allow-Private-Network"])
        assertEquals("600", pre["Access-Control-Max-Age"])
    }

    @Test
    fun allowlistStartsNarrowAndCanChange() {
        val list = AppAllowlist()
        assertEquals(listOf("com.android.settings", "com.android.chrome", "com.google.android.youtube"), list.list())
        assertTrue(list.isAllowed("com.android.settings"))
        assertFalse(list.isAllowed("com.evil.app"))
        assertFalse(list.isAllowed(null))
        list.add("com.example.notes")
        assertTrue(list.isAllowed("com.example.notes"))
        list.remove("com.android.chrome")
        assertFalse(list.isAllowed("com.android.chrome"))
        list.setAllowed("com.android.chrome", true)
        assertTrue(list.isAllowed("com.android.chrome"))
    }

    @Test
    fun stepLimiterAllowsTwelveStepsThenRefuses() {
        val limiter = StepLimiter(12)
        for (i in 1..12) {
            assertTrue("step $i", limiter.consume())
        }
        assertFalse(limiter.consume())
        assertEquals(12, limiter.used())
        assertEquals(0, limiter.remaining())
        limiter.reset()
        assertTrue(limiter.consume())
        assertEquals(1, limiter.used())
    }

    @Test
    fun notificationPolicyNeedsOptIn() {
        val policy = NotificationPolicy()
        assertFalse(policy.isOptedIn("com.android.chrome"))
        policy.optIn("com.android.chrome")
        assertTrue(policy.isOptedIn("com.android.chrome"))
        assertFalse(policy.isOptedIn("com.example.other"))
        policy.setOpted("com.android.chrome", false)
        assertFalse(policy.isOptedIn("com.android.chrome"))
    }

    @Test
    fun destructiveTextNeedsConfirm() {
        assertTrue(Destructive.requiresConfirm("tap", "Send", ""))
        assertTrue(Destructive.requiresConfirm("tap", "", "Pay now"))
        assertTrue(Destructive.requiresConfirm("long_press", "Delete", null))
        assertTrue(Destructive.requiresConfirm("tap", "Place order", null))
        assertFalse(Destructive.requiresConfirm("tap", "Open", "Settings"))
        assertFalse(Destructive.requiresConfirm("type", "Send", ""))
        assertFalse(Destructive.requiresConfirm("swipe", "Delete", null))
    }

    @Test
    fun gestureTokensAreOneTimeAndExpire() {
        var now = 1000L
        val tokens = GestureTokens(ttlMs = 100, clock = { now })
        val a = tokens.issue()
        val b = tokens.issue()
        assertTrue(tokens.consume(a))
        assertFalse(tokens.consume(a))
        now += 101
        assertFalse(tokens.consume(b))
        val c = tokens.issue()
        assertNotNull(c)
        tokens.clear()
        assertFalse(tokens.consume(c))
    }
}

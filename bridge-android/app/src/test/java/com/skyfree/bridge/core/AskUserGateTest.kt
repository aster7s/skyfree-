package com.skyfree.bridge.core

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

class AskUserGateTest {
    @Test
    fun askUserPausesUntilContinue() {
        val gate = AskUserGate()
        assertFalse(gate.isPaused)
        val result = AtomicReference<AskUserGate.Decision>()
        val done = CountDownLatch(1)
        val pausedSeen = CountDownLatch(1)
        val thread = Thread {
            result.set(gate.waitForUser("login", "Please sign in", 5000) { pausedSeen.countDown() })
            done.countDown()
        }
        thread.start()
        assertTrue(pausedSeen.await(2, TimeUnit.SECONDS))
        assertTrue(gate.isPaused)
        assertTrue(gate.allow())
        assertTrue(done.await(2, TimeUnit.SECONDS))
        thread.join(1000)
        val decision = result.get()
        assertTrue(decision.allowed)
        assertFalse(decision.done)
        assertFalse(decision.timedOut)
        assertFalse(gate.isPaused)
    }

    @Test
    fun askUserDenyResumesWithDone() {
        val gate = AskUserGate()
        val result = AtomicReference<AskUserGate.Decision>()
        val done = CountDownLatch(1)
        val pausedSeen = CountDownLatch(1)
        val thread = Thread {
            result.set(gate.waitForUser("payment", "Pay now", 5000) { pausedSeen.countDown() })
            done.countDown()
        }
        thread.start()
        assertTrue(pausedSeen.await(2, TimeUnit.SECONDS))
        assertTrue(gate.isPaused)
        assertTrue(gate.stop())
        assertTrue(done.await(2, TimeUnit.SECONDS))
        thread.join(1000)
        val decision = result.get()
        assertFalse(decision.allowed)
        assertTrue(decision.done)
        assertFalse(gate.isPaused)
        // Nothing to continue after Stop.
        assertFalse(gate.allow())
    }

    @Test
    fun askUserTimesOutAndClearsPause() {
        val gate = AskUserGate()
        val decision = gate.waitForUser("2fa", "Code?", 30)
        assertTrue(decision.timedOut)
        assertFalse(decision.allowed)
        assertFalse(gate.isPaused)
        assertFalse(gate.allow())
    }

    @Test
    fun secondAskUserWhilePausedIsBusy() {
        val gate = AskUserGate()
        val pausedSeen = CountDownLatch(1)
        val done = CountDownLatch(1)
        val thread = Thread {
            gate.waitForUser("captcha", "Solve", 5000) { pausedSeen.countDown() }
            done.countDown()
        }
        thread.start()
        assertTrue(pausedSeen.await(2, TimeUnit.SECONDS))
        val second = gate.waitForUser("other", "Again", 50)
        assertTrue(second.busy)
        gate.deny()
        assertTrue(done.await(2, TimeUnit.SECONDS))
        assertFalse(gate.isPaused)
    }
}

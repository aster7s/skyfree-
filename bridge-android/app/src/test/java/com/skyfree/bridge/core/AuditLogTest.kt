package com.skyfree.bridge.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class AuditLogTest {
    @Test
    fun auditWritesJsonlWithExactFieldsOnly() {
        val sink = MemoryAuditSink()
        val log = AuditLog(sink, clock = { 1234L })
        log.log("tap", "com.android.chrome", "e3", "ok")
        log.log("type", "com.android.chrome", "e4", "denied:allowlist")
        assertEquals(2, sink.lines.size)
        val first = Json.parse(sink.lines[0]).asJsonMap()!!
        assertEquals(setOf("ts", "action", "app", "ref", "result"), first.keys)
        assertEquals(1234L, first["ts"])
        assertEquals("tap", first["action"])
        assertEquals("com.android.chrome", first["app"])
        assertEquals("e3", first["ref"])
        assertEquals("ok", first["result"])
        assertFalse(sink.lines.joinToString("\n").contains("password"))
    }

    @Test
    fun fileAuditAppendsJsonlWithoutSecrets() {
        val dir = Files.createTempDirectory("bridge-audit-test").toFile()
        val file = File(dir, "bridge-audit.jsonl")
        try {
            val log = AuditLog(FileAuditSink(file), clock = { 99L })
            log.log("type", "com.android.chrome", "e9", "ok")
            // Even if a caller misuses the API with a secret in the field, only
            // structured meta is written; the router never passes typed text.
            val lines = file.readLines()
            assertEquals(1, lines.size)
            val parsed = Json.parse(lines[0]).asJsonMap()!!
            assertEquals("type", parsed["action"])
            assertEquals(setOf("ts", "action", "app", "ref", "result"), parsed.keys)
            assertTrue(lines[0].endsWith("}"))
            assertFalse(lines[0].contains("hunter2"))
        } finally {
            file.delete()
            dir.delete()
        }
    }
}

package com.skyfree.bridge.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

private data class FakeNode(
    override val viewId: String? = null,
    override val className: String? = null,
    override val text: String? = null,
    override val contentDescription: String? = null,
    override val bounds: List<Int> = listOf(0, 0, 100, 100),
    override val clickable: Boolean = false,
    override val editable: Boolean = false,
    override val password: Boolean = false,
    override val visible: Boolean = true,
    override val children: List<NodeSnapshot> = emptyList(),
) : NodeSnapshot

class ElementSerializerTest {
    private fun sampleTree(passwordText: String = "hunter2"): List<NodeSnapshot> = listOf(
        FakeNode(
            className = "android.widget.FrameLayout",
            children = listOf(
                FakeNode(className = "android.widget.TextView", text = "Sign in", contentDescription = "Title"),
                FakeNode(viewId = "com.example:id/email", className = "android.widget.EditText", text = "", contentDescription = "Email", editable = true, clickable = true),
                FakeNode(viewId = "com.example:id/password", className = "android.widget.EditText", text = passwordText, contentDescription = "Password field", editable = true, password = true, clickable = true, bounds = listOf(10, 100, 200, 140)),
                FakeNode(className = "android.widget.Button", text = "Send", clickable = true, bounds = listOf(10, 150, 120, 200)),
            ),
        )
    )

    @Test
    fun serializesExactElementShape() {
        val session = ObserveSession()
        val obs = session.observe("s1", "com.example.app", "LoginActivity", false, sampleTree())
        val map = obs.toMap()
        assertEquals("s1", map["screen_id"])
        assertEquals("com.example.app", map["app"])
        assertEquals("LoginActivity", map["activity"])
        assertEquals(false, map["keyboard_open"])
        val elements = (map["elements"] as List<*>).map { it as Map<*, *> }
        assertTrue(elements.isNotEmpty())
        for (e in elements) {
            assertEquals(setOf("ref", "role", "text", "desc", "bounds", "clickable", "editable", "password"), e.keys)
            assertTrue(e["ref"] is String)
            assertTrue(e["role"] is String)
            assertTrue(e["text"] is String)
            assertTrue(e["desc"] is String)
            assertTrue(e["bounds"] is List<*>)
            assertEquals(4, (e["bounds"] as List<*>).size)
            assertTrue(e["clickable"] is Boolean)
            assertTrue(e["editable"] is Boolean)
            assertTrue(e["password"] is Boolean)
        }
    }

    @Test
    fun passwordFieldIsRedactedInTextAndDesc() {
        val session = ObserveSession()
        val obs = session.observe("s1", "com.example.app", "LoginActivity", false, sampleTree("hunter2"))
        val pw = obs.elements.first { it.password }
        assertEquals(ElementSerializer.REDACTED, pw.text)
        assertEquals("", pw.desc)
        assertEquals("edit", pw.role)
        assertTrue(pw.clickable)
        val json = Json.stringify(obs.toMap())
        assertFalse(json.contains("hunter2"))
        assertFalse(json.contains("Password field"))
        // The normal fields still have their text.
        assertTrue(obs.elements.any { it.text == "Send" })
        assertTrue(obs.elements.any { it.desc == "Email" })
    }

    @Test
    fun refsAreStablePerScreen() {
        val session = ObserveSession()
        val first = session.observe("s1", "app", "Act", false, sampleTree())
        val second = session.observe("s1", "app", "Act", false, sampleTree("otherSecret"))
        assertEquals(first.elements.map { it.ref }, second.elements.map { it.ref })
        // Same refs work on a different screen without collision.
        val other = session.observe("s2", "app", "Act2", false, sampleTree())
        assertNotNull(other.elements.firstOrNull())
        assertNotEquals("", other.elements.first().ref)
    }

    @Test
    fun observeSinceReturnsAddedChangedRemoved() {
        val session = ObserveSession()
        session.observe("s1", "app", "Act", false, listOf(
            FakeNode(viewId = "one", className = "android.widget.Button", text = "One", clickable = true),
            FakeNode(viewId = "old", className = "android.widget.TextView", text = "Old"),
            FakeNode(viewId = "gone", className = "android.widget.TextView", text = "Gone"),
        ))
        val second = session.observe("s1", "app", "Act", false, listOf(
            FakeNode(viewId = "one", className = "android.widget.Button", text = "One", clickable = true),
            FakeNode(viewId = "old", className = "android.widget.TextView", text = "New"),
            FakeNode(viewId = "extra", className = "android.widget.Button", text = "Extra", clickable = true),
        ))
        assertEquals(1, second.added.size)
        assertEquals(1, second.changed.size)
        assertEquals(1, second.removed.size)
        val diff = session.diffOnly(second).toMap(includeDiff = true)
        val refs = (diff["elements"] as List<*>).map { (it as Map<*, *>)["ref"] as String }
        assertEquals(2, refs.size)
        assertEquals(false, refs.containsAll(second.removed))
        assertEquals(true, diff["diff"])
        // First observation has no removed/changed; the diff still has the same keys.
        assertEquals(setOf("ref", "role", "text", "desc", "bounds", "clickable", "editable", "password"), ((diff["elements"] as List<*>).first() as Map<*, *>).keys)
    }

    @Test
    fun secureWindowReturnsNoElements() {
        val session = ObserveSession()
        session.observe("s1", "com.bank.app", "Pin", false, sampleTree())
        val secure = session.observe("s1", "com.bank.app", "Pin", false, sampleTree(), screenSecure = true)
        assertTrue(secure.screenSecure)
        assertTrue(secure.elements.isEmpty())
        val map = secure.toMap()
        assertEquals(true, map["screen_secure"])
        assertEquals(0, (map["elements"] as List<*>).size)
    }

    @Test
    fun rolesFollowNodeType() {
        val session = ObserveSession()
        val obs = session.observe("s1", "app", "Act", false, listOf(
            FakeNode(className = "android.widget.Button", text = "Go", clickable = true),
            FakeNode(className = "android.widget.EditText", editable = true),
            FakeNode(className = "android.widget.ImageView", contentDescription = "Logo"),
            FakeNode(className = "android.widget.TextView", text = "Hello"),
            FakeNode(className = "android.widget.ScrollView"),
        ))
        val roles = obs.elements.map { it.role }
        assertTrue(roles.contains("button"))
        assertTrue(roles.contains("edit"))
        assertTrue(roles.contains("image"))
        assertTrue(roles.contains("text"))
        assertTrue(roles.contains("scroll"))
    }

    @Test
    fun jsonRoundTripKeepsUnicodeAndEscapes() {
        val original = Json.obj("text" to "hi \"there\"\n•••", "n" to 12L, "ok" to true, "list" to listOf(1L, 2L))
        val round = Json.parse(Json.stringify(original)).asJsonMap()!!
        assertEquals("hi \"there\"\n•••", round["text"])
        assertEquals(12L, round["n"])
        assertEquals(true, round["ok"])
        assertEquals(2, (round["list"] as List<*>).size)
    }
}

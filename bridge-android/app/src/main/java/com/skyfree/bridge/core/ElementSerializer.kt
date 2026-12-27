package com.skyfree.bridge.core

// Accessibility node abstraction. The Android service maps real
// AccessibilityNodeInfo objects into this tree. Unit tests use plain data.
interface NodeSnapshot {
    val viewId: String?
    val className: String?
    val text: String?
    val contentDescription: String?
    val bounds: List<Int>
    val clickable: Boolean
    val editable: Boolean
    val password: Boolean
    val visible: Boolean
    val children: List<NodeSnapshot>
    // Android maps this to the real AccessibilityNodeInfo. Tests leave it null.
    val source: Any? get() = null
}

data class BridgeElement(
    val ref: String,
    val role: String,
    val text: String,
    val desc: String,
    val bounds: List<Int>,
    val clickable: Boolean,
    val editable: Boolean,
    val password: Boolean,
) {
    fun toMap(): Map<String, Any?> = Json.obj(
        "ref" to ref,
        "role" to role,
        "text" to text,
        "desc" to desc,
        "bounds" to bounds,
        "clickable" to clickable,
        "editable" to editable,
        "password" to password,
    )
}

data class Observation(
    val screenId: String,
    val app: String,
    val activity: String,
    val keyboardOpen: Boolean,
    val elements: List<BridgeElement>,
    val screenSecure: Boolean = false,
    val added: List<String> = emptyList(),
    val removed: List<String> = emptyList(),
    val changed: List<String> = emptyList(),
    val sources: Map<String, Any?> = emptyMap(),
) {
    fun toMap(includeDiff: Boolean = false): Map<String, Any?> {
        val m = LinkedHashMap<String, Any?>()
        m["screen_id"] = screenId
        m["app"] = app
        m["activity"] = activity
        m["elements"] = elements.map { it.toMap() }
        m["keyboard_open"] = keyboardOpen
        if (screenSecure) m["screen_secure"] = true
        if (includeDiff) {
            m["added"] = added
            m["removed"] = removed
            m["changed"] = changed
            m["diff"] = true
        }
        return m
    }
}

// Keeps refs stable for each screen_id. A ref is never reused for another
// element on the same screen.
class RefRegistry {
    private val refs = HashMap<String, LinkedHashMap<String, String>>()
    private val counters = HashMap<String, Int>()

    @Synchronized
    fun refFor(screenId: String, stableKey: String): String {
        val map = refs.getOrPut(screenId) { LinkedHashMap() }
        map[stableKey]?.let { return it }
        val n = (counters[screenId] ?: 0) + 1
        counters[screenId] = n
        val ref = "e$n"
        map[stableKey] = ref
        return ref
    }

    @Synchronized
    fun reset(screenId: String? = null) {
        if (screenId == null) {
            refs.clear()
            counters.clear()
        } else {
            refs.remove(screenId)
            counters.remove(screenId)
        }
    }
}

object ElementSerializer {
    const val REDACTED = "•••"
    private const val MAX_TEXT = 500

    fun roleFor(node: NodeSnapshot): String {
        if (node.password || node.editable) return "edit"
        val cls = (node.className ?: "").lowercase()
        val hasText = !node.text.isNullOrEmpty()
        return when {
            cls.contains("edittext") || cls.contains("autocompletetextview") -> "edit"
            cls.contains("button") || cls.contains("imagebutton") -> "button"
            cls.contains("checkbox") || cls.contains("switch") || cls.contains("togglebutton") -> "toggle"
            cls.contains("imageview") -> "image"
            cls.contains("recyclerview") || cls.contains("scrollview") || cls.contains("listview") -> "scroll"
            cls.contains("textview") || hasText -> "text"
            node.clickable -> "button"
            else -> "view"
        }
    }

    fun serialize(
        screenId: String,
        app: String,
        activity: String,
        keyboardOpen: Boolean,
        roots: List<NodeSnapshot>,
        registry: RefRegistry,
    ): Observation {
        val out = ArrayList<BridgeElement>()
        val sources = LinkedHashMap<String, Any?>()
        for ((rootIndex, root) in roots.withIndex()) {
            walk(root, screenId, registry, out, sources, "r$rootIndex", 0)
        }
        return Observation(screenId, app, activity, keyboardOpen, out, sources = sources)
    }

    private fun walk(
        node: NodeSnapshot,
        screenId: String,
        registry: RefRegistry,
        out: MutableList<BridgeElement>,
        sources: MutableMap<String, Any?>,
        path: String,
        depth: Int,
    ) {
        if (depth > 60) return
        if (node.visible) {
            val password = node.password
            val rawText = if (password) "" else (node.text ?: "")
            val rawDesc = if (password) "" else (node.contentDescription ?: "")
            val text = if (password) REDACTED else rawText.take(MAX_TEXT)
            val desc = if (password) "" else rawDesc.take(MAX_TEXT)
            val role = roleFor(node)
            val bounds = node.bounds
            val stableKey = node.viewId?.takeIf { it.isNotEmpty() }
                ?: "$path|${node.className}|${if (password) "pw" else "$text|$desc"}|${bounds.joinToString(",")}"
            val ref = registry.refFor(screenId, stableKey)
            out.add(
                BridgeElement(
                    ref = ref,
                    role = role,
                    text = text,
                    desc = desc,
                    bounds = bounds,
                    clickable = node.clickable,
                    editable = node.editable,
                    password = password,
                )
            )
            if (node.source != null) sources[ref] = node.source
        }
        for ((i, child) in node.children.withIndex()) {
            walk(child, screenId, registry, out, sources, "$path.$i", depth + 1)
        }
    }
}

// Full observe and since-diff. Password values are redacted before hashing, so
// no secret enters a ref, a diff or a model-visible map.
class ObserveSession(private val registry: RefRegistry = RefRegistry()) {
    private val lastFull = HashMap<String, LinkedHashMap<String, BridgeElement>>()

    @Synchronized
    fun observe(
        screenId: String,
        app: String,
        activity: String,
        keyboardOpen: Boolean,
        roots: List<NodeSnapshot>,
        screenSecure: Boolean = false,
    ): Observation {
        if (screenSecure) {
            lastFull.remove(screenId)
            registry.reset(screenId)
            return Observation(screenId, app, activity, keyboardOpen, emptyList(), screenSecure = true)
        }
        val current = ElementSerializer.serialize(screenId, app, activity, keyboardOpen, roots, registry)
        val prev = lastFull[screenId]
        val curMap = LinkedHashMap<String, BridgeElement>()
        for (e in current.elements) curMap[e.ref] = e
        lastFull[screenId] = curMap
        val added = ArrayList<String>()
        val removed = ArrayList<String>()
        val changed = ArrayList<String>()
        if (prev != null) {
            for (ref in curMap.keys) {
                val old = prev[ref]
                if (old == null) added.add(ref)
                else if (old != curMap[ref]) changed.add(ref)
            }
            for (ref in prev.keys) if (!curMap.containsKey(ref)) removed.add(ref)
        } else {
            added.addAll(curMap.keys)
        }
        return current.copy(added = added, removed = removed, changed = changed)
    }

    // Filter a fresh full observation to added and changed elements. Removed
    // refs stay in the removed list.
    fun diffOnly(full: Observation): Observation {
        val keep = (full.added + full.changed).toSet()
        return full.copy(elements = full.elements.filter { it.ref in keep })
    }

    @Synchronized
    fun clear() {
        lastFull.clear()
        registry.reset()
    }
}

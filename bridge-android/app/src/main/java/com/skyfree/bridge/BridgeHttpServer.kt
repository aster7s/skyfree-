package com.skyfree.bridge

import com.skyfree.bridge.core.Cors
import com.skyfree.bridge.core.HttpRequest
import com.skyfree.bridge.core.HttpResponse
import com.skyfree.bridge.core.HttpRouter
import com.skyfree.bridge.core.Json
import com.skyfree.bridge.core.TokenAuth
import java.io.BufferedInputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

// Loopback HTTP/1.1 and WebSocket server. It binds only 127.0.0.1, requires
// X-Bridge-Token for every endpoint except /health and OPTIONS, and reflects
// CORS only for the Skyfree origins.
class BridgeHttpServer(
    private val port: Int,
    private val router: HttpRouter,
    private val auth: TokenAuth,
) {
    private var serverSocket: ServerSocket? = null
    private val pool = Executors.newCachedThreadPool()
    private val clients = CopyOnWriteArraySet<WsClient>()
    private val running = AtomicBoolean(false)

    val isRunning: Boolean get() = running.get()

    @Synchronized
    fun start() {
        if (running.get()) return
        val ss = ServerSocket()
        ss.reuseAddress = true
        ss.bind(InetSocketAddress(InetAddress.getByName("127.0.0.1"), port))
        serverSocket = ss
        running.set(true)
        pool.execute { acceptLoop(ss) }
    }

    @Synchronized
    fun stop() {
        running.set(false)
        try { serverSocket?.close() } catch (_: Exception) {}
        serverSocket = null
        for (c in clients) try { c.socket.close() } catch (_: Exception) {}
        clients.clear()
        pool.shutdownNow()
    }

    fun broadcast(type: String, payload: Map<String, Any?> = emptyMap()) {
        if (clients.isEmpty()) return
        val msg = LinkedHashMap<String, Any?>()
        msg["type"] = type
        msg.putAll(payload)
        val text = Json.stringify(msg)
        for (c in clients) {
            try { c.send(text) } catch (_: Exception) { clients.remove(c) }
        }
    }

    private fun acceptLoop(ss: ServerSocket) {
        while (running.get()) {
            val socket = try {
                ss.accept()
            } catch (_: Exception) {
                if (!running.get()) break
                continue
            }
            try {
                pool.execute { handleClient(socket) }
            } catch (_: Exception) {
                try { socket.close() } catch (_: Exception) {}
            }
        }
    }

    private fun handleClient(socket: Socket) {
        var upgraded = false
        try {
            socket.soTimeout = 15_000
            val input = BufferedInputStream(socket.getInputStream())
            val out = socket.getOutputStream()
            val requestLine = readLine(input) ?: return
            val parts = requestLine.split(" ", limit = 3)
            if (parts.size < 2) {
                writeResponse(out, HttpResponse(400, mapOf("Content-Type" to "application/json"), "{\"ok\":false,\"error\":\"bad_request\"}"))
                return
            }
            val method = parts[0].uppercase()
            val target = parts[1]
            val path = target.substringBefore('?')
            val query = parseQuery(target.substringAfter('?', ""))
            val headers = LinkedHashMap<String, String>()
            while (true) {
                val line = readLine(input) ?: break
                if (line.isEmpty()) break
                val idx = line.indexOf(':')
                if (idx > 0) {
                    headers[line.substring(0, idx).trim().lowercase()] = line.substring(idx + 1).trim()
                }
            }
            val length = headers["content-length"]?.toIntOrNull() ?: 0
            if (length < 0 || length > 1_048_576) {
                writeResponse(out, HttpResponse(413, mapOf("Content-Type" to "application/json"), "{\"ok\":false,\"error\":\"too_large\"}"))
                return
            }
            val bodyBytes = readFully(input, length)
            val body = String(bodyBytes, Charsets.UTF_8)

            val wantsWs = headers["upgrade"]?.equals("websocket", ignoreCase = true) == true
            if (wantsWs && path == "/events") {
                upgraded = true
                handleWebSocket(socket, input, out, headers, query)
                return
            }

            val req = HttpRequest(method, path, query, headers, body)
            val response = try {
                router.handle(req)
            } catch (_: Exception) {
                HttpResponse(500, mapOf("Content-Type" to "application/json"), "{\"ok\":false,\"error\":\"internal_error\"}")
            }
            writeResponse(out, response)
        } catch (_: Exception) {
            // Client disconnected or timeout. Close quietly.
        } finally {
            if (!upgraded) try { socket.close() } catch (_: Exception) {}
        }
    }

    private fun handleWebSocket(
        socket: Socket,
        input: InputStream,
        out: OutputStream,
        headers: Map<String, String>,
        query: Map<String, String>,
    ) {
        try {
            val origin = headers["origin"]
            if (origin != null && !Cors.isAllowedOrigin(origin)) {
                writeResponse(out, HttpResponse(403, mapOf("Content-Type" to "application/json"), "{\"ok\":false,\"error\":\"origin_not_allowed\"}"))
                socket.close()
                return
            }
            if (!auth.validate(query["token"] ?: headers["x-bridge-token"])) {
                writeResponse(out, HttpResponse(401, mapOf("Content-Type" to "application/json"), "{\"ok\":false,\"error\":\"unauthorized\"}"))
                socket.close()
                return
            }
            val key = headers["sec-websocket-key"]
            if (key == null) {
                writeResponse(out, HttpResponse(400, mapOf("Content-Type" to "application/json"), "{\"ok\":false,\"error\":\"bad_websocket\"}"))
                socket.close()
                return
            }
            val accept = Base64.getEncoder().encodeToString(
                MessageDigest.getInstance("SHA-1").digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").toByteArray(Charsets.UTF_8))
            )
            val handshake = "HTTP/1.1 101 Switching Protocols\r\n" +
                "Upgrade: websocket\r\n" +
                "Connection: Upgrade\r\n" +
                "Sec-WebSocket-Accept: $accept\r\n\r\n"
            synchronized(out) {
                out.write(handshake.toByteArray(Charsets.UTF_8))
                out.flush()
            }
            socket.soTimeout = 0
            val client = WsClient(socket, out)
            clients.add(client)
            client.send(Json.stringify(Json.obj("type" to "hello", "name" to "Skyfree Bridge", "version" to "1.0.0")))
            try {
                while (running.get()) {
                    val head = input.read()
                    if (head < 0) break
                    val second = input.read()
                    if (second < 0) break
                    val opcode = head and 0x0F
                    val masked = (second and 0x80) != 0
                    var len = (second and 0x7F).toLong()
                    if (len == 126L) {
                        len = ((input.read() shl 8) or input.read()).toLong()
                    } else if (len == 127L) {
                        var l = 0L
                        for (i in 0 until 8) l = (l shl 8) or input.read().toLong()
                        len = l
                    }
                    if (len < 0 || len > 1_048_576) break
                    val mask = ByteArray(4)
                    if (masked) readFully(input, 4).copyInto(mask)
                    val payload = readFully(input, len.toInt())
                    if (masked) for (i in payload.indices) payload[i] = (payload[i].toInt() xor mask[i % 4].toInt()).toByte()
                    when (opcode) {
                        0x8 -> break
                        0x9 -> client.sendRaw(0x8A, payload) // pong
                        0x1 -> handleWsMessage(String(payload, Charsets.UTF_8), client)
                    }
                }
            } finally {
                clients.remove(client)
                try { socket.close() } catch (_: Exception) {}
            }
        } catch (_: Exception) {
            try { socket.close() } catch (_: Exception) {}
        }
    }

    private fun handleWsMessage(text: String, client: WsClient) {
        val action = try {
            val parsed = Json.parse(text).asJsonMapNullable()
            parsed?.get("action") as? String
        } catch (_: Exception) {
            null
        }
        if (action == "stop") {
            router.handle(HttpRequest("POST", "/stop", headers = mapOf("x-bridge-token" to auth.token)))
            client.send(Json.stringify(Json.obj("type" to "stopped", "ok" to true)))
        }
    }

    private fun Any?.asJsonMapNullable(): Map<String, Any?>? = this as? Map<String, Any?>

    private fun writeResponse(out: OutputStream, response: HttpResponse) {
        val body = response.body.toByteArray(Charsets.UTF_8)
        val headers = LinkedHashMap<String, String>()
        headers.putAll(response.headers)
        headers["Content-Length"] = body.size.toString()
        headers["Connection"] = "close"
        val sb = StringBuilder()
        sb.append("HTTP/1.1 ").append(response.status).append(' ').append(statusText(response.status)).append("\r\n")
        for ((k, v) in headers) sb.append(k).append(": ").append(v).append("\r\n")
        sb.append("\r\n")
        out.write(sb.toString().toByteArray(Charsets.UTF_8))
        if (body.isNotEmpty()) out.write(body)
        out.flush()
    }

    private fun statusText(status: Int): String = when (status) {
        200 -> "OK"
        204 -> "No Content"
        400 -> "Bad Request"
        401 -> "Unauthorized"
        403 -> "Forbidden"
        404 -> "Not Found"
        409 -> "Conflict"
        413 -> "Payload Too Large"
        429 -> "Too Many Requests"
        500 -> "Internal Server Error"
        else -> "OK"
    }

    private fun readLine(input: InputStream): String? {
        val sb = StringBuilder()
        var any = false
        while (true) {
            val b = input.read()
            if (b < 0) return if (any) sb.toString() else null
            any = true
            if (b == '\n'.code) break
            if (b != '\r'.code) sb.append(b.toChar())
            if (sb.length > 16_384) throw IllegalStateException("header too long")
        }
        return sb.toString()
    }

    private fun readFully(input: InputStream, count: Int): ByteArray {
        val data = ByteArray(count)
        var off = 0
        while (off < count) {
            val n = input.read(data, off, count - off)
            if (n < 0) break
            off += n
        }
        return if (off == count) data else data.copyOf(off)
    }

    private fun parseQuery(raw: String): Map<String, String> {
        if (raw.isEmpty()) return emptyMap()
        val map = LinkedHashMap<String, String>()
        for (part in raw.split('&')) {
            if (part.isEmpty()) continue
            val k = part.substringBefore('=')
            val v = part.substringAfter('=', "")
            try {
                val key = URLDecoder.decode(k, "UTF-8")
                val value = URLDecoder.decode(v, "UTF-8")
                if (!map.containsKey(key)) map[key] = value
            } catch (_: Exception) {
                // Ignore a malformed query pair.
            }
        }
        return map
    }

    private inner class WsClient(val socket: Socket, private val out: OutputStream) {
        fun send(text: String) = sendRaw(0x81, text.toByteArray(Charsets.UTF_8))

        fun sendRaw(opcode: Int, payload: ByteArray) {
            synchronized(out) {
                out.write(0x80 or (opcode and 0x0F))
                val len = payload.size
                when {
                    len < 126 -> out.write(len)
                    len <= 0xFFFF -> {
                        out.write(126)
                        out.write((len shr 8) and 0xFF)
                        out.write(len and 0xFF)
                    }
                    else -> {
                        out.write(127)
                        for (i in 7 downTo 0) out.write(((len.toLong() shr (i * 8)) and 0xFF).toInt())
                    }
                }
                out.write(payload)
                out.flush()
            }
        }
    }
}

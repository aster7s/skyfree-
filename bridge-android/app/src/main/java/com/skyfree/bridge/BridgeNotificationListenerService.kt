package com.skyfree.bridge

import android.app.Notification
import android.app.RemoteInput
import android.content.Intent
import android.os.Bundle
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import com.skyfree.bridge.core.Json

// Read-only notification access. List only notifications from apps the user
// opted in. Reply sends text only after the router has checked confirm and the
// user gesture token.
class BridgeNotificationListenerService : NotificationListenerService() {
    override fun onListenerConnected() {
        super.onListenerConnected()
        BridgeRuntime.attachNotifier(this)
    }

    override fun onListenerDisconnected() {
        BridgeRuntime.detachNotifier(this)
        super.onListenerDisconnected()
    }

    override fun onDestroy() {
        BridgeRuntime.detachNotifier(this)
        super.onDestroy()
    }

    private fun active(): List<StatusBarNotification> {
        return try {
            activeNotifications?.toList() ?: emptyList()
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun listNotifications(): List<Map<String, Any?>> {
        val out = ArrayList<Map<String, Any?>>()
        for (sbn in active()) {
            try {
                val extras = sbn.notification.extras
                val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString() ?: ""
                val text = (extras.getCharSequence(Notification.EXTRA_TEXT)
                    ?: extras.getCharSequence(Notification.EXTRA_BIG_TEXT))?.toString() ?: ""
                out.add(
                    Json.obj(
                        "id" to sbn.key,
                        "app" to sbn.packageName,
                        "title" to title.take(300),
                        "text" to text.take(1000),
                        "ts" to sbn.postTime,
                    )
                )
            } catch (_: Exception) {
                // Skip a notification that changed while reading.
            }
        }
        return out
    }

    fun appForNotification(id: String): String? {
        return active().firstOrNull { it.key == id }?.packageName
    }

    fun act(body: Map<String, Any?>): Map<String, Any?> {
        val id = body["id"] as? String ?: return err("id_required")
        val action = body["action"] as? String ?: return err("bad_action")
        val sbn = active().firstOrNull { it.key == id } ?: return err("notification_not_found")
        val n = sbn.notification
        return when (action) {
            "open" -> {
                val pi = n.contentIntent ?: return err("no_content_intent")
                try {
                    pi.send()
                    Json.obj("ok" to true, "id" to id, "action" to "open")
                } catch (_: Exception) {
                    err("open_failed")
                }
            }
            "dismiss" -> {
                try {
                    cancelNotification(sbn.key)
                    Json.obj("ok" to true, "id" to id, "action" to "dismiss")
                } catch (_: Exception) {
                    err("dismiss_failed")
                }
            }
            "reply" -> {
                // Text comes only from the request. The router already checked
                // confirm=true and a fresh user gesture token.
                val text = body["text"] as? String ?: ""
                if (text.isBlank()) return err("reply_text_required")
                val replyAction = n.actions?.firstOrNull { it.remoteInputs?.isNotEmpty() == true } ?: return err("reply_not_supported")
                return try {
                    val inputs = replyAction.remoteInputs
                    val intent = Intent()
                    val results = Bundle()
                    for (ri in inputs) results.putCharSequence(ri.resultKey, text)
                    RemoteInput.addResultsToIntent(inputs, intent, results)
                    replyAction.actionIntent.send(this, 0, intent)
                    Json.obj("ok" to true, "id" to id, "action" to "reply")
                } catch (_: Exception) {
                    err("reply_failed")
                }
            }
            else -> err("bad_action")
        }
    }

    private fun err(code: String): Map<String, Any?> = Json.obj("ok" to false, "error" to code)
}

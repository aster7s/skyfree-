package com.skyfree.bridge

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.IBinder

// Foreground service that owns the loopback server. The notification stays
// visible while the server runs and carries Stop, Continue and Stop task
// actions when the overlay permission is not granted.
class BridgeForegroundService : Service() {
    companion object {
        const val ACTION_START = "com.skyfree.bridge.action.START"
        const val ACTION_STOP_SERVER = "com.skyfree.bridge.action.STOP_SERVER"
        const val ACTION_CONTINUE = "com.skyfree.bridge.action.CONTINUE"
        const val ACTION_DENY_ASK = "com.skyfree.bridge.action.DENY_ASK"
        const val ACTION_MEDIA_RESULT = "com.skyfree.bridge.action.MEDIA_RESULT"
        const val EXTRA_REASON = "reason"
        const val EXTRA_PROMPT = "prompt"
        const val EXTRA_RESULT_CODE = "result_code"
        const val EXTRA_DATA = "data"
        const val CHANNEL_ID = "bridge_server"
        const val NOTIF_ID = 4211

        @Volatile
        var instance: BridgeForegroundService? = null
            private set

        fun start(context: Context) {
            val i = Intent(context, BridgeForegroundService::class.java).setAction(ACTION_START)
            if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(i) else context.startService(i)
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, BridgeForegroundService::class.java))
        }

        fun requestMediaProjection(context: Context, resultCode: Int, data: Intent) {
            val i = Intent(context, BridgeForegroundService::class.java)
                .setAction(ACTION_MEDIA_RESULT)
                .putExtra(EXTRA_RESULT_CODE, resultCode)
                .putExtra(EXTRA_DATA, data)
            if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(i) else context.startService(i)
        }
    }

    private var waiting = false
    private var askReason = ""
    private var askPrompt = ""
    private var statusText = "Starting…"

    override fun onCreate() {
        super.onCreate()
        instance = this
        BridgeRuntime.init(this)
        createChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP_SERVER -> {
                stopServerAndSelf()
                return START_NOT_STICKY
            }
            ACTION_CONTINUE -> {
                waiting = false
                BridgeRuntime.askGate.allow()
                OverlayBubble.hideAsk(this)
                showNormal("Running")
                return START_STICKY
            }
            ACTION_DENY_ASK -> {
                waiting = false
                BridgeRuntime.askGate.stop()
                OverlayBubble.hideAsk(this)
                showNormal("Stopped")
                return START_STICKY
            }
            ACTION_MEDIA_RESULT -> {
                startForegroundCompat(includeMedia = true)
                val code = intent.getIntExtra(EXTRA_RESULT_CODE, -1)
                val data: Intent? = if (Build.VERSION.SDK_INT >= 33) {
                    intent.getParcelableExtra(EXTRA_DATA, Intent::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(EXTRA_DATA)
                }
                if (code >= 0 && data != null) {
                    try {
                        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
                        MediaProjectionController.setProjection(mpm.getMediaProjection(code, data))
                    } catch (_: Exception) {
                        MediaProjectionController.clear()
                    }
                }
                if (!BridgeRuntime.isServerRunning) startServerInternal()
                showNormal(if (BridgeRuntime.isServerRunning) "Server on 127.0.0.1:${BridgeRuntime.serverPort}" else "Screen capture ready")
                return START_STICKY
            }
            else -> {
                startForegroundCompat(includeMedia = false)
                startServerInternal()
                showNormal(
                    if (BridgeRuntime.isServerRunning) "Server on 127.0.0.1:${BridgeRuntime.serverPort}"
                    else "Port ${BridgeRuntime.serverPort} busy: ${BridgeRuntime.lastError ?: "unknown"}"
                )
                return START_STICKY
            }
        }
    }

    private fun startServerInternal() {
        val ok = BridgeRuntime.startServer()
        if (!ok) statusText = "Port ${BridgeRuntime.serverPort} busy: ${BridgeRuntime.lastError ?: "unknown"}"
    }

    private fun stopServerAndSelf() {
        BridgeRuntime.stopServer()
        OverlayBubble.hideAll(this)
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    fun showNormal(text: String) {
        waiting = false
        statusText = text
        notifyNow()
    }

    fun showAsk(reason: String, prompt: String) {
        waiting = true
        askReason = reason
        askPrompt = prompt
        statusText = "Waiting for you"
        notifyNow()
    }

    private fun notifyNow() {
        if (instance !== this) return
        try {
            val nm = getSystemService(NotificationManager::class.java)
            nm.notify(NOTIF_ID, buildNotification())
        } catch (_: Exception) {}
    }

    private fun startForegroundCompat(includeMedia: Boolean) {
        val notification = buildNotification()
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                var types = ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                if (includeMedia) types = types or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                startForeground(NOTIF_ID, notification, types)
            } else if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIF_ID, notification)
            } else {
                startForeground(NOTIF_ID, notification)
            }
        } catch (_: Exception) {
            try { startForeground(NOTIF_ID, notification) } catch (_: Exception) {}
        }
    }

    private fun buildNotification(): Notification {
        val open = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        val contentIntent = PendingIntent.getActivity(this, 1, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val builder = Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_bridge)
            .setContentTitle("Skyfree Bridge")
            .setContentText(if (waiting) askPrompt.ifBlank { "Waiting for you: $askReason" } else statusText)
            .setContentIntent(contentIntent)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(Notification.CATEGORY_SERVICE)
        if (Build.VERSION.SDK_INT >= 31) builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        if (waiting) {
            builder.addAction(Notification.Action.Builder(null, "Continue", servicePending(ACTION_CONTINUE, 11)).build())
            builder.addAction(Notification.Action.Builder(null, "Stop task", servicePending(ACTION_DENY_ASK, 12)).build())
        } else {
            builder.addAction(Notification.Action.Builder(null, "Stop server", servicePending(ACTION_STOP_SERVER, 13)).build())
        }
        return builder.build()
    }

    private fun servicePending(action: String, requestCode: Int): PendingIntent {
        val i = Intent(this, BridgeForegroundService::class.java).setAction(action)
        return PendingIntent.getService(this, requestCode, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun createChannel() {
        val nm = getSystemService(NotificationManager::class.java)
        val channel = NotificationChannel(CHANNEL_ID, "Bridge server", NotificationManager.IMPORTANCE_LOW)
        channel.description = "Shows while the local Skyfree Bridge server runs."
        channel.setShowBadge(false)
        nm.createNotificationChannel(channel)
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        BridgeRuntime.stopServer()
        OverlayBubble.hideAll(this)
        try { stopForeground(STOP_FOREGROUND_REMOVE) } catch (_: Exception) {}
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}

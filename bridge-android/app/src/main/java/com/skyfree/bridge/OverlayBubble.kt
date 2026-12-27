package com.skyfree.bridge

import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import com.skyfree.bridge.core.HttpRequest

// Floating status bubble and ask_user bubble. Both need SYSTEM_ALERT_WINDOW.
// Without that permission the foreground notification carries the same
// Continue and Stop actions.
object OverlayBubble {
    private val main = Handler(Looper.getMainLooper())
    private var wm: WindowManager? = null
    private var statusView: View? = null
    private var askView: View? = null
    @Volatile private var statusRect = Rect()
    @Volatile private var askRect = Rect()

    fun coversPoint(x: Float, y: Float): Boolean {
        val px = x.toInt()
        val py = y.toInt()
        val s = statusRect
        val a = askRect
        return (s.width() > 0 && s.contains(px, py)) || (a.width() > 0 && a.contains(px, py))
    }

    private fun canDraw(context: Context): Boolean {
        return try { Settings.canDrawOverlays(context) } catch (_: Exception) { false }
    }

    fun updateStatus(context: Context, text: String) {
        main.post {
            if (!canDraw(context)) return@post
            try {
                val mgr = windowManager(context)
                if (statusView == null) {
                    val row = LinearLayout(context).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.CENTER_VERTICAL
                        setPadding(dp(context, 12), dp(context, 6), dp(context, 6), dp(context, 6))
                        background = pill(context)
                    }
                    val label = TextView(context).apply {
                        this.text = "Skyfree · $text"
                        setTextColor(Color.WHITE)
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                        maxLines = 2
                        setPadding(0, 0, dp(context, 8), 0)
                    }
                    val stop = Button(context).apply {
                        this.text = "Stop"
                        isAllCaps = false
                        setTextColor(0xFFC8A96A.toInt())
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                        setPadding(dp(context, 10), 0, dp(context, 10), 0)
                        minimumHeight = 0
                        minHeight = 0
                        minWidth = 0
                        setOnClickListener { stopTask() }
                    }
                    row.addView(label)
                    row.addView(stop)
                    label.tag = "label"
                    val params = overlayParams(context, Gravity.BOTTOM or Gravity.END, 16, 120)
                    mgr.addView(row, params)
                    statusView = row
                    trackRect(row, statusRect)
                } else {
                    val label = statusView?.findViewWithTag<TextView>("label")
                    label?.text = "Skyfree · $text"
                }
            } catch (_: Exception) {
                statusView = null
                statusRect = Rect()
            }
        }
    }

    fun showAsk(context: Context, reason: String, prompt: String, onContinue: () -> Unit, onStop: () -> Unit): Boolean {
        if (!canDraw(context)) return false
        main.post {
            try {
                hideAskNow()
                val mgr = windowManager(context)
                val col = LinearLayout(context).apply {
                    orientation = LinearLayout.VERTICAL
                    setPadding(dp(context, 16), dp(context, 14), dp(context, 16), dp(context, 12))
                    background = pill(context)
                }
                val title = TextView(context).apply {
                    text = "Skyfree needs you"
                    setTextColor(0xFFC8A96A.toInt())
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                    setTypeface(typeface, android.graphics.Typeface.BOLD)
                }
                val body = TextView(context).apply {
                    text = if (prompt.isBlank()) "Reason: $reason" else "$prompt\nReason: $reason"
                    setTextColor(Color.WHITE)
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                    setPadding(0, dp(context, 6), 0, dp(context, 10))
                }
                val buttons = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
                val stop = Button(context).apply {
                    text = "Stop"
                    isAllCaps = false
                    setOnClickListener {
                        main.post { hideAskNow() }
                        onStop()
                    }
                }
                val cont = Button(context).apply {
                    text = "Continue"
                    isAllCaps = false
                    setTextColor(0xFFC8A96A.toInt())
                    setOnClickListener {
                        main.post { hideAskNow() }
                        onContinue()
                    }
                }
                buttons.addView(stop)
                buttons.addView(cont)
                col.addView(title)
                col.addView(body)
                col.addView(buttons)
                val params = overlayParams(context, Gravity.CENTER, 16, 0)
                mgr.addView(col, params)
                askView = col
                trackRect(col, askRect)
            } catch (_: Exception) {
                askView = null
                askRect = Rect()
            }
        }
        return true
    }

    fun hideAsk(context: Context) {
        main.post { hideAskNow() }
    }

    fun hideAll(context: Context) {
        main.post {
            hideAskNow()
            try {
                statusView?.let { windowManager(context).removeView(it) }
            } catch (_: Exception) {}
            statusView = null
            statusRect = Rect()
        }
    }

    private fun hideAskNow() {
        try {
            askView?.let { view ->
                val ctx = view.context
                windowManager(ctx).removeView(view)
            }
        } catch (_: Exception) {}
        askView = null
        askRect = Rect()
    }

    private fun stopTask() {
        Thread {
            BridgeRuntime.router.handle(
                HttpRequest("POST", "/stop", headers = mapOf("x-bridge-token" to BridgeRuntime.tokenAuth.token))
            )
        }.start()
    }

    private fun trackRect(view: View, target: Rect) {
        val update = {
            val loc = IntArray(2)
            view.getLocationOnScreen(loc)
            target.set(loc[0], loc[1], loc[0] + view.width, loc[1] + view.height)
        }
        view.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> update() }
        view.post { update() }
    }

    private fun windowManager(context: Context): WindowManager {
        wm?.let { return it }
        val mgr = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        wm = mgr
        return mgr
    }

    private fun overlayParams(context: Context, gravity: Int, marginX: Int, marginBottom: Int): WindowManager.LayoutParams {
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }
        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        )
        params.gravity = gravity
        params.x = dp(context, marginX)
        params.y = dp(context, marginBottom)
        return params
    }

    private fun pill(context: Context): GradientDrawable = GradientDrawable().apply {
        cornerRadius = dp(context, 18).toFloat()
        setColor(0xEE0E1728.toInt())
        setStroke(dp(context, 1), 0xFFC8A96A.toInt())
    }

    private fun dp(context: Context, value: Int): Int {
        return (value * context.resources.displayMetrics.density + 0.5f).toInt()
    }
}

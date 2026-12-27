package com.skyfree.bridge

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import com.skyfree.bridge.core.HttpRequest
import java.io.File

class MainActivity : Activity() {
    companion object {
        const val EXTRA_OPEN_SHEET = "open_sheet"
        private const val REQ_MEDIA = 501
        private const val REQ_NOTIFICATIONS = 502
        private const val BG = 0xFF070B14.toInt()
        private const val CARD = 0xFF0E1728.toInt()
        private const val GOLD = 0xFFC8A96A.toInt()
        private const val TEXT = 0xFFF2F5FA.toInt()
        private const val MUTED = 0xFFA9B4C4.toInt()
        private const val GOOD = 0xFF7BD88F.toInt()
        private const val BAD = 0xFFFF8A80.toInt()
        private val APPS = listOf(
            "com.android.settings" to "Settings",
            "com.android.chrome" to "Chrome",
            "com.google.android.youtube" to "YouTube",
        )
    }

    private val main = Handler(Looper.getMainLooper())
    private lateinit var root: LinearLayout
    private lateinit var statusView: TextView
    private lateinit var tokenView: TextView
    private lateinit var auditView: TextView
    private lateinit var startBtn: Button
    private lateinit var stopBtn: Button
    private val allowChecks = LinkedHashMap<String, CheckBox>()
    private val notifChecks = LinkedHashMap<String, CheckBox>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        BridgeRuntime.init(this)
        buildUi()
        handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        if (intent != null) {
            setIntent(intent)
            handleIntent(intent)
        }
    }

    override fun onResume() {
        super.onResume()
        refresh()
    }

    private fun handleIntent(intent: Intent?) {
        if (intent?.getBooleanExtra(EXTRA_OPEN_SHEET, false) == true) {
            root.post { root.requestFocus() }
            Toast.makeText(this, "Bridge command sheet", Toast.LENGTH_SHORT).show()
        }
    }

    private fun buildUi() {
        val scroll = ScrollView(this).apply { setBackgroundColor(BG); isFillViewport = true }
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(28), dp(18), dp(48))
            setBackgroundColor(BG)
        }
        scroll.addView(root)
        setContentView(scroll)

        root.addView(label("SKYFREE 2.0 · COMPANION", 11f, GOLD, true))
        root.addView(label("Skyfree Bridge", 30f, TEXT, true).apply {
            setPadding(0, dp(4), 0, dp(4))
            typeface = Typeface.create("serif", Typeface.BOLD)
        })
        root.addView(label("The hands for the Skyfree brain. Local server on 127.0.0.1. No root. No cloud. No stealth.", 14f, MUTED, false).apply {
            setPadding(0, 0, 0, dp(18))
        })

        // Command sheet card.
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(14), dp(14), dp(14))
            background = android.graphics.drawable.GradientDrawable().apply {
                cornerRadius = dp(16).toFloat()
                setColor(CARD)
                setStroke(dp(1), 0x334A6088)
            }
        }
        card.addView(label("COMMAND SHEET", 11f, GOLD, true))
        statusView = label("", 14f, TEXT, false).apply { setPadding(0, dp(8), 0, dp(8)) }
        card.addView(statusView)

        startBtn = actionButton("START SERVER", primary = true) {
            BridgeRuntime.startServer()
            BridgeForegroundService.start(this)
            main.postDelayed({ refresh() }, 350)
        }
        card.addView(startBtn)
        stopBtn = actionButton("STOP SERVER", primary = false) {
            BridgeForegroundService.stop(this)
            OverlayBubble.hideAll(this)
            main.postDelayed({ refresh() }, 250)
        }
        card.addView(stopBtn)
        card.addView(actionButton("COPY TOKEN", primary = false) {
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            cm.setPrimaryClip(ClipData.newPlainText("Skyfree Bridge token", BridgeRuntime.tokenAuth.token))
            Toast.makeText(this, "Token copied. Paste it in Skyfree Settings.", Toast.LENGTH_SHORT).show()
        })
        card.addView(actionButton("STOP CURRENT TASK", primary = false) {
            Thread {
                BridgeRuntime.router.handle(
                    HttpRequest("POST", "/stop", headers = mapOf("x-bridge-token" to BridgeRuntime.tokenAuth.token))
                )
                main.post { refresh() }
            }.start()
        })

        card.addView(label("SESSION TOKEN (X-Bridge-Token)", 10f, MUTED, true).apply { setPadding(0, dp(12), 0, dp(4)) })
        tokenView = label("", 14f, GOLD, true).apply {
            typeface = Typeface.MONOSPACE
            setTextIsSelectable(true)
            setPadding(dp(8), dp(8), dp(8), dp(8))
            setBackgroundColor(0xFF14213A.toInt())
        }
        card.addView(tokenView)
        card.addView(label("The token changes each time the app or phone restarts. Header name: X-Bridge-Token.", 11f, MUTED, false).apply {
            setPadding(0, dp(6), 0, 0)
        })
        root.addView(card)

        root.addView(section("STEP 1 · PERMISSIONS"))
        root.addView(actionButton("Enable Accessibility service", false) {
            openSettings(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        })
        root.addView(actionButton("Enable Notification access", false) {
            openSettings(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        })
        root.addView(actionButton("Allow display over other apps (floating bubbles)", false) {
            try {
                openSettings(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
            } catch (_: Exception) {
                openSettings(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION))
            }
        })
        root.addView(actionButton("Allow notifications (Android 13+)", false) {
            if (Build.VERSION.SDK_INT >= 33) {
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQ_NOTIFICATIONS)
            } else {
                toast("Notifications are allowed on this Android version.")
            }
        })
        root.addView(actionButton("Allow one-session screen capture (fallback)", false) {
            try {
                val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
                startActivityForResult(mpm.createScreenCaptureIntent(), REQ_MEDIA)
            } catch (_: Exception) {
                toast("Screen capture is not available on this phone.")
            }
        })

        root.addView(section("APP ALLOWLIST"))
        root.addView(label("The Bridge refuses apps that are not checked here, even if Skyfree asks.", 12f, MUTED, false).apply {
            setPadding(0, 0, 0, dp(6))
        })
        for ((pkg, name) in APPS) {
            val cb = CheckBox(this).apply {
                text = "$name  ·  $pkg"
                setTextColor(TEXT)
                textSize = 14f
                buttonTintList = ColorStateList.valueOf(GOLD)
                setChecked(BridgeRuntime.allowlist.isAllowed(pkg))
                setOnCheckedChangeListener { _, checked ->
                    BridgeRuntime.allowlist.setAllowed(pkg, checked)
                    BridgeRuntime.saveAllowlist()
                    refresh()
                }
            }
            allowChecks[pkg] = cb
            root.addView(cb)
        }
        val customRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val customInput = EditText(this).apply {
            hint = "other.package.name"
            setHintTextColor(0xFF6F7C90.toInt())
            setTextColor(TEXT)
            textSize = 13f
            setSingleLine(true)
        }
        val addBtn = Button(this).apply {
            text = "ADD"
            isAllCaps = false
            setTextColor(GOLD)
            backgroundTintList = ColorStateList.valueOf(0xFF1A2740.toInt())
            setOnClickListener {
                val pkg = customInput.text.toString().trim()
                if (pkg.contains('.') && pkg.length < 120) {
                    BridgeRuntime.allowlist.add(pkg)
                    BridgeRuntime.saveAllowlist()
                    customInput.setText("")
                    rebuildAfterCheckboxChange(pkg)
                } else {
                    toast("Enter a full package name, for example com.android.calculator2")
                }
            }
        }
        customRow.addView(customInput, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        customRow.addView(addBtn)
        root.addView(customRow)
        val extra = BridgeRuntime.allowlist.list().filter { p -> APPS.none { it.first == p } }
        for (pkg in extra) {
            val cb = CheckBox(this).apply {
                text = pkg
                setTextColor(TEXT)
                textSize = 14f
                buttonTintList = ColorStateList.valueOf(GOLD)
                setChecked(true)
                setOnCheckedChangeListener { _, checked ->
                    BridgeRuntime.allowlist.setAllowed(pkg, checked)
                    BridgeRuntime.saveAllowlist()
                }
            }
            root.addView(cb)
        }

        root.addView(section("NOTIFICATION ACCESS · PER-APP OPT-IN"))
        root.addView(label("Notifications stay hidden from the Bridge until you check the app here.", 12f, MUTED, false).apply {
            setPadding(0, 0, 0, dp(6))
        })
        for ((pkg, name) in APPS) {
            val cb = CheckBox(this).apply {
                text = "$name  ·  $pkg"
                setTextColor(TEXT)
                textSize = 14f
                buttonTintList = ColorStateList.valueOf(GOLD)
                setChecked(BridgeRuntime.notificationPolicy.isOptedIn(pkg))
                setOnCheckedChangeListener { _, checked ->
                    BridgeRuntime.notificationPolicy.setOpted(pkg, checked)
                    BridgeRuntime.saveNotifications()
                }
            }
            notifChecks[pkg] = cb
            root.addView(cb)
        }

        root.addView(section("ANDROID 13+ · ALLOW RESTRICTED SETTINGS"))
        root.addView(label(
            "Android 13 and newer block Accessibility and Notification access for APKs installed outside Play.\n\n" +
                "1. Install the Skyfree Bridge APK from the GitHub Actions artifact or the direct link.\n" +
                "2. Open the Skyfree Bridge app once.\n" +
                "3. Go to Settings → Apps → Skyfree Bridge.\n" +
                "4. Tap the three-dot menu (⋮) at the top right.\n" +
                "5. Tap “Allow restricted settings” and confirm.\n" +
                "6. Come back here and enable Accessibility and Notification access.\n" +
                "7. Tap START SERVER, copy the token, then paste it in Skyfree Settings → Skyfree Bridge → Connect.",
            14f, TEXT, false,
        ).apply { setLineSpacing(dp(3).toFloat(), 1f); setPadding(0, 0, 0, dp(8)) })
        root.addView(actionButton("Open Skyfree Bridge app info", false) {
            try {
                openSettings(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
            } catch (_: Exception) {
                toast("Open Android Settings → Apps → Skyfree Bridge.")
            }
        })

        root.addView(section("AUDIT LOG · LOCAL JSONL"))
        root.addView(label("Saved at files/bridge-audit.jsonl. It records ts, action, app, ref and result only. No passwords or typed text.", 12f, MUTED, false).apply {
            setPadding(0, 0, 0, dp(6))
        })
        auditView = label("", 11f, MUTED, false).apply {
            typeface = Typeface.MONOSPACE
            setTextIsSelectable(true)
            setBackgroundColor(CARD)
            setPadding(dp(8), dp(8), dp(8), dp(8))
        }
        root.addView(auditView)

        root.addView(label("Skyfree Bridge 1.0.0 · loopback only · no root · no auto-login · no CAPTCHA solving", 11f, 0xFF6F7C90.toInt(), false).apply {
            setPadding(0, dp(20), 0, 0)
        })
    }

    private fun rebuildAfterCheckboxChange(newPkg: String) {
        // Rebuild once so the new allowlist package gets its own checkbox.
        buildUi()
        handleIntent(null)
        refresh()
    }

    private fun refresh() {
        val acc = BridgeRuntime.isAccessibilityConnected
        val notif = BridgeRuntime.isNotificationConnected
        val running = BridgeRuntime.isServerRunning
        val sb = StringBuilder()
        sb.append("Accessibility: ").append(if (acc) "ON" else "OFF").append('\n')
        sb.append("Notification access: ").append(if (notif) "ON" else "OFF").append('\n')
        sb.append("Server: ")
        if (running) sb.append("RUNNING at http://127.0.0.1:").append(BridgeRuntime.serverPort)
        else sb.append("STOPPED")
        if (!BridgeRuntime.lastStep.isBlank()) sb.append('\n').append("Step: ").append(BridgeRuntime.lastStep.take(120))
        statusView.text = sb.toString()
        statusView.setTextColor(if (running && acc) GOOD else TEXT)
        tokenView.text = BridgeRuntime.tokenAuth.token
        startBtn.isEnabled = !running
        stopBtn.isEnabled = running
        for ((pkg, cb) in allowChecks) cb.isChecked = BridgeRuntime.allowlist.isAllowed(pkg)
        for ((pkg, cb) in notifChecks) cb.isChecked = BridgeRuntime.notificationPolicy.isOptedIn(pkg)
        auditView.text = readAudit()
    }

    private fun readAudit(): String {
        return try {
            val file = File(filesDir, "bridge-audit.jsonl")
            if (!file.exists()) "No audit entries yet."
            else file.readLines().takeLast(12).joinToString("\n").ifBlank { "No audit entries yet." }
        } catch (_: Exception) {
            "Audit log is not readable."
        }
    }

    private fun openSettings(intent: Intent) {
        try {
            startActivity(intent)
        } catch (_: Exception) {
            toast("This phone has no settings screen for that item.")
        }
    }

    private fun actionButton(text: String, primary: Boolean, onClick: () -> Unit): Button {
        return Button(this).apply {
            this.text = text
            isAllCaps = false
            textSize = 14f
            setTextColor(if (primary) BG else TEXT)
            backgroundTintList = ColorStateList.valueOf(if (primary) GOLD else 0xFF1A2740.toInt())
            setOnClickListener { onClick() }
            setPadding(dp(8), dp(8), dp(8), dp(8))
        }
    }

    private fun section(title: String): TextView {
        return label(title, 11f, GOLD, true).apply {
            setPadding(0, dp(24), 0, dp(8))
            letterSpacing = 0.08f
        }
    }

    private fun label(text: String, size: Float, color: Int, bold: Boolean): TextView {
        return TextView(this).apply {
            this.text = text
            setTextColor(color)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
            if (bold) typeface = Typeface.DEFAULT_BOLD
        }
    }

    private fun toast(msg: String) {
        Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density + 0.5f).toInt()

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_MEDIA) {
            if (resultCode == RESULT_OK && data != null) {
                BridgeForegroundService.requestMediaProjection(this, resultCode, data)
                toast("Screen capture allowed for this session.")
                main.postDelayed({ refresh() }, 400)
            } else {
                toast("Screen capture was not allowed.")
            }
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_NOTIFICATIONS) {
            val granted = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
            toast(if (granted) "Notifications allowed." else "Notifications were not allowed.")
        }
    }
}

package com.hotspotkeeper

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

class MainActivity : Activity() {

    private lateinit var status: TextView
    private lateinit var toggle: Button
    private lateinit var verifyBtn: Button
    private lateinit var logView: TextView

    private val ui = Handler(Looper.getMainLooper())
    private val tick = object : Runnable {
        override fun run() { refresh(); ui.postDelayed(this, 2000) }
    }
    private val verifyOptions = intArrayOf(0, 5, 15, 30, 60)

    private val prefs get() = getSharedPreferences(KeeperService.PREFS, Context.MODE_PRIVATE)

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        if (Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)

        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 48, 48, 48)
        }
        fun btn(label: String, onClick: () -> Unit) = Button(this).apply {
            text = label
            setOnClickListener { onClick(); refresh() }
            col.addView(this, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }

        status = TextView(this).apply { textSize = 16f }
        col.addView(status)

        btn("1. Enable accessibility service") {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        }
        btn("2. Allow unrestricted battery use") {
            startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
        }
        btn("3. Allow display over other apps (needed to work in background)") {
            startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
        }
        toggle = btn("4. Start keeping hotspot on") {
            val on = !prefs.getBoolean(KeeperService.KEY_ON, false)
            prefs.edit().putBoolean(KeeperService.KEY_ON, on).apply()
            if (on) KeeperService.start(this) else KeeperService.stop(this)
        }
        verifyBtn = btn("") {
            val cur = prefs.getInt(KeeperService.KEY_VERIFY_MIN, KeeperService.DEFAULT_VERIFY_MIN)
            val next = verifyOptions[(verifyOptions.indexOf(cur) + 1).mod(verifyOptions.size)]
            prefs.edit().putInt(KeeperService.KEY_VERIFY_MIN, next).apply()
        }
        btn("Test: check / turn hotspot on now") {
            val svc = HotspotAccessibilityService.instance
            if (svc == null) AppLog.d("test: accessibility service is not enabled") else svc.enableHotspot(true)
        }
        btn("Copy log") {
            (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager)
                .setPrimaryClip(ClipData.newPlainText("Hotspot Keeper log", AppLog.dump()))
        }

        logView = TextView(this).apply {
            typeface = Typeface.MONOSPACE
            textSize = 11f
            setPadding(0, 24, 0, 0)
        }
        col.addView(logView)

        setContentView(ScrollView(this).apply { addView(col) })
    }

    override fun onResume() { super.onResume(); ui.post(tick) }
    override fun onPause() { super.onPause(); ui.removeCallbacks(tick) }

    private fun refresh() {
        val a11y = HotspotAccessibilityService.instance != null
        val battery = getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)
        val overlay = Settings.canDrawOverlays(this)
        val running = prefs.getBoolean(KeeperService.KEY_ON, false)
        val verifyMin = prefs.getInt(KeeperService.KEY_VERIFY_MIN, KeeperService.DEFAULT_VERIFY_MIN)
        val d = HotspotControl.detect(this)
        status.text = buildString {
            appendLine("Hotspot (app's guess): " + (if (d.on) "ON" else "OFF") + if (d.trusted) "" else " (not reliable on this phone)")
            appendLine("1 Accessibility service: " + if (a11y) "enabled" else "NOT enabled")
            appendLine("2 Battery unrestricted: " + if (battery) "yes" else "no")
            appendLine("3 Display over other apps: " + if (overlay) "allowed" else "NOT allowed")
            appendLine("4 Keeper: " + if (running) "running" else "stopped")
        }
        toggle.text = if (running) "4. Stop keeping hotspot on" else "4. Start keeping hotspot on"
        verifyBtn.text = if (verifyMin == 0) "Idle Settings check: OFF (tap to change)" else "Idle Settings check every $verifyMin min (tap to change)"
        logView.text = "Log:\n" + AppLog.dump()
    }
}

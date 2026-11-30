package com.hotspotkeeper

import android.accessibilityservice.AccessibilityService
import android.content.ComponentName
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

/**
 * Android does not let normal apps toggle the hotspot. This service does what you would do by hand:
 * opens the hotspot settings screen and taps the switch. It only touches the Settings app.
 */
class HotspotAccessibilityService : AccessibilityService() {

    companion object {
        @Volatile var instance: HotspotAccessibilityService? = null
        private const val WINDOW_MS = 25_000L
        private val HOTSPOT = Regex("(?i)hotspot")
        private val NOT_HOTSPOT = Regex("(?i)bluetooth|usb|ethernet")
        private val HOTSPOT_ROW = Regex("(?i)(portable|mobile|wi-?fi)\\s*hotspot|hotspot")
    }

    private val handler = Handler(Looper.getMainLooper())
    @Volatile private var deadline = 0L
    @Volatile private var verifyMode = false
    private var lastRowClick = 0L

    private val ticker = object : Runnable {
        override fun run() {
            if (System.currentTimeMillis() > deadline) {
                if (deadline != 0L) { AppLog.d("gave up after 25s (couldn't find/flip the switch)"); deadline = 0 }
                return
            }
            attempt()
            handler.postDelayed(this, 1000)
        }
    }

    override fun onServiceConnected() { instance = this; AppLog.d("accessibility service connected") }

    override fun onUnbind(intent: Intent?): Boolean {
        instance = null
        return super.onUnbind(intent)
    }

    override fun onInterrupt() {}

    /**
     * verify = true: ignore the app's own on/off guess and trust the switch shown in Settings.
     */
    fun enableHotspot(verify: Boolean) {
        val now = System.currentTimeMillis()
        if (now < deadline) return // already working on it
        verifyMode = verify
        deadline = now + WINDOW_MS
        AppLog.d("opening hotspot settings (verify=$verify)")
        openTetherSettings()
        handler.removeCallbacks(ticker)
        handler.postDelayed(ticker, 1500)
        handler.postDelayed({
            if (System.currentTimeMillis() < deadline) {
                val pkg = rootInActiveWindow?.packageName?.toString()
                if (pkg == null || !pkg.contains("settings", ignoreCase = true)) {
                    AppLog.d("Settings did not open (window=$pkg). Background launch is probably blocked: allow 'Display over other apps' in the app.")
                }
            }
        }, 4000)
    }

    private fun openTetherSettings() {
        val candidates = listOf(
            Intent().setComponent(ComponentName("com.android.settings", "com.android.settings.TetherSettings")),
            Intent().setComponent(ComponentName("com.android.settings", "com.android.settings.Settings\$TetherSettingsActivity")),
            Intent(Settings.ACTION_WIRELESS_SETTINGS)
        )
        for (i in candidates) {
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            if (i.resolveActivity(packageManager) != null) {
                try { startActivity(i); return } catch (t: Throwable) { AppLog.d("startActivity failed: ${t.javaClass.simpleName}") }
            }
        }
        AppLog.d("no settings screen could be launched")
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (System.currentTimeMillis() <= deadline) attempt()
    }

    private fun attempt() {
        if (!verifyMode && HotspotControl.isOn(this)) { finish("detected on"); return }
        val root = rootInActiveWindow ?: return
        if (root.packageName?.contains("settings", ignoreCase = true) != true) return

        // 1) A hotspot switch that is visible: flip it if off.
        val sw = findHotspotSwitch(root)
        if (sw != null) {
            if (sw.isChecked) finish("switch is on") else { AppLog.d("hotspot switch is off -> tapping it"); click(sw) }
            return
        }
        // 2) Otherwise open the hotspot row (e.g. Pixel: "Hotspot & tethering" -> "Wi-Fi hotspot").
        val now = System.currentTimeMillis()
        if (now - lastRowClick < 2500) return
        findNode(root) { !it.isCheckable && it.text?.let { t -> HOTSPOT_ROW.containsMatchIn(t) && !NOT_HOTSPOT.containsMatchIn(t) } == true }
            ?.let { lastRowClick = now; AppLog.d("opening hotspot row: ${it.text}"); click(it) }
    }

    private fun finish(reason: String) {
        AppLog.d("hotspot is ON ($reason)")
        deadline = 0
        handler.removeCallbacks(ticker)
        handler.postDelayed({ performGlobalAction(GLOBAL_ACTION_HOME) }, 800)
    }

    private fun findHotspotSwitch(root: AccessibilityNodeInfo): AccessibilityNodeInfo? =
        findNode(root) { n ->
            n.isCheckable && labelNear(n).let { HOTSPOT.containsMatchIn(it) && !NOT_HOTSPOT.containsMatchIn(it) }
        }

    /** Text of the switch and its own row only (not the whole list), so other rows don't match. */
    private fun labelNear(n: AccessibilityNodeInfo): String {
        val sb = StringBuilder()
        collectText(n, sb, 0)
        var cur = n.parent
        var hops = 0
        while (cur != null && hops < 2 && cur.childCount <= 4) {
            collectText(cur, sb, 0)
            cur = cur.parent
            hops++
        }
        return sb.toString()
    }

    private fun collectText(n: AccessibilityNodeInfo, sb: StringBuilder, depth: Int) {
        n.text?.let { sb.append(it).append(' ') }
        n.contentDescription?.let { sb.append(it).append(' ') }
        if (depth >= 3) return
        for (i in 0 until n.childCount) n.getChild(i)?.let { collectText(it, sb, depth + 1) }
    }

    private fun findNode(n: AccessibilityNodeInfo, pred: (AccessibilityNodeInfo) -> Boolean): AccessibilityNodeInfo? {
        if (pred(n)) return n
        for (i in 0 until n.childCount) {
            val c = n.getChild(i) ?: continue
            findNode(c, pred)?.let { return it }
        }
        return null
    }

    private fun click(n: AccessibilityNodeInfo) {
        var cur: AccessibilityNodeInfo? = n
        while (cur != null) {
            if (cur.isClickable && cur.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return
            cur = cur.parent
        }
    }
}

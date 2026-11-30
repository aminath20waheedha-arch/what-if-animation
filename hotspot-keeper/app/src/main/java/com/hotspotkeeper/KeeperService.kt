package com.hotspotkeeper

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager

/**
 * Foreground service. Every 20s it asks "is the hotspot on?". If it's confident the answer is no, it turns
 * it on. Because newer Android hides the hotspot state from apps, it also re-checks the real switch in
 * Settings every few minutes (set in the app), which works even when the app can't tell.
 */
class KeeperService : Service() {

    companion object {
        const val PREFS = "keeper"
        const val KEY_ON = "enabled"
        const val KEY_VERIFY_MIN = "verify_min"
        const val DEFAULT_VERIFY_MIN = 15
        private const val CHANNEL = "keeper"
        private const val CHECK_MS = 20_000L
        private const val RETRY_COOLDOWN_MS = 45_000L
        private const val MAX_COOLDOWN_MS = 15 * 60_000L

        fun start(ctx: Context) {
            val i = Intent(ctx, KeeperService::class.java)
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
        }

        fun stop(ctx: Context) { ctx.stopService(Intent(ctx, KeeperService::class.java)) }
    }

    private val handler = Handler(Looper.getMainLooper())
    private var lastAttempt = 0L
    private var lastVerify = System.currentTimeMillis()
    private var lastState: Boolean? = null
    private var warnedNoA11y = false
    private var warnedUntrusted = false
    private var fails = 0
    private var seenOutcomeAt = 0L
    private var wake: PowerManager.WakeLock? = null

    private val loop = object : Runnable {
        override fun run() { check(); handler.postDelayed(this, CHECK_MS) }
    }

    private val apReceiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context?, i: Intent?) {
            AppLog.d("hotspot state broadcast received")
            handler.postDelayed({ check() }, 3000)
        }
    }

    override fun onCreate() {
        super.onCreate()
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Hotspot Keeper", NotificationManager.IMPORTANCE_LOW))
        val n = Notification.Builder(this, CHANNEL)
            .setContentTitle("Hotspot Keeper is running")
            .setContentText("Keeping your hotspot on")
            .setSmallIcon(android.R.drawable.ic_menu_share)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(1, n)
        }
        registerReceiver(apReceiver, IntentFilter("android.net.wifi.WIFI_AP_STATE_CHANGED"))
        AppLog.d("keeper service started")
        handler.post(loop)
    }

    private fun check() {
        val d = HotspotControl.detect(this)
        if (lastState != d.on) {
            AppLog.d("hotspot looks ${if (d.on) "ON" else "OFF"} via ${d.how}" + if (d.trusted) "" else " (not trusted)")
            lastState = d.on
        }
        val svc = HotspotAccessibilityService.instance
        if (svc == null) {
            if (!warnedNoA11y) { AppLog.d("accessibility service is NOT enabled - can't turn the hotspot on"); warnedNoA11y = true }
            return
        }
        warnedNoA11y = false

        val now = System.currentTimeMillis()
        val outcomeAt = HotspotAccessibilityService.outcomeAt
        if (outcomeAt != seenOutcomeAt) {
            seenOutcomeAt = outcomeAt
            if (HotspotAccessibilityService.lastOutcome == 1) fails = 0 else { fails++; AppLog.d("attempt failed ($fails in a row); backing off") }
        }
        val cooldown = minOf(MAX_COOLDOWN_MS, RETRY_COOLDOWN_MS shl minOf(fails, 5))
        val verifyMin = getSharedPreferences(PREFS, Context.MODE_PRIVATE).getInt(KEY_VERIFY_MIN, DEFAULT_VERIFY_MIN)
        val verifyDue = verifyMin > 0 && now - lastVerify >= verifyMin * 60_000L

        if (!d.trusted && !warnedUntrusted) {
            AppLog.d("can't read hotspot state on this phone; relying on the Settings check every $verifyMin min")
            warnedUntrusted = true
        }

        val confidentlyOff = d.trusted && !d.on
        if (confidentlyOff) {
            if (now - lastAttempt < cooldown) return
            lastAttempt = now
            lastVerify = now
            AppLog.d("hotspot is off -> turning it on")
            wakeScreen()
            svc.enableHotspot(false)
        } else if (verifyDue && !getSystemService(PowerManager::class.java).isInteractive) {
            // Only recheck while the phone is idle (screen off), so it never interrupts you.
            lastVerify = now
            AppLog.d("periodic check of the hotspot switch")
            wakeScreen()
            svc.enableHotspot(true)
        }
    }

    @Suppress("DEPRECATION")
    private fun wakeScreen() {
        val pm = getSystemService(PowerManager::class.java)
        if (pm.isInteractive) return
        wake?.takeIf { it.isHeld }?.release()
        wake = pm.newWakeLock(
            PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
            "hotspotkeeper:wake"
        ).also { it.acquire(30_000) }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int) = START_STICKY

    override fun onDestroy() {
        AppLog.d("keeper service stopped")
        handler.removeCallbacksAndMessages(null)
        try { unregisterReceiver(apReceiver) } catch (_: Throwable) {}
        wake?.takeIf { it.isHeld }?.release()
        super.onDestroy()
    }

    override fun onBind(i: Intent?): IBinder? = null
}

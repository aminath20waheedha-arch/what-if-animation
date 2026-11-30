package com.hotspotkeeper

import android.content.Context
import android.net.wifi.WifiManager
import java.net.Inet4Address
import java.net.NetworkInterface

object HotspotControl {

    /**
     * on      = best guess whether the hotspot is running
     * trusted = false when the guess can't be relied on (newer Android hides this from apps),
     *           in which case the periodic Settings-screen check is what keeps the hotspot on
     */
    class Detect(val on: Boolean, val trusted: Boolean, val how: String)

    @Volatile private var scanHasSeenAp = false

    fun isOn(ctx: Context): Boolean = detect(ctx).on

    fun detect(ctx: Context): Detect {
        var reflErr = ""
        try {
            val wm = ctx.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
            val m = WifiManager::class.java.getDeclaredMethod("isWifiApEnabled")
            m.isAccessible = true
            return Detect(m.invoke(wm) as Boolean, true, "isWifiApEnabled")
        } catch (t: Throwable) {
            reflErr = t.javaClass.simpleName
        }
        return try {
            val all = NetworkInterface.getNetworkInterfaces().toList()
            val cand = all.filter { it.name.startsWith("ap") || it.name.startsWith("swlan") || it.name == "wlan1" }
            val on = cand.any { ni -> ni.isUp && ni.inetAddresses.toList().any { it is Inet4Address } }
            if (on) scanHasSeenAp = true
            val desc = cand.joinToString(",") { ni ->
                "${ni.name}:${if (ni.isUp) "up" else "down"}:${ni.inetAddresses.toList().count { it is Inet4Address }}ip"
            }
            // An "off" answer is only believable once we've seen the scan detect the hotspot as on.
            Detect(on, on || scanHasSeenAp, "scan[${all.size} ifaces; ${desc.ifEmpty { "no ap iface" }}] (reflection:$reflErr)")
        } catch (t: Throwable) {
            Detect(false, false, "scan failed ${t.javaClass.simpleName} (reflection:$reflErr)")
        }
    }
}

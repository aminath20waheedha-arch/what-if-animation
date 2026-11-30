package com.hotspotkeeper

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Tiny in-memory log shown on the main screen so you can see what the app saw and did. */
object AppLog {
    private val lines = ArrayDeque<String>()
    private val fmt = SimpleDateFormat("HH:mm:ss", Locale.US)

    @Synchronized
    fun d(msg: String) {
        lines.addLast("${fmt.format(Date())} $msg")
        while (lines.size > 80) lines.removeFirst()
    }

    @Synchronized
    fun dump(): String = lines.joinToString("\n")
}

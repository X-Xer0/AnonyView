package com.anonyview.app.core

import java.text.DateFormat
import java.util.Date
import java.util.Locale

/** Port of ui/src/format.ts (post-audit guards). */
object Format {
  private val units = listOf("K", "M", "B", "T")

  fun count(value: Long?): String {
    if (value == null || value < 0) return "—"
    var scaled = value.toDouble()
    if (scaled < 1000) return "${scaled.toLong()}"
    var unit = -1
    while (scaled >= 1000 && unit < units.size - 1) {
      scaled /= 1000
      unit++
    }
    if (scaled >= 999.95 && unit < units.size - 1) {
      scaled /= 1000
      unit++
    }
    return "${trimZeros(scaled)}${units[unit]}"
  }

  private fun trimZeros(n: Double): String {
    val s = String.format(Locale.US, "%.1f", n)
    return s.removeSuffix(".0")
  }

  fun date(unixSeconds: Long?): String {
    if (unixSeconds == null || unixSeconds !in 1..com.anonyview.app.domain.LAST_DATE) return ""
    return try {
      DateFormat.getDateInstance(DateFormat.LONG, Locale.getDefault()).format(Date(unixSeconds * 1000))
    } catch (_: Exception) {
      ""
    }
  }
}

package app.alessandros.phone

import android.app.AppOpsManager
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Process
import java.time.LocalDate
import java.time.ZoneId

data class UsageEntry(val packageName: String, val label: String?, val minutes: Double)

/**
 * FR-AND-03 / FR-TIT-12. Minutes in the foreground per app and day, from UsageStatsManager. Needs "Usage access", which only
 * the user can grant in system settings. Only package names and minutes are read: no titles, no content.
 */
object UsageReader {
    fun hasAccess(ctx: Context): Boolean {
        val ops = ctx.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
        val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.packageName)
        } else {
            @Suppress("DEPRECATION")
            ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.packageName)
        }
        return mode == AppOpsManager.MODE_ALLOWED
    }

    fun daily(ctx: Context, date: LocalDate, zone: ZoneId = ZoneId.systemDefault()): List<UsageEntry> {
        if (!hasAccess(ctx)) return emptyList()
        val start = date.atStartOfDay(zone).toInstant().toEpochMilli()
        val end = minOf(date.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli(), System.currentTimeMillis())
        if (end <= start) return emptyList()
        val usm = ctx.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
        val pm = ctx.packageManager
        return usm.queryAndAggregateUsageStats(start, end).values
            .filter { it.totalTimeInForeground >= 60_000 && it.packageName != ctx.packageName }
            .sortedByDescending { it.totalTimeInForeground }
            .take(200)
            .map {
                val label = try {
                    pm.getApplicationLabel(pm.getApplicationInfo(it.packageName, 0)).toString().take(80)
                } catch (e: PackageManager.NameNotFoundException) {
                    null
                }
                UsageEntry(it.packageName, label, Math.round(it.totalTimeInForeground / 6000.0) / 10.0)
            }
    }
}

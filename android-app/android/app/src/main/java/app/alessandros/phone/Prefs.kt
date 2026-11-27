package app.alessandros.phone

import android.content.Context
import android.content.SharedPreferences

/** What the background worker needs, kept in app-private storage (allowBackup is off, so it never leaves the phone). */
data class SyncConfig(
    val baseUrl: String,
    val token: String,
    val deviceName: String,
    val alarmFromPlan: Boolean,
    val alarmMode: String,
    val usageUpload: Boolean,
)

object Prefs {
    private const val FILE = "aos_sync"

    private fun of(ctx: Context): SharedPreferences = ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun load(ctx: Context): SyncConfig? {
        val p = of(ctx)
        val url = p.getString("baseUrl", null) ?: return null
        val token = p.getString("token", null) ?: return null
        return SyncConfig(
            baseUrl = url,
            token = token,
            deviceName = p.getString("deviceName", "My phone") ?: "My phone",
            alarmFromPlan = p.getBoolean("alarmFromPlan", false),
            alarmMode = p.getString("alarmMode", "manager") ?: "manager",
            usageUpload = p.getBoolean("usageUpload", false),
        )
    }

    fun save(ctx: Context, cfg: SyncConfig?) {
        val e = of(ctx).edit()
        if (cfg == null) {
            e.remove("baseUrl").remove("token")
        } else {
            e.putString("baseUrl", cfg.baseUrl)
                .putString("token", cfg.token)
                .putString("deviceName", cfg.deviceName)
                .putBoolean("alarmFromPlan", cfg.alarmFromPlan)
                .putString("alarmMode", cfg.alarmMode)
                .putBoolean("usageUpload", cfg.usageUpload)
        }
        e.apply()
    }

    /** The alarm AlarmManager currently holds (epoch millis + label), so a reboot can put it back. */
    fun pendingAlarm(ctx: Context): Pair<Long, String>? {
        val p = of(ctx)
        val at = p.getLong("alarmAt", 0L)
        return if (at > 0L) Pair(at, p.getString("alarmLabel", "") ?: "") else null
    }

    fun setPendingAlarm(ctx: Context, at: Long?, label: String = "") {
        val e = of(ctx).edit()
        if (at == null) e.remove("alarmAt").remove("alarmLabel") else e.putLong("alarmAt", at).putString("alarmLabel", label)
        e.apply()
    }

    fun usageFinalDay(ctx: Context): String? = of(ctx).getString("usageFinalDay", null)
    fun setUsageFinalDay(ctx: Context, day: String) = of(ctx).edit().putString("usageFinalDay", day).apply()
    fun setLastWorker(ctx: Context, status: String) = of(ctx).edit().putString("lastWorker", status).putLong("lastWorkerAt", System.currentTimeMillis()).apply()
}

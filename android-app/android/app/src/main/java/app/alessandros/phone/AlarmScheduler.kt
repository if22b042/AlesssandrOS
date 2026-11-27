package app.alessandros.phone

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.provider.AlarmClock
import java.time.OffsetDateTime

/**
 * FR-AND-01. Two ways to set the morning alarm, both only after the user switched "Set my alarm from the plan" on:
 *  - manager (default): AlarmManager.setAlarmClock with one fixed PendingIntent, so a new suggestion replaces the old
 *    alarm and nothing piles up. AlarmReceiver rings it with a notification.
 *  - clock-app: AlarmClock.ACTION_SET_ALARM with EXTRA_SKIP_UI. The clock app keeps every alarm it receives, and this app
 *    cannot remove them, so the manager mode is the tidier one.
 */
object AlarmScheduler {
    private const val REQUEST = 4711
    const val ACTION_RING = "app.alessandros.phone.RING"
    const val EXTRA_LABEL = "label"

    fun parseMillis(iso: String): Long = OffsetDateTime.parse(iso).toInstant().toEpochMilli()

    private fun ringIntent(ctx: Context, label: String): PendingIntent =
        PendingIntent.getBroadcast(
            ctx,
            REQUEST,
            Intent(ctx, AlarmReceiver::class.java).setAction(ACTION_RING).putExtra(EXTRA_LABEL, label),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

    fun openAppIntent(ctx: Context): PendingIntent =
        PendingIntent.getActivity(ctx, REQUEST, Intent(ctx, MainActivity::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    /** Schedules (or replaces) the one alarm. Returns false when the time is already past. */
    fun schedule(ctx: Context, atMillis: Long, label: String): Boolean {
        if (atMillis <= System.currentTimeMillis()) return false
        val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        // setAlarmClock is exempt from the exact-alarm permission and is shown as the next alarm in the status bar.
        am.setAlarmClock(AlarmManager.AlarmClockInfo(atMillis, openAppIntent(ctx)), ringIntent(ctx, label))
        Prefs.setPendingAlarm(ctx, atMillis, label)
        return true
    }

    fun cancel(ctx: Context) {
        val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        am.cancel(ringIntent(ctx, ""))
        Prefs.setPendingAlarm(ctx, null)
    }

    /** Clock-app mode. Must run while the app is in front (Android blocks activity launches from the background). */
    fun requestInClockApp(ctx: Context, atMillis: Long, label: String): Boolean {
        if (atMillis <= System.currentTimeMillis()) return false
        val local = java.time.Instant.ofEpochMilli(atMillis).atZone(java.time.ZoneId.systemDefault())
        val intent = Intent(AlarmClock.ACTION_SET_ALARM)
            .putExtra(AlarmClock.EXTRA_HOUR, local.hour)
            .putExtra(AlarmClock.EXTRA_MINUTES, local.minute)
            .putExtra(AlarmClock.EXTRA_MESSAGE, label)
            .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return try {
            ctx.startActivity(intent)
            true
        } catch (e: Exception) {
            false
        }
    }
}

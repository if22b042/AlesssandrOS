package app.alessandros.phone

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import androidx.core.app.NotificationCompat

/** Rings the morning alarm: a high-priority alarm notification with the alarm sound, repeating until it is dismissed. */
class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != AlarmScheduler.ACTION_RING) return
        val label = intent.getStringExtra(AlarmScheduler.EXTRA_LABEL).orEmpty()
        Prefs.setPendingAlarm(context, null)
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
        val channel = NotificationChannel(CHANNEL, "Morning alarm", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Wakes you before your first block"
            setSound(sound, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
            enableVibration(true)
        }
        nm.createNotificationChannel(channel)
        val open = AlarmScheduler.openAppIntent(context)
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("Good morning")
            .setContentText(if (label.isEmpty()) "Time to get up" else "First up: $label")
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setContentIntent(open)
            .setFullScreenIntent(open, true)
            .setAutoCancel(true)
            .setTimeoutAfter(5 * 60_000L)
            .build()
        notification.flags = notification.flags or Notification.FLAG_INSISTENT
        nm.notify(NOTIFICATION_ID, notification)
    }

    companion object {
        const val CHANNEL = "aos_morning_alarm"
        const val NOTIFICATION_ID = 4711
    }
}

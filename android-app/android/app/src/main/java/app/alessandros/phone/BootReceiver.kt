package app.alessandros.phone

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** AlarmManager forgets its alarms at reboot; put the pending morning alarm back if it is still ahead. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        val (at, label) = Prefs.pendingAlarm(context) ?: return
        if (!AlarmScheduler.schedule(context, at, label)) Prefs.setPendingAlarm(context, null)
    }
}

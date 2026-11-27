package app.alessandros.phone

import android.Manifest
import android.os.Build
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.getcapacitor.PermissionState

/**
 * `AosAlarm`: sets the next morning alarm. The app calls it only after the user enabled "Set my alarm from the plan"
 * (FR-AND-01); the plugin itself never decides to set an alarm.
 */
@CapacitorPlugin(
    name = "AosAlarm",
    permissions = [Permission(alias = "notifications", strings = [Manifest.permission.POST_NOTIFICATIONS])],
)
class AosAlarmPlugin : Plugin() {
    @PluginMethod
    fun set(call: PluginCall) {
        val time = call.getString("time")
        if (time == null) {
            call.reject("time is required")
            return
        }
        val needsNotificationPermission = call.getString("mode") != "clock-app" &&
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            getPermissionState("notifications") != PermissionState.GRANTED
        if (needsNotificationPermission) {
            // Without it the ring notification cannot show; ask once, then continue in afterPermission.
            requestPermissionForAlias("notifications", call, "afterPermission")
            return
        }
        apply(call)
    }

    @PermissionCallback
    private fun afterPermission(call: PluginCall) {
        if (getPermissionState("notifications") == PermissionState.GRANTED) apply(call)
        else call.reject("Notifications are off, so the alarm could not ring. Allow them in Android settings.")
    }

    private fun apply(call: PluginCall) {
        val at = try {
            AlarmScheduler.parseMillis(call.getString("time") ?: "")
        } catch (e: Exception) {
            call.reject("time is not a valid date-time")
            return
        }
        val label = (call.getString("label") ?: "").take(80)
        val ok = if (call.getString("mode") == "clock-app") AlarmScheduler.requestInClockApp(activity, at, label) else AlarmScheduler.schedule(context, at, label)
        call.resolve(JSObject().put("set", ok))
    }

    @PluginMethod
    fun cancel(call: PluginCall) {
        AlarmScheduler.cancel(context)
        call.resolve()
    }
}

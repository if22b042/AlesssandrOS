package app.alessandros.phone

import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.net.URL

/**
 * `AosSync`: hands the pairing and the switches to the background worker and schedules it (every 30 minutes on Wi-Fi).
 * Called by the app after pairing and after every settings change; with no base URL or token it switches the worker off.
 */
@CapacitorPlugin(name = "AosSync")
class AosSyncPlugin : Plugin() {
    @PluginMethod
    fun configure(call: PluginCall) {
        val url = call.getString("baseUrl")
        val token = call.getString("token")
        if (url == null || token == null) {
            Prefs.save(context, null)
            SyncWorker.schedule(context, false)
            call.resolve()
            return
        }
        val host = try {
            URL(url).host
        } catch (e: Exception) {
            ""
        }
        if (!isPrivateHost(host)) {
            call.reject("Not a private address")
            return
        }
        Prefs.save(
            context,
            SyncConfig(
                baseUrl = url,
                token = token,
                deviceName = (call.getString("deviceName") ?: "My phone").take(60),
                alarmFromPlan = call.getBoolean("alarmFromPlan", false) == true,
                alarmMode = if (call.getString("alarmMode") == "clock-app") "clock-app" else "manager",
                usageUpload = call.getBoolean("usageUpload", false) == true,
            ),
        )
        SyncWorker.schedule(context, true)
        call.resolve()
    }
}

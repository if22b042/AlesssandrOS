package app.alessandros.phone

import android.content.Intent
import android.provider.Settings
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.time.LocalDate

/** `AosUsage`: daily per-app minutes (FR-AND-03, FR-TIT-12). The user grants Usage access in system settings. */
@CapacitorPlugin(name = "AosUsage")
class AosUsagePlugin : Plugin() {
    @PluginMethod
    fun hasAccess(call: PluginCall) {
        call.resolve(JSObject().put("granted", UsageReader.hasAccess(context)))
    }

    @PluginMethod
    fun openSettings(call: PluginCall) {
        activity.startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        call.resolve()
    }

    @PluginMethod
    fun daily(call: PluginCall) {
        val date = try {
            LocalDate.parse(call.getString("date") ?: "")
        } catch (e: Exception) {
            call.reject("date must be YYYY-MM-DD")
            return
        }
        val list = JSArray()
        for (e in UsageReader.daily(context, date)) {
            val o = JSObject().put("package", e.packageName).put("minutes", e.minutes)
            e.label?.let { o.put("label", it) }
            list.put(o)
        }
        call.resolve(JSObject().put("entries", list))
    }
}

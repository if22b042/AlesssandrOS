package app.alessandros.phone

import android.content.Context
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.util.concurrent.TimeUnit

/**
 * FR-AND-04. Every 30 minutes while on an unmetered network (Wi-Fi): fetch the plan, update the morning alarm when the
 * user enabled it, upload phone screen time when enabled and permitted. Captures typed offline wait in the app's own
 * queue and are sent when the app opens.
 */
class SyncWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result {
        val cfg = Prefs.load(applicationContext) ?: return Result.success()
        return try {
            val api = PcApi(cfg.baseUrl, cfg.token)
            val today = api.get("/v1/today")
            val alarm = today.optJSONObject("alarm")
            // Clock-app mode needs the app in front, so the worker only handles the manager mode.
            if (cfg.alarmFromPlan && cfg.alarmMode == "manager" && alarm != null) {
                AlarmScheduler.schedule(applicationContext, AlarmScheduler.parseMillis(alarm.getString("time")), alarm.optString("firstBlockTitle"))
            }
            if (cfg.usageUpload && UsageReader.hasAccess(applicationContext)) uploadUsage(api, cfg)
            Prefs.setLastWorker(applicationContext, "ok")
            Result.success()
        } catch (e: PcOffline) {
            Prefs.setLastWorker(applicationContext, "offline")
            Result.success() // the next period tries again; no need to hammer a PC that is off
        } catch (e: PcRejected) {
            Prefs.setLastWorker(applicationContext, if (e.code == 401) "unauthorized" else "rejected")
            Result.success()
        } catch (e: java.io.IOException) {
            Prefs.setLastWorker(applicationContext, "offline")
            Result.success()
        } catch (e: IllegalArgumentException) {
            Prefs.setLastWorker(applicationContext, "bad-address")
            Result.failure()
        }
    }

    private fun uploadUsage(api: PcApi, cfg: SyncConfig) {
        val today = LocalDate.now()
        val yesterday = today.minusDays(1)
        val days = if (Prefs.usageFinalDay(applicationContext) == yesterday.toString()) listOf(today) else listOf(yesterday, today)
        for (day in days) {
            val entries = UsageReader.daily(applicationContext, day)
            if (entries.isEmpty()) continue
            val list = JSONArray()
            for (e in entries) {
                list.put(JSONObject().put("package", e.packageName).put("minutes", e.minutes).also { o -> e.label?.let { o.put("label", it) } })
            }
            api.post("/v1/usage", JSONObject().put("date", day.toString()).put("device", cfg.deviceName).put("entries", list))
        }
        Prefs.setUsageFinalDay(applicationContext, yesterday.toString())
    }

    companion object {
        private const val NAME = "aos-sync"

        /** Schedules the 30-minute Wi-Fi sync, or removes it when the phone is not paired. */
        fun schedule(ctx: Context, enabled: Boolean) {
            val wm = WorkManager.getInstance(ctx)
            if (!enabled) {
                wm.cancelUniqueWork(NAME)
                return
            }
            val request = PeriodicWorkRequestBuilder<SyncWorker>(30, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.UNMETERED).build())
                .build()
            wm.enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.UPDATE, request)
        }
    }
}

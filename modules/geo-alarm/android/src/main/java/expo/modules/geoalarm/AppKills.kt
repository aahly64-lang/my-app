package expo.modules.geoalarm

import android.app.ActivityManager
import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * 1.54.0: did the phone force-stop the app? A force stop (HONOR's launch management, "clean" in recents,
 * or Settings → force stop) deletes every alarm the app registered. Android 11+ keeps the reasons the app's
 * process ended; new force stops are kept here until the user sees the warning in the alarms tab.
 */
object AppKills {
  private const val PREFS = "geo_alarm_kills_v1"

  private fun isForceStop(reason: Int, desc: String?): Boolean {
    // REASON_USER_REQUESTED = 10, REASON_USER_STOPPED = 11 (Android 15)
    if (reason == 10 || reason == 11) return true
    val d = (desc ?: "").lowercase()
    return d.contains("force") || d.contains("stop package")
  }

  /** New force stops since the last look, as [{at, why}] (also written to the ring log). */
  fun pending(ctx: Context): JSONArray {
    val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val list = try { JSONArray(prefs.getString("pending", "[]")) } catch (e: Exception) { JSONArray() }
    if (android.os.Build.VERSION.SDK_INT < 30) return list
    try {
      val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
      val exits = am.getHistoricalProcessExitReasons(ctx.packageName, 0, 20)
      val seen = prefs.getLong("seen", 0L)
      var newest = seen
      for (e in exits) {
        if (e.timestamp > newest) newest = e.timestamp
        if (seen == 0L || e.timestamp <= seen) continue // first look: history from before this version is skipped
        if (!isForceStop(e.reason, e.description)) continue
        list.put(JSONObject().put("at", e.timestamp).put("why", e.description ?: ""))
        RingScheduler.log(ctx, "📵 הטלפון עצר את האפליקציה בכוח (" + RingScheduler.timeText(e.timestamp) + ") – השעונים נרשמו מחדש בפתיחה")
      }
      prefs.edit().putLong("seen", if (newest > 0L) newest else System.currentTimeMillis()).putString("pending", list.toString()).apply()
    } catch (e: Exception) {
    }
    return list
  }

  /**
   * 🩺 1.62.0 (reliability wizard): every way the app's process ended after [since] – a force stop deletes the
   * alarms, an ordinary close doesn't. [{at, force, why}]
   */
  fun exitsSince(ctx: Context, since: Long): JSONArray {
    val out = JSONArray()
    if (android.os.Build.VERSION.SDK_INT < 30) return out
    try {
      val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
      for (e in am.getHistoricalProcessExitReasons(ctx.packageName, 0, 20)) {
        if (e.timestamp <= since) continue
        out.put(JSONObject().put("at", e.timestamp).put("force", isForceStop(e.reason, e.description)).put("why", e.description ?: ""))
      }
    } catch (e: Exception) {
    }
    return out
  }

  fun ack(ctx: Context) {
    ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("pending", "[]").apply()
  }
}

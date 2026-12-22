package expo.modules.geoalarm

import android.app.ActivityManager
import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * 1.54.0: did the phone delete the alarms? A real force stop deletes every alarm the app registered.
 * 1.66.0: the reason Android gives is not enough – HONOR closes the app at night with the reason of a force stop
 * and leaves the alarms in place, which gave a false red warning. So a warning is kept only when, at the first
 * thing the app does after its process started, a stored ring is really not registered with Android – and not
 * because of a restart of the phone or an app update, which clear alarms in the ordinary way.
 * Every such close is written to the ring log with the details Android gives and with what woke the app.
 */
object AppKills {
  private const val PREFS = "geo_alarm_kills_v1"
  private const val LOST = "geo_alarm_lost_v1"
  @Volatile private var started = false

  private fun isForceStop(reason: Int, desc: String?): Boolean {
    // REASON_USER_REQUESTED = 10, REASON_USER_STOPPED = 11 (Android 15)
    if (reason == 10 || reason == 11) return true
    val d = (desc ?: "").lowercase()
    return d.contains("force") || d.contains("stop package")
  }

  private fun lost(ctx: Context) = RingScheduler.storage(ctx).getSharedPreferences(LOST, Context.MODE_PRIVATE)

  private fun list(ctx: Context): JSONArray =
    try { JSONArray(lost(ctx).getString("pending", "[]")) } catch (e: Exception) { JSONArray() }

  /**
   * Before anything registers a ring again. A stopped process can't lose alarms twice, so once in each
   * process is enough; [again] is for the background checks, which look every time.
   */
  fun check(ctx: Context, source: String, again: Boolean = false) {
    if (started && !again) return
    val first = !started
    started = true
    try {
      val prefs = lost(ctx)
      val now = System.currentTimeMillis()
      val before = prefs.getLong("checked", 0L)
      val gone = RingScheduler.unregistered(ctx)
      var real = false
      if (gone > 0 && before > 0L) {
        val boot = now - android.os.SystemClock.elapsedRealtime()
        val update = try { ctx.packageManager.getPackageInfo(ctx.packageName, 0).lastUpdateTime } catch (e: Exception) { 0L }
        real = before > boot + 60_000L && before > update
      }
      val edit = prefs.edit().putLong("checked", now)
      if (real) {
        val arr = list(ctx)
        arr.put(JSONObject().put("at", now).put("why", RingScheduler.sourceText(source)).put("count", gone))
        edit.putString("pending", arr.toString()).putLong("last", now)
        RingScheduler.log(ctx, "📵 " + gone + " צלצולים נמחקו מהטלפון – נרשמים מחדש (" + RingScheduler.sourceText(source) + ")")
      }
      edit.commit()
      if (first) logExits(ctx, source, real)
    } catch (e: Exception) {
    }
  }

  /** Closes that Android calls a force stop, with everything it tells about them. */
  private fun logExits(ctx: Context, source: String, real: Boolean) {
    if (android.os.Build.VERSION.SDK_INT < 30) return
    try {
      val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE) // not readable before the first unlock
      val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
      val seen = prefs.getLong("seen", 0L)
      var newest = seen
      for (e in am.getHistoricalProcessExitReasons(ctx.packageName, 0, 20)) {
        if (e.timestamp > newest) newest = e.timestamp
        if (seen == 0L || e.timestamp <= seen) continue // first look: history from before is skipped
        if (!isForceStop(e.reason, e.description)) continue
        val sub = Regex("subreason=(\\S+(?: \\([^)]*\\))?)").find(e.toString())?.groupValues?.get(1) ?: "?"
        RingScheduler.log(
          ctx,
          (if (real) "📵 הטלפון עצר את האפליקציה והשעונים נמחקו" else "💤 הטלפון סגר את האפליקציה ברקע, השעונים נשארו רשומים") +
            " (" + RingScheduler.timeText(e.timestamp) + ") · התעוררה: " + RingScheduler.sourceText(source) +
            " · reason " + e.reason + " · sub " + sub + " · " + (e.description ?: "-")
        )
      }
      prefs.edit().putLong("seen", if (newest > 0L) newest else System.currentTimeMillis()).apply()
    } catch (e: Exception) {
    }
  }

  /** The times rings were really found deleted since the user's last look, as [{at, why, count}]. */
  fun pending(ctx: Context): JSONArray {
    check(ctx, "app")
    return list(ctx)
  }

  /**
   * 🩺 1.62.0 (reliability wizard): every way the app's process ended after [since]; force = the alarms were
   * really deleted. [{at, force, why}]
   */
  fun exitsSince(ctx: Context, since: Long): JSONArray {
    val out = JSONArray()
    check(ctx, "app")
    val last = lost(ctx).getLong("last", 0L)
    if (last > since) out.put(JSONObject().put("at", last).put("force", true).put("why", "rings lost"))
    if (android.os.Build.VERSION.SDK_INT < 30) return out
    try {
      val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
      for (e in am.getHistoricalProcessExitReasons(ctx.packageName, 0, 20)) {
        if (e.timestamp <= since) continue
        out.put(JSONObject().put("at", e.timestamp).put("force", false).put("why", e.description ?: ""))
      }
    } catch (e: Exception) {
    }
    return out
  }

  fun ack(ctx: Context) {
    lost(ctx).edit().putString("pending", "[]").apply()
  }
}

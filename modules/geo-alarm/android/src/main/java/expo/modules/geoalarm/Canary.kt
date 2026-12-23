package expo.modules.geoalarm

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * 🐤 1.67.0: a check 30 minutes before every alarm clock. The phone wakes the app (exact, also in deep
 * sleep), the app makes sure the alarm is still registered with Android and registers it again if not.
 * One line in the ring log either way. A single "canary" is kept – always for the nearest alarm clock.
 */
object Canary {
  const val LEAD_MS = 30 * 60_000L
  private const val PREFS = "geo_alarm_canary_v1"

  private fun pi(ctx: Context): PendingIntent =
    PendingIntent.getBroadcast(
      ctx, 46120, Intent(ctx, CanaryReceiver::class.java),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

  private fun prefs(ctx: Context) = RingScheduler.storage(ctx).getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  /** Sets the check for the nearest alarm clock (or none). Called whenever rings change. */
  fun sync(ctx: Context) {
    try {
      val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
      val now = System.currentTimeMillis()
      val next = RingScheduler.nextAlarmClock(ctx, Long.MAX_VALUE)
      val ringAt = next?.optLong("at", 0L) ?: 0L
      val at = ringAt - LEAD_MS
      if (next == null || at <= now + 60_000L) {
        // no alarm clock, or it is less than half an hour away – nothing to check before it
        if (prefs(ctx).getLong("ring", 0L) != 0L) {
          am.cancel(pi(ctx))
          prefs(ctx).edit().putLong("ring", 0L).putString("id", "").apply()
        }
        return
      }
      try {
        am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi(ctx))
      } catch (e: SecurityException) {
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi(ctx))
      }
      prefs(ctx).edit().putLong("ring", ringAt).putString("id", next.optString("id")).apply()
    } catch (e: Exception) {
    }
  }

  /** The check itself. Returns how many rings had to be registered again (-1 = a missed ring was handled). */
  fun run(ctx: Context, source: String = "canary"): Int {
    var fixed = 0
    try {
      val ringAt = prefs(ctx).getLong("ring", 0L)
      prefs(ctx).edit().putLong("ring", 0L).putString("id", "").apply()
      val missing = RingScheduler.unregistered(ctx)
      fixed = if (missing > 0) RingScheduler.ensureRegistered(ctx, source) else 0
      val next = RingScheduler.nextAlarmClock(ctx, Long.MAX_VALUE)
      val what = if (next != null) RingScheduler.label(next) + " " + RingScheduler.timeText(next.optLong("at")) else RingScheduler.timeText(ringAt)
      if (missing > 0) {
        RingScheduler.log(ctx, "🐤 בדיקה לפני השעון ($what): $missing צלצולים לא היו רשומים – נרשמו מחדש")
      } else {
        RingScheduler.log(ctx, "🐤 בדיקה לפני השעון ($what): רשום ✓")
      }
    } catch (e: Exception) {
    } finally {
      sync(ctx)
    }
    return fixed
  }
}

class CanaryReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    Canary.run(context)
  }
}

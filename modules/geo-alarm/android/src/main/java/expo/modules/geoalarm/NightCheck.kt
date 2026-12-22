package expo.modules.geoalarm

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import java.util.Calendar

/**
 * 🌙 1.62.0: every evening (23:00) – if an alarm clock rings in the next 14 hours, check what could stop it:
 * not registered, exact-alarm permission, notifications, full screen, a recent force stop, power saving,
 * "do not disturb – total silence", a low battery that isn't charging. One notification only when something
 * is wrong; a line in the ring log either way.
 */
object NightCheck {
  private const val PREFS = "geo_alarm_night_v1"
  private const val CHANNEL = "night_check_v1"
  private const val NOTIF_ID = 46090
  private const val HOUR = 23

  private fun pi(ctx: Context): PendingIntent =
    PendingIntent.getBroadcast(
      ctx, 46091, Intent(ctx, NightCheckReceiver::class.java),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

  /** Sets tonight's (or tomorrow night's) check. Called on every app open and after a restart. */
  fun schedule(ctx: Context) {
    try {
      val c = Calendar.getInstance().apply {
        set(Calendar.HOUR_OF_DAY, HOUR)
        set(Calendar.MINUTE, 0)
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
      }
      if (c.timeInMillis <= System.currentTimeMillis()) c.add(Calendar.DAY_OF_YEAR, 1)
      val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
      am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, c.timeInMillis, pi(ctx))
    } catch (e: Exception) {
    }
  }

  /** From the step counter's wake-ups: run tonight's check if the evening alarm was missed. */
  fun maybeRun(ctx: Context) {
    val h = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
    if (h >= HOUR || h < 2) run(ctx, false)
  }

  /** Returns the problems found (empty = all fine / nothing to check). */
  fun run(ctx: Context, force: Boolean): List<String> {
    val out = ArrayList<String>()
    try {
      val now = System.currentTimeMillis()
      // 🛡️ 1.63.0: a holiday / day without ringing tomorrow – ask the phone's clock to skip the backup
      BackupSkip.check(ctx)
      val next = RingScheduler.nextAlarmClock(ctx, now + 14 * 3_600_000L) ?: return out
      val at = next.optLong("at")
      val prefs = RingScheduler.storage(ctx).getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      val key = at.toString()
      if (!force && prefs.getString("done", "") == key) return out
      prefs.edit().putString("done", key).apply()

      if (RingScheduler.ensureRegistered(ctx, "night") > 0) RingScheduler.log(ctx, "🌙 השעון לא היה רשום – תוקן")
      if (!RingScheduler.canExact(ctx)) out.add("אין הרשאה ל\"שעונים ותזכורות\" (שעון מדויק)")
      if (!NotificationManagerCompat.from(ctx).areNotificationsEnabled()) out.add("ההתראות של האפליקציה כבויות – השעון לא יופיע על המסך")
      if (!AlarmNotifier.canUseFullScreenIntent(ctx)) out.add("אין הרשאה להציג את השעון על כל המסך")
      try {
        val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
        if (pm.isPowerSaveMode) out.add("מצב חיסכון בסוללה דלוק")
        if (!pm.isIgnoringBatteryOptimizations(ctx.packageName)) out.add("חיסכון בסוללה מגביל את האפליקציה")
      } catch (e: Exception) {}
      try {
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.currentInterruptionFilter == NotificationManager.INTERRUPTION_FILTER_NONE) {
          out.add("\"נא לא להפריע\" במצב שקט מוחלט – הוא משתיק גם שעונים")
        }
      } catch (e: Exception) {}
      try {
        val b = ctx.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = b?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = b?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
        val plugged = (b?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0) != 0
        val pct = if (level >= 0 && scale > 0) level * 100 / scale else -1
        if (pct in 0..24 && !plugged) out.add("הסוללה $pct% ולא בטעינה – חבר למטען")
      } catch (e: Exception) {}
      try {
        if (AppKills.pending(ctx).length() > 0) out.add("הטלפון מחק לאחרונה שעונים של האפליקציה (רשמתי אותם מחדש, בדוק את \"הפעלת אפליקציות\")")
      } catch (e: Exception) {}

      val time = java.text.SimpleDateFormat("HH:mm", java.util.Locale.US).format(java.util.Date(at))
      if (out.isEmpty()) {
        RingScheduler.log(ctx, "🌙 בדיקת לילה: הכול תקין לשעון $time")
      } else {
        RingScheduler.log(ctx, "🌙 בדיקת לילה – בעיה לשעון $time: " + out.joinToString(" · "))
        notify(ctx, "🌙 השעון של $time בסיכון", out.joinToString("\n• ", "• "))
      }
    } catch (e: Exception) {
    } finally {
      schedule(ctx)
    }
    return out
  }

  private fun notify(ctx: Context, title: String, text: String) {
    if (Build.VERSION.SDK_INT >= 26) {
      val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (nm.getNotificationChannel(CHANNEL) == null) {
        nm.createNotificationChannel(
          NotificationChannel(CHANNEL, "בדיקת לילה לשעון המעורר", NotificationManager.IMPORTANCE_HIGH).apply { setShowBadge(false) }
        )
      }
    }
    val launch = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: Intent()
    val open = PendingIntent.getActivity(ctx, 46092, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val n = NotificationCompat.Builder(ctx, CHANNEL)
      .setSmallIcon(ctx.applicationInfo.icon)
      .setContentTitle(title)
      .setContentText(text)
      .setStyle(NotificationCompat.BigTextStyle().bigText(text + "\n\nלחץ כדי לפתוח את האפליקציה ולתקן."))
      .setContentIntent(open)
      .setAutoCancel(true)
      .build()
    try { NotificationManagerCompat.from(ctx).notify(NOTIF_ID, n) } catch (e: SecurityException) {}
  }
}

class NightCheckReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    NightCheck.run(context, false)
  }
}

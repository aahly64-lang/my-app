package expo.modules.geoalarm

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.AlarmClock
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

/**
 * 🛡️ 1.63.0: days the app's alarm doesn't ring (a holiday, a day marked without ringing, "skip once",
 * the off week of "every other week") – but its backup in the phone's clock would, since that clock
 * knows nothing about them. In the evening check (23:00) the app asks the phone's clock to skip the
 * backup; if that doesn't work, one notification says so, with a button to the phone's clock.
 */
object BackupSkip {
  private const val PREFS = "geo_alarm_backup_skip_v1"
  private const val CHANNEL = "backup_skip_v1"
  private const val NOTIF_ID = 46095

  /** Looks at the next 24 hours. Returns how many backups it asked to skip. */
  fun check(ctx: Context): Int {
    var n = 0
    try {
      val now = System.currentTimeMillis()
      val prefs = RingScheduler.storage(ctx).getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      val done = HashSet(prefs.getStringSet("done", emptySet()) ?: emptySet())
      // forget old entries
      done.removeAll { k -> (k.substringAfterLast('@').toLongOrNull() ?: 0L) < now - 3 * 86_400_000L }
      for (id in RingScheduler.ids(ctx)) {
        if (!RingScheduler.isAlarmId(id) || id.contains(":snooze") || id.contains("__test")) continue
        val ring = RingScheduler.get(ctx, id) ?: continue
        val label = ring.optString("backupLabel", "")
        val mask = ring.optInt("daysMask", 0)
        if (label.isEmpty() || mask == 0 || !ring.has("hour")) continue
        val nextAt = ring.optLong("at", 0L)
        for (d in 0..1) {
          val c = Calendar.getInstance().apply {
            timeInMillis = now
            add(Calendar.DAY_OF_YEAR, d)
            set(Calendar.HOUR_OF_DAY, ring.optInt("hour"))
            set(Calendar.MINUTE, ring.optInt("minute"))
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
          }
          val t = c.timeInMillis
          if (t <= now || t > now + 86_400_000L) continue
          if (((mask shr (c.get(Calendar.DAY_OF_WEEK) - 1)) and 1) == 0) continue // the phone's clock doesn't ring that day either
          if (nextAt in (t - 30_000L)..(t + 30_000L)) continue // the app's alarm rings – the backup is wanted
          if (nextAt == 0L || nextAt < t) continue // not sure what the app's alarm does – leave the backup
          val backupAt = t + PhoneClock.AFTER_MIN * 60_000L
          val key = "$id@$backupAt"
          if (done.contains(key)) continue
          done.add(key)
          val holiday = Holidays.nameAt(t)
          val dayText = if (holiday.isNotEmpty()) holiday else "יום בלי צלצול"
          RingScheduler.log(ctx, "🛡️ " + dayText + ": השעון לא יצלצל ב-" + hm(t) + " – מבקש לבטל את הגיבוי של " + hm(backupAt))
          // helper screens a little apart, one per backup
          PhoneClock.scheduleHelper(ctx, now + 2_000L + n * 15_000L, label, backupAt, BackupDismissActivity.WHY_HOLIDAY, dayText)
          n++
        }
      }
      prefs.edit().putStringSet("done", done).apply()
    } catch (e: Exception) {
    }
    return n
  }

  private fun hm(at: Long) = SimpleDateFormat("HH:mm", Locale.US).format(Date(at))

  /** The phone's clock didn't (or may not have) skipped the backup – tell the user, with a button to it. */
  fun notifyHoliday(ctx: Context, label: String, backupAt: Long, dayText: String, sure: Boolean) {
    if (Build.VERSION.SDK_INT >= 26) {
      val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (nm.getNotificationChannel(CHANNEL) == null) {
        nm.createNotificationChannel(
          NotificationChannel(CHANNEL, "גיבוי השעון בימים בלי צלצול", NotificationManager.IMPORTANCE_DEFAULT).apply { setShowBadge(false) }
        )
      }
    }
    val day = if (dayText.isNotEmpty()) dayText else "יום בלי צלצול"
    val title = "🛡️ $day – הגיבוי " + (if (sure) "יצלצל" else "אולי יצלצל") + " ב-" + hm(backupAt)
    val text = "השעון של האפליקציה לא יצלצל, אבל הגיבוי בשעון של הטלפון לא יודע על זה. " +
      "אם אתה לא רוצה להתעורר – פתח את השעון של הטלפון ובטל את הצלצול הקרוב של:\n\"" + label + "\"\n" +
      "(אם כיבית אותו לגמרי – זכור להדליק אותו שוב אחר כך.)"
    val show = Intent(AlarmClock.ACTION_SHOW_ALARMS).apply {
      val pkg = PhoneClock.clockName(ctx)
      if (pkg.isNotEmpty()) setPackage(pkg)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    val open = PendingIntent.getActivity(ctx, 46096, show, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val n = NotificationCompat.Builder(ctx, CHANNEL)
      .setSmallIcon(ctx.applicationInfo.icon)
      .setContentTitle(title)
      .setContentText("לחץ כדי לפתוח את השעון של הטלפון")
      .setStyle(NotificationCompat.BigTextStyle().bigText(text))
      .setContentIntent(open)
      .addAction(0, "⏰ פתח את השעון של הטלפון", open)
      .setAutoCancel(true)
      .build()
    try { NotificationManagerCompat.from(ctx).notify(NOTIF_ID, n) } catch (e: SecurityException) {}
  }
}

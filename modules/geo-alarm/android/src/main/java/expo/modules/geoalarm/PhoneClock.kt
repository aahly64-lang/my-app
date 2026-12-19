package expo.modules.geoalarm

import android.app.Activity
import android.app.ActivityOptions
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.os.Build
import android.provider.AlarmClock
import org.json.JSONObject
import java.util.Calendar

/**
 * 🛡️ 1.62.0: a backup of an important alarm in the phone's own clock app (HONOR's Clock). HONOR's support
 * pages say alarms of other apps may not ring when the app was cleared or the phone restarted, and point to
 * the built-in Clock – which the phone never stops. Android lets an app add an alarm there (SET_ALARM),
 * but not delete one; "dismiss" is a request the clock may or may not honour.
 */
object PhoneClock {
  /** The phone's own clock app: a system app that handles SET_ALARM (not Google's if HONOR's is there). */
  private fun clockPackage(ctx: Context, action: String): String? {
    return try {
      val pm = ctx.packageManager
      val list = pm.queryIntentActivities(Intent(action), PackageManager.MATCH_DEFAULT_ONLY)
      val sys = list.filter { (it.activityInfo.applicationInfo.flags and ApplicationInfo.FLAG_SYSTEM) != 0 }
      val pick = sys.firstOrNull { !it.activityInfo.packageName.startsWith("com.google") } ?: sys.firstOrNull() ?: list.firstOrNull()
      pick?.activityInfo?.packageName
    } catch (e: Exception) {
      null
    }
  }

  fun clockName(ctx: Context): String = clockPackage(ctx, AlarmClock.ACTION_SET_ALARM) ?: ""

  /**
   * Adds an alarm in the phone's clock. json: hour, minute, days (0 = Sunday..6), label.
   * Returns "" when sent, otherwise why not.
   */
  fun setBackup(ctx: Context, activity: Activity?, json: String): String {
    val o = JSONObject(json)
    val pkg = clockPackage(ctx, AlarmClock.ACTION_SET_ALARM) ?: return "no-clock"
    val days = ArrayList<Int>()
    val arr = o.optJSONArray("days")
    if (arr != null) for (i in 0 until arr.length()) days.add(arr.optInt(i) + 1) // Calendar.SUNDAY = 1
    val i = Intent(AlarmClock.ACTION_SET_ALARM).apply {
      setPackage(pkg)
      putExtra(AlarmClock.EXTRA_HOUR, o.optInt("hour"))
      putExtra(AlarmClock.EXTRA_MINUTES, o.optInt("minute"))
      putExtra(AlarmClock.EXTRA_MESSAGE, o.optString("label"))
      if (days.isNotEmpty()) putIntegerArrayListExtra(AlarmClock.EXTRA_DAYS, days)
      putExtra(AlarmClock.EXTRA_VIBRATE, true)
      putExtra(AlarmClock.EXTRA_SKIP_UI, true)
      if (activity == null) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    return try {
      (activity ?: ctx).startActivity(i)
      RingScheduler.log(ctx, "🛡️ גיבוי נקבע בשעון של הטלפון: " + o.optString("label"))
      ""
    } catch (e: Exception) {
      RingScheduler.log(ctx, "⚠️ הגיבוי בשעון של הטלפון נכשל (" + e.javaClass.simpleName + ")")
      e.javaClass.simpleName
    }
  }

  /** Minutes between the app's alarm and its backup (BACKUP_AFTER_MIN in src/alarmBackup.ts). */
  const val AFTER_MIN = 3

  /** The label without the leading 🛡️ (a clock may keep labels without emoji). */
  fun plainLabel(label: String): String = label.replace("🛡️", "").replace("🛡", "").trim()

  /**
   * 1.63.0: the phone's next alarm (any app's setAlarmClock – the phone's clock included) and who set it.
   * Used to check whether the backup is still waiting after a dismiss request.
   */
  private fun nextSystemAlarm(ctx: Context): Pair<Long, String>? {
    return try {
      val info = (ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager).nextAlarmClock ?: return null
      val creator = try { info.showIntent?.creatorPackage ?: "" } catch (e: Exception) { "" }
      Pair(info.triggerTime, creator)
    } catch (e: Exception) {
      null
    }
  }

  /** true = the phone's clock still has an alarm at [at] (±1 min); null = can't tell from here. */
  fun backupWaiting(ctx: Context, at: Long): Boolean? {
    val pkg = clockName(ctx)
    val next = nextSystemAlarm(ctx) ?: return null
    if (Math.abs(next.first - at) <= 60_000L && (next.second.isEmpty() || next.second == pkg)) return true
    return null
  }

  /** false once the alarm at [at] is no longer the phone's next one (it was there before). */
  fun backupGone(ctx: Context, at: Long): Boolean {
    val next = nextSystemAlarm(ctx) ?: return true
    return Math.abs(next.first - at) > 60_000L
  }

  /**
   * Sends one dismiss request to the phone's clock. mode: "label", "plain" (label without 🛡️), "time".
   * Returns false when the clock couldn't be reached.
   */
  fun sendDismiss(ctx: Context, activity: Activity?, mode: String, label: String, at: Long): Boolean {
    val pkg = clockPackage(ctx, AlarmClock.ACTION_DISMISS_ALARM) ?: return false
    val c = Calendar.getInstance().apply { timeInMillis = at }
    val i = Intent(AlarmClock.ACTION_DISMISS_ALARM).apply {
      setPackage(pkg)
      when (mode) {
        "time" -> {
          putExtra(AlarmClock.EXTRA_ALARM_SEARCH_MODE, AlarmClock.ALARM_SEARCH_MODE_TIME)
          putExtra(AlarmClock.EXTRA_HOUR, c.get(Calendar.HOUR_OF_DAY))
          putExtra(AlarmClock.EXTRA_MINUTES, c.get(Calendar.MINUTE))
        }
        else -> {
          putExtra(AlarmClock.EXTRA_ALARM_SEARCH_MODE, AlarmClock.ALARM_SEARCH_MODE_LABEL)
          putExtra(AlarmClock.EXTRA_MESSAGE, if (mode == "plain") plainLabel(label) else label)
        }
      }
      putExtra(AlarmClock.EXTRA_SKIP_UI, true)
      if (activity == null) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    return try {
      (activity ?: ctx).startActivity(i)
      true
    } catch (e: Exception) {
      RingScheduler.log(ctx, "⚠️ ביטול הגיבוי (" + modeText(mode) + ") נכשל: " + e.javaClass.simpleName)
      false
    }
  }

  fun modeText(mode: String): String = when (mode) {
    "time" -> "לפי שעה"
    "plain" -> "לפי שם בלי 🛡️"
    else -> "לפי שם"
  }

  /**
   * The backup belonging to the ring that was just stopped: the latest occurrence of the alarm's own time
   * (today, or yesterday for a ring past midnight) plus 3 minutes. 0 = not an alarm with a backup.
   */
  fun backupAtForStop(ring: JSONObject, now: Long): Long {
    if (ring.optString("backupLabel", "").isEmpty() || !ring.has("hour")) return 0L
    val c = Calendar.getInstance().apply {
      timeInMillis = now
      set(Calendar.HOUR_OF_DAY, ring.optInt("hour"))
      set(Calendar.MINUTE, ring.optInt("minute"))
      set(Calendar.SECOND, 0)
      set(Calendar.MILLISECOND, 0)
    }
    if (c.timeInMillis > now + 60_000L) c.add(Calendar.DAY_OF_YEAR, -1)
    return c.timeInMillis + AFTER_MIN * 60_000L
  }

  /**
   * 1.63.0: the alarm was stopped – skip today's backup. From the alarm screen the helper screen opens at
   * once; from a notification / the background it is started through the phone's alarm (allowed to open
   * a screen), a second later.
   */
  fun dismissAfterStop(ctx: Context, activity: Activity?, ring: JSONObject) {
    val now = System.currentTimeMillis()
    val at = backupAtForStop(ring, now)
    if (at == 0L) return
    if (at < now - 10 * 60_000L) return // the backup rang long ago
    val label = ring.optString("backupLabel", "")
    val reason = if (at <= now + 5_000L) BackupDismissActivity.WHY_RINGING else BackupDismissActivity.WHY_STOP
    if (activity != null) {
      try {
        activity.startActivity(BackupDismissActivity.intent(ctx, label, at, reason))
        return
      } catch (e: Exception) {}
    }
    scheduleHelper(ctx, now + 1_500L, label, at, reason)
  }

  /** Opens the (invisible) helper screen at [whenAt] through setAlarmClock, which may open a screen. */
  fun scheduleHelper(ctx: Context, whenAt: Long, label: String, backupAt: Long, reason: String, dayText: String = "") {
    try {
      val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
      val i = BackupDismissActivity.intent(ctx, label, backupAt, reason, dayText).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        data = android.net.Uri.parse("geoalarm://backup/" + reason + "/" + backupAt)
      }
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      val code = (46100 + (backupAt / 60_000L % 10_000L)).toInt() + (if (reason == BackupDismissActivity.WHY_RINGING) 20_000 else if (reason == BackupDismissActivity.WHY_HOLIDAY) 40_000 else 0)
      val pi = if (Build.VERSION.SDK_INT >= 34) {
        val opts = ActivityOptions.makeBasic()
          .setPendingIntentCreatorBackgroundActivityStartMode(ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED)
        PendingIntent.getActivity(ctx, code, i, flags, opts.toBundle())
      } else {
        PendingIntent.getActivity(ctx, code, i, flags)
      }
      val launch = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: Intent()
      val show = PendingIntent.getActivity(ctx, 7, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      try {
        am.setAlarmClock(AlarmManager.AlarmClockInfo(whenAt, show), pi)
      } catch (e: SecurityException) {
        am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, whenAt, pi)
      }
    } catch (e: Exception) {
      RingScheduler.log(ctx, "⚠️ לא הצלחתי לתזמן ביטול גיבוי (" + e.javaClass.simpleName + ")")
    }
  }

  /** Opens the phone's clock on its alarms list (to delete an old backup by hand). */
  fun showAlarms(ctx: Context, activity: Activity?): Boolean {
    val pkg = clockPackage(ctx, AlarmClock.ACTION_SHOW_ALARMS)
    val i = Intent(AlarmClock.ACTION_SHOW_ALARMS).apply {
      if (pkg != null) setPackage(pkg)
      if (activity == null) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    return try {
      (activity ?: ctx).startActivity(i)
      true
    } catch (e: Exception) {
      false
    }
  }
}

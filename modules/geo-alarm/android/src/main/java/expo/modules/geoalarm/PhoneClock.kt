package expo.modules.geoalarm

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.provider.AlarmClock
import org.json.JSONObject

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

  /** Asks the phone's clock to dismiss the backup's next ring (after the app's own alarm was stopped). */
  fun dismissBackup(ctx: Context, activity: Activity?, label: String) {
    if (label.isEmpty()) return
    val pkg = clockPackage(ctx, AlarmClock.ACTION_DISMISS_ALARM) ?: return
    val i = Intent(AlarmClock.ACTION_DISMISS_ALARM).apply {
      setPackage(pkg)
      putExtra(AlarmClock.EXTRA_ALARM_SEARCH_MODE, AlarmClock.ALARM_SEARCH_MODE_LABEL)
      putExtra(AlarmClock.EXTRA_MESSAGE, label)
      putExtra(AlarmClock.EXTRA_SKIP_UI, true)
      if (activity == null) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    try {
      (activity ?: ctx).startActivity(i)
      RingScheduler.log(ctx, "🛡️ ביקשתי מהשעון של הטלפון לבטל את הגיבוי להיום")
    } catch (e: Exception) {
      RingScheduler.log(ctx, "⚠️ לא הצלחתי לבטל את הגיבוי (" + e.javaClass.simpleName + ")")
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

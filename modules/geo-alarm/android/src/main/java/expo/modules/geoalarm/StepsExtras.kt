package expo.modules.geoalarm

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.os.Build
import android.widget.RemoteViews
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.Locale

/**
 * Step-counter extras (1.41.0), all on the native side so they work while the app is closed:
 *  - settings the app passes down (today's goal, correction factor, opt-in notifications, colors)
 *  - 🎉 "goal reached" notification (opt-in, once a day)
 *  - 🚶 "time to move" reminder after a long still time (opt-in, within set hours)
 *  - the home-screen widget (ring + today's steps), refreshed on every reading
 *
 * Config JSON (prefs geo_alarm_steps_v1, key "cfg"):
 *  goal, factor (0.7–1.3, 1 = none), goalNotify, moveOn, moveMin, moveFrom, moveTo, accent ("#rrggbb")
 */
object StepsExtras {
  private const val PREFS = "geo_alarm_steps_v1"
  private const val CH_GOAL = "steps_goal_v1"
  private const val CH_MOVE = "steps_move_v1"
  private const val CH_EVENING = "steps_evening_v1"
  private const val ID_EVENING = 47322
  private const val ID_GOAL = 47320
  private const val ID_MOVE = 47321

  private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun cfg(ctx: Context): JSONObject =
    try {
      JSONObject(prefs(ctx).getString("cfg", "{}") ?: "{}")
    } catch (_: Exception) {
      JSONObject()
    }

  fun setCfg(ctx: Context, json: String) {
    val o = try {
      JSONObject(json)
    } catch (_: Exception) {
      return
    }
    val had = cfg(ctx)
    val ed = prefs(ctx).edit().putString("cfg", o.toString())
    // turning the move reminder on starts the "still since" clock now
    if (o.optBoolean("moveOn") && !had.optBoolean("moveOn")) ed.putLong("activeAt", System.currentTimeMillis())
    ed.apply()
    updateWidgets(ctx)
  }

  fun factor(ctx: Context): Double = cfg(ctx).optDouble("factor", 1.0).let { if (it.isNaN() || it < 0.7 || it > 1.3) 1.0 else it }

  private fun dayKey(c: Calendar): String =
    String.format(Locale.US, "%04d-%02d-%02d", c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH))

  /** Today's steps without those counted during a ride (1.68.0), the same number the app's screen shows. */
  fun todaySteps(ctx: Context): Int {
    val today = dayKey(Calendar.getInstance())
    fun hours(name: String) = try {
      JSONObject(prefs(ctx).getString(name, "{}") ?: "{}").optJSONArray(today)
    } catch (_: Exception) {
      null
    }
    val all = hours("days") ?: return 0
    val ride = if (VehicleWatch.isOn(ctx)) hours("unsure") else null
    var n = 0
    for (i in 0 until all.length()) n += maxOf(0, all.optInt(i, 0) - (ride?.optInt(i, 0) ?: 0))
    return n
  }

  /** After each reading of the step chip. delta = new steps in this reading. */
  fun afterRecord(ctx: Context, delta: Int) {
    try {
      val p = prefs(ctx)
      val now = System.currentTimeMillis()
      // ~ a minute of walking counts as "moved"
      if (delta >= 60) p.edit().putLong("activeAt", now).apply()
      val c = cfg(ctx)
      val goal = c.optInt("goal", 8000)
      val total = todaySteps(ctx)
      val today = dayKey(Calendar.getInstance())
      if (c.optBoolean("goalNotify") && goal > 0 && total >= goal && p.getString("goalDay", "") != today) {
        p.edit().putString("goalDay", today).apply()
        notify(ctx, CH_GOAL, "יעד הצעדים", ID_GOAL, "🎉 הגעת ליעד!", "${fmt(total)} צעדים היום (היעד: ${fmt(goal)})")
      }
      updateWidgets(ctx)
    } catch (_: Exception) {}
  }

  /** Every ~15 minutes: a gentle reminder after a long time without walking (opt-in). */
  fun checkMove(ctx: Context) {
    try {
      val c = cfg(ctx)
      if (!c.optBoolean("moveOn")) return
      val p = prefs(ctx)
      val now = System.currentTimeMillis()
      val cal = Calendar.getInstance()
      val h = cal.get(Calendar.HOUR_OF_DAY)
      val from = c.optInt("moveFrom", 9)
      val to = c.optInt("moveTo", 20)
      if (h < from || h >= to) return
      if (WalkService.running || VehicleWatch.current(ctx).isNotEmpty()) return
      if (c.optBoolean("saver", true)) {
        val bm = ctx.getSystemService(Context.BATTERY_SERVICE) as android.os.BatteryManager
        val lvl = bm.getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY)
        if (lvl in 1..15 && !bm.isCharging) return
      }
      val mins = c.optInt("moveMin", 60).coerceIn(30, 240)
      val active = p.getLong("activeAt", now)
      val last = p.getLong("moveAt", 0L)
      if (now - active < mins * 60_000L || now - last < mins * 60_000L) return
      p.edit().putLong("moveAt", now).apply()
      notify(ctx, CH_MOVE, "תזכורת לזוז", ID_MOVE, "🚶 זמן לקום ולזוז", "כבר $mins דקות כמעט בלי צעדים. כמה דקות הליכה?")
    } catch (_: Exception) {}
  }

  /** 1.51.0: one evening nudge when far from the day's goal (opt-in). */
  fun checkEvening(ctx: Context) {
    try {
      val c = cfg(ctx)
      if (!c.optBoolean("eveningOn")) return
      val cal = Calendar.getInstance()
      val at = c.optInt("eveningAt", 19).coerceIn(12, 22)
      val h = cal.get(Calendar.HOUR_OF_DAY)
      if (h < at || h >= 23) return
      val p = prefs(ctx)
      val today = dayKey(cal)
      if (p.getString("eveningDay", "") == today) return
      val goal = c.optInt("goal", 8000)
      val total = todaySteps(ctx)
      if (goal <= 0 || total >= goal * 0.8) return
      p.edit().putString("eveningDay", today).apply()
      val left = goal - total
      notify(ctx, CH_EVENING, "תזכורת ערב לצעדים", ID_EVENING, "👣 חסרים ${fmt(left)} צעדים", "הליכה של כ-${maxOf(5, left / 100)} דקות ואתה ביעד של היום.")
    } catch (_: Exception) {}
  }

  private fun fmt(n: Int) = String.format(Locale.US, "%,d", n)

  private fun notify(ctx: Context, channel: String, channelName: String, id: Int, title: String, text: String) {
    if (Build.VERSION.SDK_INT >= 26) {
      val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (nm.getNotificationChannel(channel) == null) {
        val ch = NotificationChannel(channel, channelName, NotificationManager.IMPORTANCE_DEFAULT)
        ch.setShowBadge(false)
        nm.createNotificationChannel(ch)
      }
    }
    val open = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)?.let {
      PendingIntent.getActivity(ctx, id, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
    val n = NotificationCompat.Builder(ctx, channel)
      .setSmallIcon(ctx.applicationInfo.icon)
      .setContentTitle(title)
      .setContentText(text)
      .setAutoCancel(true)
      .setNumber(0)
      .setBadgeIconType(NotificationCompat.BADGE_ICON_NONE)
      .setContentIntent(open)
      .build()
    try {
      NotificationManagerCompat.from(ctx).notify(id, n)
    } catch (_: SecurityException) {}
  }

  // ---------------------------------------------------------------- widget

  fun updateWidgets(ctx: Context) {
    try {
      val mgr = AppWidgetManager.getInstance(ctx) ?: return
      val ids = mgr.getAppWidgetIds(ComponentName(ctx, StepsWidget::class.java))
      if (ids.isEmpty()) return
      val views = widgetViews(ctx)
      for (id in ids) mgr.updateAppWidget(id, views)
    } catch (_: Exception) {}
  }

  private fun widgetViews(ctx: Context): RemoteViews {
    val c = cfg(ctx)
    val goal = c.optInt("goal", 8000).coerceAtLeast(1)
    val steps = todaySteps(ctx)
    val v = RemoteViews(ctx.packageName, R.layout.steps_widget)
    v.setTextViewText(R.id.steps_widget_count, fmt(steps))
    v.setTextViewText(R.id.steps_widget_goal, if (steps >= goal) "🎉 ${fmt(goal)}" else "/ ${fmt(goal)}")
    v.setProgressBar(R.id.steps_widget_ring, 100, minOf(100, steps * 100 / goal), false)
    if (Build.VERSION.SDK_INT >= 31) {
      try {
        val accent = Color.parseColor(c.optString("accent", "#F2B705"))
        v.setColorStateList(R.id.steps_widget_ring, "setProgressTintList", ColorStateList.valueOf(accent))
      } catch (_: Exception) {}
    }
    ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)?.let {
      v.setOnClickPendingIntent(
        R.id.steps_widget_root,
        PendingIntent.getActivity(ctx, 47322, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      )
    }
    return v
  }
}

/** Home-screen widget: today's steps in a ring. Tap opens the app. */
class StepsWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, mgr: AppWidgetManager, ids: IntArray) {
    val pending = goAsync()
    try {
      // fresh reading first (the widget's own ~30-minute refresh)
      StepCounter.sample(context) {
        StepsExtras.updateWidgets(context)
        pending.finish()
      }
    } catch (_: Exception) {
      StepsExtras.updateWidgets(context)
      pending.finish()
    }
  }
}

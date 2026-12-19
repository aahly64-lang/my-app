package expo.modules.geoalarm

import android.Manifest
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar

/**
 * Step counter (1.39.0).
 *
 * The phone's own step-counter chip (Sensor.TYPE_STEP_COUNTER) keeps counting in hardware while
 * the app is closed and the screen is off, at almost no battery cost. It gives one running total
 * since the phone was last switched on. We read it now and then (when the app shows steps, every
 * ~15 minutes through an inexact alarm, after a reboot) and store the difference per hour.
 *
 * No foreground service and no permanent notification. Limits:
 *  - steps taken between the last reading and a reboot are lost (the chip restarts from 0);
 *  - when readings were far apart (phone asleep for a long time), the steps are spread evenly
 *    over the hours in between – the day total is right, the hour split is an estimate;
 *  - the chip gives a total only, so single false steps cannot be found and removed here.
 *
 * Prefs (JSON): days {"YYYY-MM-DD": [24 ints]}, lastVal (float, -1 = none), lastAt (epoch ms),
 * bootAt (epoch ms of the last boot when lastVal was read).
 */
object StepCounter {
  private const val PREFS = "geo_alarm_steps_v1"
  private const val KEEP_DAYS = 800
  private const val MAX_JUMP = 60000f // a single reading can't be more than this – sensor glitch
  private const val ALARM_RC = 47301

  private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun hasSensor(ctx: Context): Boolean = sensorManager(ctx)?.getDefaultSensor(Sensor.TYPE_STEP_COUNTER) != null

  fun hasPermission(ctx: Context): Boolean =
    Build.VERSION.SDK_INT < 29 ||
      ctx.checkSelfPermission(Manifest.permission.ACTIVITY_RECOGNITION) == PackageManager.PERMISSION_GRANTED

  private fun sensorManager(ctx: Context) = ctx.getSystemService(Context.SENSOR_SERVICE) as? SensorManager

  private fun bootTime(): Long = System.currentTimeMillis() - SystemClock.elapsedRealtime()

  /** Counts reboots (Android 7+); -1 when unknown. More reliable than the boot time (the clock can be changed). */
  private fun bootCount(ctx: Context): Int =
    try {
      android.provider.Settings.Global.getInt(ctx.contentResolver, android.provider.Settings.Global.BOOT_COUNT, -1)
    } catch (_: Exception) {
      -1
    }

  /** Reads the chip once (asynchronously) and records the new steps. done(true) when a value came. */
  fun sample(ctx: Context, done: (Boolean) -> Unit) {
    val app = ctx.applicationContext
    val sm = sensorManager(app)
    val sensor = sm?.getDefaultSensor(Sensor.TYPE_STEP_COUNTER)
    if (sm == null || sensor == null || !hasPermission(app)) {
      done(false)
      return
    }
    val handler = Handler(Looper.getMainLooper())
    var finished = false
    lateinit var listener: SensorEventListener
    val finish = { ok: Boolean ->
      if (!finished) {
        finished = true
        try {
          sm.unregisterListener(listener)
        } catch (_: Exception) {}
        done(ok)
      }
    }
    listener = object : SensorEventListener {
      override fun onSensorChanged(event: SensorEvent) {
        if (finished) return
        try {
          record(app, event.values[0])
        } catch (_: Exception) {}
        finish(true)
      }

      override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
    }
    try {
      // maxReportLatency 0: deliver now, don't batch
      sm.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_NORMAL, 0, handler)
    } catch (_: Exception) {
      done(false)
      return
    }
    // some chips only report after the next step – don't wait forever
    handler.postDelayed({ finish(false) }, 4000)
  }

  @Synchronized
  fun record(ctx: Context, value: Float) {
    val p = prefs(ctx)
    val now = System.currentTimeMillis()
    val boot = bootTime()
    val lastVal = p.getFloat("lastVal", -1f)
    val lastAt = p.getLong("lastAt", 0L)
    val lastBoot = p.getLong("bootAt", 0L)
    val count = bootCount(ctx)
    val lastCount = p.getInt("bootCount", -1)
    val rebooted =
      if (count >= 0 && lastCount >= 0) count != lastCount
      else lastBoot != 0L && Math.abs(boot - lastBoot) > 10 * 60_000L
    var delta = 0f
    var from = lastAt
    if (lastVal < 0f) {
      delta = 0f // first reading ever: only a starting point
    } else if (rebooted || value < lastVal) {
      // the chip restarted from 0 at boot: everything it shows was walked since then
      delta = value
      from = maxOf(lastAt, boot)
    } else {
      delta = value - lastVal
    }
    if (delta > MAX_JUMP) delta = 0f
    // 📏 correction from the 100-step calibration (1.41.0); 1 = none
    delta = (delta * StepsExtras.factor(ctx)).toFloat()
    val days = try {
      JSONObject(p.getString("days", "{}") ?: "{}")
    } catch (_: Exception) {
      JSONObject()
    }
    if (delta >= 1f) spread(days, from, now, Math.round(delta))
    prune(days)
    // 🚗 the part walked while Google's activity recognition said "in a vehicle / on a bike" (1.40.0)
    val unsure = try {
      JSONObject(p.getString("unsure", "{}") ?: "{}")
    } catch (_: Exception) {
      JSONObject()
    }
    if (delta >= 1f) {
      val frac = VehicleWatch.overlap(ctx, maxOf(from, now - 48L * 3600_000L), now)
      val u = Math.round(delta * frac).toInt()
      if (u >= 1) spread(unsure, from, now, u)
      prune(unsure)
    }
    p.edit()
      .putString("days", days.toString())
      .putString("unsure", unsure.toString())
      .putFloat("lastVal", value)
      .putLong("lastAt", now)
      .putLong("bootAt", boot)
      .putInt("bootCount", count)
      .apply()
    StepsExtras.afterRecord(ctx, Math.round(delta))
  }

  /** Spreads steps over the hours between from and to, in proportion to the time in each hour. */
  private fun spread(days: JSONObject, fromMs: Long, toMs: Long, steps: Int) {
    var from = fromMs
    if (from <= 0L || from >= toMs) from = toMs - 1
    if (toMs - from > 48L * 3600_000L) from = toMs - 48L * 3600_000L
    val span = (toMs - from).toDouble()
    val parts = ArrayList<Pair<Long, Double>>() // hour start, share
    val cal = Calendar.getInstance()
    cal.timeInMillis = from
    cal.set(Calendar.MINUTE, 0)
    cal.set(Calendar.SECOND, 0)
    cal.set(Calendar.MILLISECOND, 0)
    while (cal.timeInMillis < toMs) {
      val hStart = cal.timeInMillis
      cal.add(Calendar.HOUR_OF_DAY, 1)
      val hEnd = cal.timeInMillis
      val overlap = minOf(hEnd, toMs) - maxOf(hStart, from)
      if (overlap > 0) parts.add(Pair(hStart, overlap / span))
    }
    if (parts.isEmpty()) parts.add(Pair(toMs, 1.0))
    var left = steps
    parts.forEachIndexed { i, (hourAt, share) ->
      val n = if (i == parts.size - 1) left else minOf(left, Math.round(steps * share).toInt())
      left -= n
      if (n > 0) add(days, hourAt, n)
    }
  }

  private fun add(days: JSONObject, at: Long, n: Int) {
    val c = Calendar.getInstance()
    c.timeInMillis = at
    val key = dayKey(c)
    val arr = days.optJSONArray(key) ?: JSONArray().also { a -> repeat(24) { a.put(0) } }
    val h = c.get(Calendar.HOUR_OF_DAY)
    arr.put(h, arr.optInt(h, 0) + n)
    days.put(key, arr)
  }

  private fun dayKey(c: Calendar): String =
    String.format(java.util.Locale.US, "%04d-%02d-%02d", c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH))

  private fun prune(days: JSONObject) {
    if (days.length() <= KEEP_DAYS) return
    val keys = days.keys().asSequence().toMutableList().sorted()
    keys.take(keys.size - KEEP_DAYS).forEach { days.remove(it) }
  }

  /** {days, lastAt, sensor, permission} as JSON for the app. */
  fun state(ctx: Context): String {
    val p = prefs(ctx)
    val o = JSONObject()
    o.put("days", try {
      JSONObject(p.getString("days", "{}") ?: "{}")
    } catch (_: Exception) {
      JSONObject()
    })
    o.put("unsure", try {
      JSONObject(p.getString("unsure", "{}") ?: "{}")
    } catch (_: Exception) {
      JSONObject()
    })
    o.put("vehicleOn", VehicleWatch.isOn(ctx))
    o.put("inVehicle", VehicleWatch.current(ctx))
    o.put("lastAt", p.getLong("lastAt", 0L))
    o.put("raw", p.getFloat("lastVal", -1f).toDouble()) // the chip's own running total (for the calibration)
    o.put("started", p.getFloat("lastVal", -1f) >= 0f)
    o.put("sensor", hasSensor(ctx))
    o.put("permission", hasPermission(ctx))
    return o.toString()
  }

  /** Restore from a backup: per hour, keeps the bigger of the two numbers (never loses steps). */
  @Synchronized
  fun merge(ctx: Context, json: String) {
    val p = prefs(ctx)
    val days = try {
      JSONObject(p.getString("days", "{}") ?: "{}")
    } catch (_: Exception) {
      JSONObject()
    }
    val incoming = try {
      JSONObject(json)
    } catch (_: Exception) {
      return
    }
    incoming.keys().forEach { key ->
      val src = incoming.optJSONArray(key) ?: return@forEach
      if (!Regex("""\d{4}-\d{2}-\d{2}""").matches(key) || src.length() != 24) return@forEach
      val dst = days.optJSONArray(key) ?: JSONArray().also { a -> repeat(24) { a.put(0) } }
      for (h in 0 until 24) dst.put(h, maxOf(dst.optInt(h, 0), src.optInt(h, 0)))
      days.put(key, dst)
    }
    prune(days)
    p.edit().putString("days", days.toString()).apply()
  }

  /** What the phone has, for the 🔧 sensor check screen. */
  fun sensorInfo(ctx: Context): String {
    val sm = sensorManager(ctx)
    val arr = JSONArray()
    val types = listOf(
      Sensor.TYPE_STEP_COUNTER to "step_counter",
      Sensor.TYPE_STEP_DETECTOR to "step_detector",
      Sensor.TYPE_ACCELEROMETER to "accelerometer",
      Sensor.TYPE_GYROSCOPE to "gyroscope",
      Sensor.TYPE_SIGNIFICANT_MOTION to "significant_motion",
      Sensor.TYPE_PRESSURE to "pressure",
    )
    for ((t, name) in types) {
      val s = sm?.getDefaultSensor(t)
      val o = JSONObject().put("type", name).put("present", s != null)
      if (s != null) {
        o.put("name", s.name)
        o.put("vendor", s.vendor)
        o.put("power", s.power.toDouble())
        o.put("wakeUp", s.isWakeUpSensor)
        o.put("fifo", s.fifoMaxEventCount)
      }
      arr.put(o)
    }
    return JSONObject().put("sensors", arr).put("model", Build.MANUFACTURER + " " + Build.MODEL)
      .put("android", Build.VERSION.RELEASE).toString()
  }

  /**
   * Reading every ~15 minutes. Inexact and batched by the system with other wake-ups; when the
   * phone lies still (Doze) it's deferred – no steps then anyway. Called on app start and boot.
   */
  fun schedule(ctx: Context) {
    if (!hasPermission(ctx)) return
    try {
      VehicleWatch.register(ctx)
    } catch (_: Exception) {}
    if (!hasSensor(ctx)) return
    val am = ctx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val pi = PendingIntent.getBroadcast(
      ctx, ALARM_RC, Intent(ctx, StepReceiver::class.java),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    am.setInexactRepeating(
      AlarmManager.ELAPSED_REALTIME_WAKEUP,
      SystemClock.elapsedRealtime() + AlarmManager.INTERVAL_FIFTEEN_MINUTES,
      AlarmManager.INTERVAL_FIFTEEN_MINUTES,
      pi
    )
  }

  /** After a reboot the alarm is gone – set it again (the next reading sees the chip restarted from 0). */
  fun onBoot(ctx: Context) {
    schedule(ctx)
  }
}

class StepReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val pending = goAsync()
    try {
      StepCounter.sample(context) {
        StepsExtras.checkMove(context)
        StepsExtras.checkEvening(context)
        try { RingScheduler.ensureRegistered(context, "steps") } catch (e: Exception) {} // 1.54.0
        try { NightCheck.maybeRun(context) } catch (e: Exception) {} // 🌙 1.62.0
        pending.finish()
      }
    } catch (_: Exception) {
      pending.finish()
    }
  }
}

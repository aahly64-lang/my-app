package expo.modules.geoalarm

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.Manifest
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import java.io.File
import android.content.IntentFilter
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.BatteryManager
import androidx.core.app.NotificationCompat
import org.json.JSONArray
import org.json.JSONObject

/**
 * Step detection from the motion sensor (1.40.0) – used only in "walk mode", which the user
 * starts and stops. Pure logic, no Android calls, so it can be tested on its own.
 *
 * 1. magnitude of the acceleration (doesn't depend on how the phone is held / which pocket)
 * 2. gravity removed with a slow low-pass filter, then a fast low-pass (~3 Hz) against jitter
 *    → together a band-pass around walking / running rhythms
 * 3. peaks above an adaptive threshold (follows how hard the steps are), with hysteresis
 *    (the signal must drop below zero between two steps) and 250–2000 ms between steps
 * 4. false-step rejection: steps count only once a regular rhythm is seen – 6 peaks in a row
 *    with similar spacing (shaking, waving the phone, lifting it, a bumpy ride don't keep a
 *    steady walking rhythm). The steps of that first run are then added. A pause > 2 s stops it.
 */
class StepDetector {
  private var gravity = Double.NaN
  private var smooth = 0.0
  private var prev = 0.0
  private var rising = false
  private var armed = true // went below the low threshold since the last peak
  private var peakAvg = 2.0
  private var lastPeak = 0L
  private val pendingGaps = ArrayList<Long>() // intervals of the run before the rhythm is confirmed
  private var walking = false
  private val recent = ArrayDeque<Long>() // last accepted intervals (cadence)
  var steps = 0
    private set
  var lastAmp = 0.0
    private set

  /** One sample (time in ms, acceleration in m/s²). Returns how many steps were added. */
  fun add(tMs: Long, x: Float, y: Float, z: Float): Int {
    val m = Math.sqrt((x * x + y * y + z * z).toDouble())
    if (gravity.isNaN()) gravity = m
    gravity += 0.03 * (m - gravity)
    val dyn = m - gravity
    smooth += 0.35 * (dyn - smooth)
    var added = 0
    val thr = maxOf(0.9, 0.45 * peakAvg)
    if (smooth < 0.0) armed = true
    if (prev > smooth && rising) {
      // prev was a local maximum
      if (armed && prev > thr) added = onPeak(tMs, prev)
      rising = false
    } else if (smooth > prev) {
      rising = true
    }
    prev = smooth
    if (walking && tMs - lastPeak > 2000) {
      walking = false
      pendingGaps.clear()
    }
    return added
  }

  private fun onPeak(t: Long, amp: Double): Int {
    val gap = t - lastPeak
    if (lastPeak != 0L && gap < 250) return 0 // too fast for a step: same step's bounce
    armed = false
    lastPeak = t
    lastAmp = amp
    if (gap > 2000 || gap <= 0) {
      walking = false
      pendingGaps.clear()
      return 0
    }
    if (walking) {
      peakAvg += 0.15 * (amp - peakAvg)
      remember(gap)
      steps++
      return 1
    }
    pendingGaps.add(gap)
    if (pendingGaps.size > 5) pendingGaps.removeAt(0)
    if (pendingGaps.size == 5 && regular(pendingGaps)) {
      walking = true
      pendingGaps.forEach { remember(it) }
      peakAvg += 0.3 * (amp - peakAvg)
      val n = pendingGaps.size + 1 // 6 peaks = 5 gaps
      pendingGaps.clear()
      steps += n
      return n
    }
    return 0
  }

  private fun regular(gaps: List<Long>): Boolean {
    val mean = gaps.average()
    if (mean < 270 || mean > 1500) return false
    val sd = Math.sqrt(gaps.map { (it - mean) * (it - mean) }.average())
    return sd / mean < 0.3
  }

  private fun remember(gap: Long) {
    recent.addLast(gap)
    while (recent.size > 12) recent.removeFirst()
  }

  /** Steps a minute from the last steps (0 when not walking). */
  fun cadence(now: Long): Int {
    if (!walking || recent.isEmpty() || now - lastPeak > 2500) return 0
    val sorted = recent.sorted()
    return Math.round(60000.0 / sorted[sorted.size / 2]).toInt()
  }

  fun isWalking() = walking
}

/**
 * 🚶 Walk mode (1.40.0): started and stopped by the user. While on, a foreground service with a
 * small notification (steps + time + ⏹) keeps the motion sensor running even with the screen
 * off. Counts with the step chip (the main number) and with StepDetector (a second opinion and
 * the cadence / pace). Ends by itself after 4 hours. Saved as a walk in the history.
 */
class WalkService : Service(), SensorEventListener {
  companion object {
    private const val CHANNEL = "walk_mode_v1"
    private const val NOTIF_ID = 47310
    private const val PREFS = "geo_alarm_walks_v1"
    private const val MAX_MS = 4L * 3600_000L
    const val ACTION_STOP = "expo.modules.geoalarm.WALK_STOP"

    @Volatile var running = false
    @Volatile var startedAt = 0L
    @Volatile var hwSteps = -1 // -1 = no step chip
    @Volatile var algoSteps = 0
    @Volatile var cadence = 0
    @Volatile var maxCadence = 0
    @Volatile var strideCm = 70
    @Volatile var walkingMs = 0L
    private var cadenceSum = 0L
    private var cadenceN = 0L
    // 1.41.0: 📍 route (GPS, only when asked), 🏃 run mode with a spoken lap every km, 🏢 floors (barometer)
    @Volatile var useGps = false
    @Volatile var runMode = false
    @Volatile var voice = false
    @Volatile var gpsM = 0.0
    @Volatile var gpsFix = false
    @Volatile var floors = 0
    @Volatile var hasBaro = false
    val track = ArrayList<DoubleArray>() // lat, lon
    val splits = ArrayList<Long>() // ms per km
    @Volatile var lastKmAt = 0L
    @Volatile var kmDone = 0
    // 1.43.0: 🎯 goal walk (minutes or meters), ⏱ intervals (fast / slow), 🔋 battery saver, ⚡ brisk minutes
    @Volatile var targetMin = 0
    @Volatile var targetM = 0
    @Volatile var intervalSec = 0
    @Volatile var saver = true
    @Volatile var lowBattery = false
    @Volatile var briskMs = 0L
    @Volatile var fastPhase = true
    @Volatile var halfSaid = false
    @Volatile var doneSaid = false
    // 1.51.0: 🏁 race against the best time of a saved route, 🎧 pace coach, ⛰ climb
    @Volatile var ghostMs = 0L
    @Volatile var ghostM = 0
    @Volatile var ghostNext = 500.0
    @Volatile var ghostDiff = 0 // + seconds ahead of the best, - behind
    @Volatile var paceSec = 0 // target seconds per km (0 = off)
    @Volatile var paceAt = 0L
    @Volatile var paceDist = 0.0
    @Volatile var climbM = 0.0

    /** Seconds ahead (+) or behind (-) the best time at the distance walked so far (constant pace of the best). */
    fun ghostNow(): Int {
      if (ghostMs <= 0 || ghostM <= 0) return 0
      val d = distance()
      val expected = ghostMs * d / ghostM
      return ((expected - (System.currentTimeMillis() - startedAt)) / 1000.0).toInt()
    }

    /** 0..1 of the goal (0 when no goal). */
    fun targetProgress(): Double =
      when {
        targetMin > 0 -> (System.currentTimeMillis() - startedAt) / (targetMin * 60_000.0)
        targetM > 0 -> distance() / targetM
        else -> 0.0
      }

    /** opts JSON: {stride, gps, run, voice} */
    fun start(ctx: Context, json: String) {
      val o = try {
        JSONObject(json)
      } catch (_: Exception) {
        JSONObject()
      }
      val stride = o.optInt("stride", 70)
      strideCm = if (stride in 30..150) stride else 70
      runMode = o.optBoolean("run")
      targetMin = o.optInt("targetMin", 0).coerceIn(0, 240)
      targetM = o.optInt("targetM", 0).coerceIn(0, 50000)
      intervalSec = o.optInt("intervalSec", 0).coerceIn(0, 600)
      saver = o.optBoolean("saver", true)
      ghostMs = o.optLong("ghostMs", 0L).coerceIn(0L, 6 * 3600_000L)
      ghostM = o.optInt("ghostM", 0).coerceIn(0, 100000)
      paceSec = o.optInt("paceSec", 0).coerceIn(0, 1800)
      voice = o.optBoolean("voice")
      useGps = o.optBoolean("gps") &&
        ctx.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
      val i = Intent(ctx, WalkService::class.java)
      if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
    }

    fun stop(ctx: Context) {
      ctx.startService(Intent(ctx, WalkService::class.java).setAction(ACTION_STOP))
    }

    fun steps(): Int = if (hwSteps >= 0) hwSteps else algoSteps

    /** Meters: GPS when it has a route, else steps × stride (a running stride is ~25% longer). */
    fun distance(): Double =
      if (useGps && gpsM > 0) gpsM else steps() * strideCm * (if (runMode) 1.25 else 1.0) / 100.0

    fun avgCadence(): Int = if (cadenceN > 0) (cadenceSum / cadenceN).toInt() else 0

    /** Walking / running by the rhythm (a guess, shown as "probably"). */
    fun kind(cad: Int, amp: Double): String =
      when {
        cad == 0 -> ""
        cad >= 165 && amp > 4.0 -> "run_fast"
        cad >= 140 && amp > 3.0 -> "run"
        cad >= 120 -> "walk_fast"
        cad >= 95 -> "walk"
        else -> "walk_slow"
      }

    fun state(ctx: Context): String {
      val o = JSONObject()
      o.put("running", running)
      if (running) {
        o.put("startedAt", startedAt)
        o.put("steps", steps())
        o.put("hw", hwSteps)
        o.put("algo", algoSteps)
        o.put("cadence", cadence)
        o.put("kind", kind(cadence, lastAmp))
        o.put("walkingMs", walkingMs)
        o.put("distanceM", distance())
        o.put("gps", useGps)
        o.put("gpsFix", gpsFix)
        o.put("run", runMode)
        o.put("floors", if (hasBaro) floors else -1)
        o.put("splits", JSONArray(splits))
        o.put("briskMs", briskMs)
        o.put("lowBattery", lowBattery)
        o.put("targetMin", targetMin)
        o.put("targetM", targetM)
        o.put("targetProgress", targetProgress())
        o.put("intervalSec", intervalSec)
        o.put("fastPhase", fastPhase)
        o.put("climbM", Math.round(climbM))
        o.put("ghostMs", ghostMs)
        o.put("ghostM", ghostM)
        o.put("ghostDiff", ghostNow())
        o.put("paceSec", paceSec)
        synchronized(track) {
          // the live route, thinned to ≤300 points
          val step = maxOf(1, track.size / 300)
          val arr = JSONArray()
          var i = 0
          while (i < track.size) {
            arr.put(JSONArray().put(track[i][0]).put(track[i][1]))
            i += step
          }
          o.put("track", arr)
        }
      }
      return o.toString()
    }

    @Volatile private var lastAmp = 0.0

    /** The saved route of one walk: [[lat, lon], …] or [] */
    fun trackOf(ctx: Context, start: Long): String =
      try {
        File(File(ctx.filesDir, "walks"), "$start.json").readText()
      } catch (_: Exception) {
        "[]"
      }

    fun history(ctx: Context): String =
      ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("walks", "[]") ?: "[]"

    fun deleteWalk(ctx: Context, start: Long) {
      val p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      val arr = try {
        JSONArray(p.getString("walks", "[]"))
      } catch (_: Exception) {
        JSONArray()
      }
      val out = JSONArray()
      for (i in 0 until arr.length()) {
        val w = arr.optJSONObject(i) ?: continue
        if (w.optLong("start") != start) out.put(w)
      }
      try {
        File(File(ctx.filesDir, "walks"), "$start.json").delete()
      } catch (_: Exception) {}
      p.edit().putString("walks", out.toString()).apply()
    }

    /** Restore from a backup: adds the walks that aren't here yet (by start time). */
    fun mergeWalks(ctx: Context, json: String) {
      val p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      val arr = try {
        JSONArray(p.getString("walks", "[]"))
      } catch (_: Exception) {
        JSONArray()
      }
      val have = HashSet<Long>()
      for (i in 0 until arr.length()) arr.optJSONObject(i)?.let { have.add(it.optLong("start")) }
      val inc = try {
        JSONArray(json)
      } catch (_: Exception) {
        return
      }
      for (i in 0 until inc.length()) {
        val w = inc.optJSONObject(i) ?: continue
        if (w.optLong("start") > 0 && !have.contains(w.optLong("start"))) arr.put(w)
      }
      p.edit().putString("walks", trim(arr).toString()).apply()
    }

    private fun trim(arr: JSONArray): JSONArray {
      if (arr.length() <= 300) return arr
      val out = JSONArray()
      for (i in arr.length() - 300 until arr.length()) out.put(arr.get(i))
      return out
    }
  }

  private var detector = StepDetector()
  private var hwBase = -1f
  private var wake: PowerManager.WakeLock? = null
  private val handler = Handler(Looper.getMainLooper())
  private var lastWalkTick = 0L
  private var lastLoc: Location? = null
  private var altBase = Float.NaN // lowest smoothed altitude since the last floor
  private var climbRef = Float.NaN // ⛰ lowest smoothed height since the last counted rise
  private var gpsAltRef = Double.NaN
  private var alt = Float.NaN
  // all methods spelled out: on Android 10 and older the extra ones aren't default methods yet
  private val locListener = object : LocationListener {
    override fun onLocationChanged(location: Location) = onLocation(location)
    override fun onProviderEnabled(provider: String) {}
    override fun onProviderDisabled(provider: String) {}
    @Deprecated("old API")
    override fun onStatusChanged(provider: String?, status: Int, extras: android.os.Bundle?) {}
  }

  private fun onLocation(loc: Location) {
    if (!running) return
    if (loc.hasAccuracy() && loc.accuracy > 25f) return // too rough for a route
    gpsFix = true
    val prev = lastLoc
    if (prev != null) {
      val d = prev.distanceTo(loc)
      if (d < 2f) return // standing: GPS jitter
      if (d > 200f) {
        lastLoc = loc // a jump: start again from here
        return
      }
      gpsM += d
    }
    lastLoc = loc
    val a = if (loc.hasAltitude()) loc.altitude else Double.NaN
    if (!hasBaro && !a.isNaN()) {
      // ⛰ climb from GPS height when there is no barometer (rough: only rises of 3 m and more)
      if (gpsAltRef.isNaN() || a < gpsAltRef) gpsAltRef = a
      else if (a - gpsAltRef >= 3.0) {
        climbM += a - gpsAltRef
        gpsAltRef = a
      }
    }
    synchronized(track) { track.add(doubleArrayOf(loc.latitude, loc.longitude, a)) }
    checkKm()
  }

  /** A lap at every whole km: its time, and (run mode with voice) the spoken split. */
  private fun checkKm() {
    val km = (distance() / 1000.0).toInt()
    if (km <= kmDone) return
    val now = System.currentTimeMillis()
    val lap = now - (if (lastKmAt > 0) lastKmAt else startedAt)
    kmDone = km
    lastKmAt = now
    splits.add(lap)
    if (voice) {
      val sec = lap / 1000
      val text = "קילומטר $km. קצב ${sec / 60} דקות ו-${sec % 60} שניות."
      try {
        RestTimer.speak(this, text, false, 1f)
      } catch (_: Exception) {}
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      finishWalk()
      return START_NOT_STICKY
    }
    if (running) return START_NOT_STICKY
    goForeground()
    running = true
    startedAt = System.currentTimeMillis()
    hwSteps = -1
    algoSteps = 0
    cadence = 0
    maxCadence = 0
    walkingMs = 0L
    cadenceSum = 0L
    cadenceN = 0L
    hwBase = -1f
    detector = StepDetector()
    gpsM = 0.0
    gpsFix = false
    floors = 0
    kmDone = 0
    lastKmAt = 0L
    lastLoc = null
    altBase = Float.NaN
    climbRef = Float.NaN
    gpsAltRef = Double.NaN
    climbM = 0.0
    ghostNext = 500.0
    ghostDiff = 0
    paceAt = 0L
    paceDist = 0.0
    alt = Float.NaN
    synchronized(track) { track.clear() }
    splits.clear()
    briskMs = 0L
    lowBattery = false
    fastPhase = true
    halfSaid = false
    doneSaid = false
    val sm = getSystemService(Context.SENSOR_SERVICE) as SensorManager
    val baro = sm.getDefaultSensor(Sensor.TYPE_PRESSURE)
    hasBaro = baro != null
    baro?.let { sm.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL, 0, handler) }
    if (useGps) {
      try {
        (getSystemService(Context.LOCATION_SERVICE) as LocationManager)
          .requestLocationUpdates(LocationManager.GPS_PROVIDER, 2000L, 3f, locListener, Looper.getMainLooper())
      } catch (_: SecurityException) {
        useGps = false
      } catch (_: Exception) {
        useGps = false
      }
    }
    sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)?.let { sm.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME, 0, handler) }
    sm.getDefaultSensor(Sensor.TYPE_STEP_COUNTER)?.let {
      hwSteps = 0
      sm.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL, 0, handler)
    }
    try {
      wake = (getSystemService(Context.POWER_SERVICE) as PowerManager)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "personalboard:walk")
        .apply { acquire(MAX_MS + 60_000L) }
    } catch (_: Exception) {}
    handler.postDelayed(tick, 5000)
    if (intervalSec > 0 || targetMin > 0 || targetM > 0 || ghostMs > 0 || paceSec > 0) {
      if (intervalSec > 0) say("מהר", true)
      handler.postDelayed(secTick, 1000)
    }
    return START_NOT_STICKY
  }

  private val tick = object : Runnable {
    override fun run() {
      if (!running) return
      if (System.currentTimeMillis() - startedAt > MAX_MS) {
        finishWalk()
        return
      }
      if (!useGps) checkKm()
      checkBattery()
      updateNotification()
      handler.postDelayed(this, 5000)
    }
  }

  /** Every second: interval switches and the goal's half-way / done announcements. */
  private val secTick = object : Runnable {
    override fun run() {
      if (!running) return
      val now = System.currentTimeMillis()
      if (intervalSec > 0) {
        val fast = ((now - startedAt) / 1000L / intervalSec) % 2L == 0L
        if (fast != fastPhase) {
          fastPhase = fast
          say(if (fast) "מהר" else "לאט", true)
          updateNotification()
        }
      }
      val p = targetProgress()
      if ((targetMin > 0 || targetM > 0) && p >= 0.5 && !halfSaid) {
        halfSaid = true
        say("עברת חצי מהיעד", true)
      }
      if ((targetMin > 0 || targetM > 0) && p >= 1.0 && !doneSaid) {
        doneSaid = true
        say("הגעת ליעד. כל הכבוד!", true)
        updateNotification()
      }
      // 🏁 every 500 m: ahead / behind the best time
      if (ghostMs > 0 && ghostM > 0 && distance() >= ghostNext) {
        val diff = ghostNow()
        ghostNext += 500.0
        val sec = Math.abs(diff)
        val t = if (sec >= 60) "${sec / 60} דקות ו-${sec % 60} שניות" else "$sec שניות"
        say(
          if (distance() >= ghostM) (if (diff >= 0) "סיימת את המסלול. שיא חדש! מהיר ב-$t" else "סיימת את המסלול. $t מאחורי השיא")
          else if (sec < 5) "בדיוק בקצב של השיא"
          else if (diff > 0) "אתה $t לפני השיא" else "אתה $t מאחורי השיא",
          false
        )
        if (distance() >= ghostM) ghostNext = Double.MAX_VALUE
      }
      // 🎧 pace coach: once a minute (after the first 2), only when off by more than 8%
      if (paceSec > 0) {
        if (paceAt == 0L) {
          paceAt = now
          paceDist = distance()
        } else if (now - paceAt >= 60_000L) {
          val d = distance() - paceDist
          paceAt = now
          paceDist = distance()
          if (now - startedAt >= 120_000L && d >= 20.0) {
            val pace = 60.0 / (d / 1000.0) // seconds per km in the last minute
            if (pace > paceSec * 1.08) say("תגביר קצת", true)
            else if (pace < paceSec * 0.92) say("תאט קצת", true)
          }
        }
      }
      handler.postDelayed(this, 1000)
    }
  }

  private var tone: ToneGenerator? = null

  /** A short beep and (if possible) a spoken word. */
  private fun say(text: String, beep: Boolean) {
    if (beep) {
      try {
        if (tone == null) tone = ToneGenerator(AudioManager.STREAM_MUSIC, 80)
        tone?.startTone(ToneGenerator.TONE_PROP_BEEP2, 250)
      } catch (_: Exception) {}
    }
    try {
      RestTimer.speak(this, text, false, 1f)
    } catch (_: Exception) {}
  }

  /** 🔋 below 20% (not charging): slower motion sensor and GPS; back to normal above 25% or when charging. */
  private fun checkBattery() {
    if (!saver) return
    val b = registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED)) ?: return
    val level = b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
    val scale = b.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
    val plugged = b.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0
    if (level < 0 || scale <= 0) return
    val pct = level * 100 / scale
    val low = !plugged && pct <= 20
    val high = plugged || pct >= 25
    if (low && !lowBattery) applySaver(true) else if (high && lowBattery) applySaver(false)
  }

  private fun applySaver(on: Boolean) {
    lowBattery = on
    try {
      val sm = getSystemService(Context.SENSOR_SERVICE) as SensorManager
      sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)?.let {
        sm.unregisterListener(this, it)
        sm.registerListener(this, it, if (on) SensorManager.SENSOR_DELAY_UI else SensorManager.SENSOR_DELAY_GAME, 0, handler)
      }
    } catch (_: Exception) {}
    if (useGps) {
      try {
        val lm = getSystemService(Context.LOCATION_SERVICE) as LocationManager
        lm.removeUpdates(locListener)
        lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, if (on) 10000L else 2000L, if (on) 10f else 3f, locListener, Looper.getMainLooper())
      } catch (_: SecurityException) {
      } catch (_: Exception) {}
    }
    updateNotification()
  }

  override fun onSensorChanged(e: SensorEvent) {
    if (!running) return
    when (e.sensor.type) {
      Sensor.TYPE_PRESSURE -> {
        // 🏢 floors: the smoothed height rises ~3 m above the lowest point since the last floor
        val a = SensorManager.getAltitude(SensorManager.PRESSURE_STANDARD_ATMOSPHERE, e.values[0])
        alt = if (alt.isNaN()) a else alt + 0.1f * (a - alt)
        if (altBase.isNaN() || alt < altBase) altBase = alt
        if (climbRef.isNaN() || alt < climbRef) climbRef = alt
        else if (alt - climbRef >= 1f) {
          climbM += (alt - climbRef).toDouble()
          climbRef = alt
        }
        if (alt - altBase >= 3f) {
          floors++
          altBase = alt
        }
      }
      Sensor.TYPE_STEP_COUNTER -> {
        if (hwBase < 0f) hwBase = e.values[0]
        hwSteps = maxOf(0, Math.round(e.values[0] - hwBase))
      }
      Sensor.TYPE_ACCELEROMETER -> {
        val now = System.currentTimeMillis()
        algoSteps += detector.add(now, e.values[0], e.values[1], e.values[2])
        lastAmp = detector.lastAmp
        val c = detector.cadence(now)
        if (detector.isWalking()) {
          if (lastWalkTick > 0) {
            val d = minOf(200L, now - lastWalkTick)
            walkingMs += d
            if (cadence >= 100) briskMs += d // ⚡ brisk: about 100+ steps a minute
          }
          lastWalkTick = now
        } else lastWalkTick = 0L
        if (c != cadence) {
          cadence = c
          if (c > 0) {
            cadenceSum += c
            cadenceN++
            if (c > maxCadence) maxCadence = c
          }
        }
      }
    }
  }

  override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

  private fun channel() {
    if (Build.VERSION.SDK_INT < 26) return
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (nm.getNotificationChannel(CHANNEL) != null) return
    val ch = NotificationChannel(CHANNEL, "מצב הליכה", NotificationManager.IMPORTANCE_LOW)
    ch.setShowBadge(false)
    ch.enableVibration(false)
    ch.setSound(null, null)
    nm.createNotificationChannel(ch)
  }

  private fun buildNotification(): Notification {
    channel()
    val stopPi = PendingIntent.getService(
      this, 1, Intent(this, WalkService::class.java).setAction(ACTION_STOP),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(this, 2, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
    val mins = ((System.currentTimeMillis() - startedAt) / 60000L).toInt()
    val km = distance() / 1000.0
    return NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(applicationInfo.icon)
      .setContentTitle("${if (runMode) "🏃 ריצה" else "🚶 מצב הליכה"} · ${String.format(java.util.Locale.US, "%,d", steps())} צעדים")
      .setContentText(
        "$mins דק' · ${String.format(java.util.Locale.US, "%.2f", km)} ק\"מ" +
          (if (cadence > 0) " · $cadence צעדים לדקה" else "") +
          (if (intervalSec > 0) (if (fastPhase) " · ⏩ מהר" else " · 🐢 לאט") else "") +
          (if (targetMin > 0 || targetM > 0) " · 🎯 ${minOf(100, (targetProgress() * 100).toInt())}%" else "") +
          (if (lowBattery) " · 🔋 חיסכון" else "")
      )
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setNumber(0)
      .setBadgeIconType(NotificationCompat.BADGE_ICON_NONE)
      .setContentIntent(open)
      .addAction(0, "⏹ עצור", stopPi)
      .build()
  }

  private fun goForeground() {
    val n = buildNotification()
    if (Build.VERSION.SDK_INT >= 34)
      startForeground(
        NOTIF_ID, n,
        ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH or (if (useGps) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0)
      )
    else if (Build.VERSION.SDK_INT >= 29 && useGps) startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
    else startForeground(NOTIF_ID, n)
  }

  private fun updateNotification() {
    try {
      (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).notify(NOTIF_ID, buildNotification())
    } catch (_: Exception) {}
  }

  private fun finishWalk() {
    if (running) {
      running = false
      val end = System.currentTimeMillis()
      val n = steps()
      if (n > 0 || end - startedAt > 60_000L) {
        val p = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val arr = try {
          JSONArray(p.getString("walks", "[]"))
        } catch (_: Exception) {
          JSONArray()
        }
        arr.put(
          JSONObject()
            .put("start", startedAt)
            .put("end", end)
            .put("steps", n)
            .put("hw", hwSteps)
            .put("algo", algoSteps)
            .put("cadence", avgCadence())
            .put("maxCadence", maxCadence)
            .put("walkingMs", walkingMs)
            .put("distanceM", distance())
            .put("kind", kind(avgCadence(), lastAmp))
            .put("run", runMode)
            .put("gps", useGps && gpsM > 0)
            .put("floors", if (hasBaro) floors else -1)
            .put("splits", JSONArray(splits))
            .put("briskMs", briskMs)
            .put("targetMin", targetMin)
            .put("targetM", targetM)
            .put("targetDone", targetProgress() >= 1.0)
            .put("intervalSec", intervalSec)
            .put("climbM", Math.round(climbM))
            .put("ghostMs", ghostMs)
            .put("ghostM", ghostM)
            .put("ghostDiff", if (ghostMs > 0) ghostNow() else 0)
            .put("paceSec", paceSec)
        )
        // the route in its own file (can be long)
        synchronized(track) {
          if (track.size >= 2) {
            try {
              val dir = File(filesDir, "walks").apply { mkdirs() }
              val step = maxOf(1, track.size / 600)
              val arr = JSONArray()
              var i = 0
              while (i < track.size) {
                val pt = JSONArray().put(track[i][0]).put(track[i][1])
                if (track[i].size > 2 && !track[i][2].isNaN()) pt.put(Math.round(track[i][2]).toInt())
                arr.put(pt)
                i += step
              }
              File(dir, "$startedAt.json").writeText(arr.toString())
            } catch (_: Exception) {}
          }
        }
        p.edit().putString("walks", trim(arr).toString()).apply()
      }
      // the step chip's reading for the day's hours
      try {
        StepCounter.sample(this) {}
      } catch (_: Exception) {}
    }
    try {
      (getSystemService(Context.SENSOR_SERVICE) as SensorManager).unregisterListener(this)
    } catch (_: Exception) {}
    try {
      (getSystemService(Context.LOCATION_SERVICE) as LocationManager).removeUpdates(locListener)
    } catch (_: Exception) {}
    try {
      wake?.let { if (it.isHeld) it.release() }
    } catch (_: Exception) {}
    wake = null
    handler.removeCallbacks(tick)
    handler.removeCallbacks(secTick)
    try {
      tone?.release()
    } catch (_: Exception) {}
    tone = null
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  override fun onDestroy() {
    if (running) finishWalk()
    super.onDestroy()
  }
}

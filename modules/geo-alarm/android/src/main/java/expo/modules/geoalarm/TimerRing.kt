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
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.ToneGenerator
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.view.KeyEvent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray
import org.json.JSONObject
import java.lang.ref.WeakReference

/**
 * Countdown timers (1.53.0).
 *
 * Until 1.52 the end of a timer was a notification whose channel played a short beep: the SYSTEM played the
 * sound, so the phone could mute it (silent mode, HONOR's notification handling) while the app's own
 * vibration went on – "it only vibrated". Now the app plays the sound itself, like a clock app: a foreground
 * service with a MediaPlayer on the alarm stream (not muted by silent mode), at the chosen volume, until it
 * is stopped or the chosen time passes. The service also does the short cues: the minute-before warning,
 * a stage change and a repeat round.
 *
 * A timer ring (kind "timer") is a normal ring (RingScheduler) with extra fields:
 *  tid, segName, step, round, segs (the stages after this one: [{name, sec}]), all (every stage), loops (rounds
 *  left after this one, -1 = forever), origLoops, sleep, warn ("off" | "beep" | "voice"),
 *  tset {volume: "low"|"mid"|"full", vibrate, style: "full"|"short", speak, flip}, ringMs.
 * The app reads the stored ring (at / step / round) to show where a timer is, so +1 / again from the lock
 * screen show up in the app too.
 */
object TimerRing {
  const val CHANNEL = "timer_ring_v3"
  const val NOTIF_ID = 46031
  const val ACTION_ADD = "expo.modules.geoalarm.TIMER_ADD"
  const val ACTION_AGAIN = "expo.modules.geoalarm.TIMER_AGAIN"
  const val ACTION_STOP_REPEAT = "expo.modules.geoalarm.TIMER_STOP_REPEAT"
  const val EXTRA_ADD_MS = "addMs"
  private const val STOPPED_PREFS = "geo_alarm_timer_stopped_v1"

  /** id of the timer ring that is sounding now ("" = none). */
  @Volatile var ringingId: String = ""

  fun isTimer(ring: JSONObject) = ring.optString("kind") == "timer"

  private fun pendingFlags(): Int = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

  fun ensureChannel(ctx: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (manager.getNotificationChannel(CHANNEL) != null) return
    val ch = NotificationChannel(CHANNEL, "טיימר", NotificationManager.IMPORTANCE_HIGH)
    ch.description = "סיום טיימר. הצליל מושמע על ידי האפליקציה עצמה"
    ch.setShowBadge(false)
    ch.setSound(null, null)
    ch.enableVibration(false)
    ch.vibrationPattern = null
    ch.setBypassDnd(true)
    ch.lockscreenVisibility = NotificationCompat.VISIBILITY_PUBLIC
    manager.createNotificationChannel(ch)
  }

  fun actionPi(ctx: Context, action: String, json: String, code: Int, addMs: Long = 0L): PendingIntent {
    val i = Intent(ctx, AlarmStopReceiver::class.java).apply {
      this.action = action
      putExtra(AlarmNotifier.EXTRA_RING, json)
      putExtra(EXTRA_ADD_MS, addMs)
    }
    return PendingIntent.getBroadcast(ctx, code, i, pendingFlags())
  }

  private fun start(ctx: Context, ring: JSONObject, mode: String) {
    val i = Intent(ctx, TimerRingService::class.java).apply {
      putExtra(AlarmNotifier.EXTRA_RING, ring.toString())
      putExtra("mode", mode)
    }
    try {
      if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
    } catch (e: Exception) {
      RingScheduler.log(ctx, "⚠️ טיימר: לא הצלחתי להפעיל צלצול (" + (e.javaClass.simpleName) + ") – צלצול רגיל")
      if (mode == "ring") AlarmNotifier.showLegacy(ctx, ring)
    }
  }

  /** A timer ring fired (RingScheduler.fire): next stage / round, or the end. */
  fun onFire(ctx: Context, ring: JSONObject) {
    val now = System.currentTimeMillis()
    val at = ring.optLong("at", now)
    val segs = ring.optJSONArray("segs") ?: JSONArray()
    val all = ring.optJSONArray("all") ?: JSONArray()
    val loops = ring.optInt("loops", 0)
    val name = ring.optString("title", "טיימר")
    if (segs.length() > 0) {
      // next stage
      val nx = segs.getJSONObject(0)
      val rest = JSONArray()
      for (j in 1 until segs.length()) rest.put(segs.get(j))
      val next = JSONObject(ring.toString()).apply {
        put("at", Math.max(at + nx.optLong("sec") * 1000L, now + 1000L))
        put("segs", rest)
        put("segName", nx.optString("name"))
        put("step", ring.optInt("step", 0) + 1)
      }
      RingScheduler.schedule(ctx, next)
      val nxName = nx.optString("name").ifBlank { "השלב הבא" }
      val alert = JSONObject(ring.toString()).apply {
        put("alertTitle", "⏭ $name")
        put("alertText", "עכשיו: " + nxName + " · " + durText(nx.optLong("sec")))
        put("say", (ring.optString("segName").ifBlank { "השלב" }) + " הסתיים. עכשיו " + nxName + ", " + durText(nx.optLong("sec")))
      }
      start(ctx, alert, "alert")
      return
    }
    if (loops != 0 && all.length() > 0) {
      // next round of a repeating timer
      val first = all.getJSONObject(0)
      val rest = JSONArray()
      for (j in 1 until all.length()) rest.put(all.get(j))
      val round = ring.optInt("round", 1) + 1
      val next = JSONObject(ring.toString()).apply {
        put("at", Math.max(at + first.optLong("sec") * 1000L, now + 1000L))
        put("segs", rest)
        put("segName", first.optString("name"))
        put("step", 0)
        put("round", round)
        put("loops", if (loops > 0) loops - 1 else -1)
      }
      RingScheduler.schedule(ctx, next)
      val left = if (loops > 0) " · נשארו " + loops else ""
      val alert = JSONObject(ring.toString()).apply {
        put("alertTitle", "🔁 $name")
        put("alertText", "סיבוב " + (round - 1) + " הסתיים" + left)
        put("say", name)
        put("stopRepeat", true)
      }
      start(ctx, alert, "alert")
      return
    }
    if (ring.optBoolean("sleep", false)) {
      pauseMedia(ctx)
      RingScheduler.log(ctx, "😴 טיימר שינה: נעצרה ההשמעה – $name")
      return
    }
    start(ctx, ring, if (ring.optJSONObject("tset")?.optString("style") == "short") "short" else "ring")
  }

  /** The minute-before warning ring ("<id>:warn"). */
  fun onWarn(ctx: Context, ring: JSONObject) {
    start(ctx, ring, "warn")
  }

  /** Schedules / cancels the minute-before warning of a timer ring (called whenever a timer ring is stored). */
  fun syncWarn(ctx: Context, ring: JSONObject) {
    val id = ring.optString("id")
    if (id.endsWith(":warn")) return
    RingScheduler.cancelOnly(ctx, "$id:warn")
    val warn = ring.optString("warn", "off")
    if (warn == "off" || ring.optBoolean("sleep", false)) return
    val last = (ring.optJSONArray("segs")?.length() ?: 0) == 0 && ring.optInt("loops", 0) == 0
    if (!last) return
    val at = ring.optLong("at", 0L)
    if (at - System.currentTimeMillis() < 90_000L) return
    val w = JSONObject(ring.toString()).apply {
      put("id", "$id:warn")
      put("kind", "timerwarn")
      put("at", at - 60_000L)
    }
    RingScheduler.schedule(ctx, w)
  }

  /** +1 / +5 minutes from the ring screen or notification: rings again after [addMs]. */
  fun extend(ctx: Context, ring: JSONObject, addMs: Long) {
    stop(ctx)
    val next = JSONObject(ring.toString()).apply {
      put("id", ring.optString("id").substringBefore(":warn"))
      put("kind", "timer")
      put("at", System.currentTimeMillis() + addMs)
      put("segs", JSONArray())
      put("loops", 0)
      put("segName", "")
      put("extra", true)
    }
    RingScheduler.schedule(ctx, next)
    RingScheduler.log(ctx, "⏱️ +" + (addMs / 60_000L) + " דק': " + RingScheduler.label(ring))
  }

  /** "🔁 שוב": the same timer from the start. */
  fun again(ctx: Context, ring: JSONObject) {
    stop(ctx)
    val all = ring.optJSONArray("all") ?: JSONArray()
    if (all.length() == 0) return
    val first = all.getJSONObject(0)
    val rest = JSONArray()
    for (j in 1 until all.length()) rest.put(all.get(j))
    val next = JSONObject(ring.toString()).apply {
      put("kind", "timer")
      put("at", System.currentTimeMillis() + first.optLong("sec") * 1000L)
      put("segs", rest)
      put("segName", first.optString("name"))
      put("step", 0)
      put("round", 1)
      put("loops", ring.optInt("origLoops", 0))
      put("extra", false)
    }
    RingScheduler.schedule(ctx, next)
  }

  /** "⏹ עצור את החזרה" on a repeating timer's notification: the app removes it next time it is opened. */
  fun stopRepeat(ctx: Context, ring: JSONObject) {
    val id = ring.optString("id")
    RingScheduler.cancel(ctx, id)
    RingScheduler.cancelOnly(ctx, "$id:warn")
    val prefs = ctx.getSharedPreferences(STOPPED_PREFS, Context.MODE_PRIVATE)
    val arr = try { JSONArray(prefs.getString("ids", "[]")) } catch (e: Exception) { JSONArray() }
    arr.put(id)
    prefs.edit().putString("ids", arr.toString()).commit()
    if (ringingId.isEmpty()) NotificationManagerCompat.from(ctx).cancel(NOTIF_ID)
    NotificationManagerCompat.from(ctx).cancel(NOTIF_ID + 2)
  }

  fun takeStopped(ctx: Context): String {
    val prefs = ctx.getSharedPreferences(STOPPED_PREFS, Context.MODE_PRIVATE)
    val raw = prefs.getString("ids", "[]") ?: "[]"
    prefs.edit().remove("ids").commit()
    return raw
  }

  fun stop(ctx: Context) {
    TimerRingService.stopRinging()
  }

  /** 😴 sleep timer: stop the music / video that is playing (pause key + taking the audio focus). */
  fun pauseMedia(ctx: Context) {
    val audio = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    try {
      audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_MEDIA_PAUSE))
      audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_MEDIA_PAUSE))
    } catch (e: Exception) {
    }
    try {
      val listener = AudioManager.OnAudioFocusChangeListener { }
      if (Build.VERSION.SDK_INT >= 26) {
        val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
          .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).build())
          .setOnAudioFocusChangeListener(listener)
          .build()
        audio.requestAudioFocus(req)
        Handler(Looper.getMainLooper()).postDelayed({ try { audio.abandonAudioFocusRequest(req) } catch (e: Exception) {} }, 1500L)
      } else {
        @Suppress("DEPRECATION")
        audio.requestAudioFocus(listener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN)
        @Suppress("DEPRECATION")
        Handler(Looper.getMainLooper()).postDelayed({ try { audio.abandonAudioFocus(listener) } catch (e: Exception) {} }, 1500L)
      }
    } catch (e: Exception) {
    }
  }

  fun durText(sec: Long): String {
    if (sec <= 0) return ""
    val h = sec / 3600
    val m = (sec % 3600) / 60
    val s = sec % 60
    val parts = ArrayList<String>()
    if (h > 0) parts.add(if (h == 1L) "שעה" else if (h == 2L) "שעתיים" else "$h שעות")
    if (m > 0) parts.add(if (m == 1L) "דקה" else "$m דקות")
    if (s > 0 && h == 0L) parts.add(if (s == 1L) "שנייה" else "$s שניות")
    return parts.joinToString(" ו")
  }

  fun soundUri(ctx: Context, s: String): Uri {
    if (s == "beep") {
      val resId = ctx.resources.getIdentifier("timer_beep", "raw", ctx.packageName)
      if (resId != 0) return Uri.parse("android.resource://" + ctx.packageName + "/" + resId)
    }
    return if (s.isNotBlank() && s != "beep") Uri.parse(s) else AlarmNotifier.defaultSoundUri()
  }
}

/**
 * Plays a timer's end (and its short cues) as a foreground service, so the app – not the notification
 * system – makes the sound. Modes: "ring" (full: sound until stopped / ringMs, ring screen), "short" (three
 * beeps + a notification), "alert" (stage / round change: beeps + speech), "warn" (a minute before the end).
 */
class TimerRingService : Service() {
  private val handler = Handler(Looper.getMainLooper())
  private var player: MediaPlayer? = null
  private var tone: ToneGenerator? = null
  private var wake: PowerManager.WakeLock? = null
  private var savedVolume = -1
  private var setVolume = -1
  private var sensors: SensorManager? = null
  private var motion: SensorEventListener? = null
  private var ring: JSONObject = JSONObject()
  private var curMode = ""

  companion object {
    private var current: WeakReference<TimerRingService>? = null

    fun stopRinging() {
      val s = current?.get() ?: return
      s.handler.post { s.finishAll() }
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    current = WeakReference(this)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val json = intent?.getStringExtra(AlarmNotifier.EXTRA_RING)
    val mode = intent?.getStringExtra("mode") ?: "ring"
    val r = try { JSONObject(json ?: "{}") } catch (e: Exception) { JSONObject() }
    TimerRing.ensureChannel(this)
    // a cue never interrupts a full ring that is sounding now
    if (mode != "ring" && mode != "short" && TimerRing.ringingId.isNotEmpty()) {
      // another timer is ringing now: only a quiet notification for this cue, the ring goes on
      foreground(if (curMode == "short") buildCue(ring, "short") else buildRing(ring), ring) // keeps the foreground promise of this start
      try { NotificationManagerCompat.from(this).notify(TimerRing.NOTIF_ID + 2, buildCue(r, mode)) } catch (e: SecurityException) {}
      return START_NOT_STICKY
    }
    cleanup()
    ring = r
    curMode = mode
    val n = if (mode == "ring") buildRing(r) else buildCue(r, mode)
    if (!foreground(n, r)) {
      if (mode == "ring") AlarmNotifier.showLegacy(this, r)
      stopSelf()
      return START_NOT_STICKY
    }
    when (mode) {
      "ring" -> ringFull(r)
      "short" -> ringShort(r)
      "alert" -> cue(r, 3, r.optString("say"), 7000L, true)
      "warn" -> {
        val w = r.optString("warn", "beep")
        val name = r.optString("title", "טיימר")
        cue(r, if (w == "voice") 1 else 2, if (w == "voice") "עוד דקה, $name" else "", 6000L, false)
      }
      else -> finishAll()
    }
    return START_NOT_STICKY
  }

  private fun foreground(n: Notification, r: JSONObject): Boolean {
    return try {
      if (Build.VERSION.SDK_INT >= 29) startForeground(TimerRing.NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
      else startForeground(TimerRing.NOTIF_ID, n)
      true
    } catch (e: Exception) {
      RingScheduler.log(this, "⚠️ טיימר: " + (e.javaClass.simpleName) + " – " + RingScheduler.label(r))
      false
    }
  }

  private fun tset(r: JSONObject): JSONObject = r.optJSONObject("tset") ?: JSONObject()

  private fun openAppPi(): PendingIntent {
    val launch = packageManager.getLaunchIntentForPackage(packageName) ?: Intent()
    return PendingIntent.getActivity(this, 9, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  private fun buildRing(r: JSONObject): Notification {
    val json = r.toString()
    val activity = Intent(this, AlarmActivity::class.java).apply {
      putExtra(AlarmNotifier.EXTRA_RING, json)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION)
    }
    val fullPi = PendingIntent.getActivity(this, 31, activity, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    return NotificationCompat.Builder(this, TimerRing.CHANNEL)
      .setSmallIcon(applicationInfo.icon)
      .setContentTitle("⏱️ " + r.optString("title", "טיימר"))
      .setContentText("הזמן נגמר")
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setFullScreenIntent(fullPi, true)
      .setContentIntent(fullPi)
      .setOngoing(true)
      .addAction(0, "⏹ עצור", TimerRing.actionPi(this, AlarmNotifier.ACTION_STOP, json, 32))
      .addAction(0, "+1 דק'", TimerRing.actionPi(this, TimerRing.ACTION_ADD, json, 33, 60_000L))
      .addAction(0, "+5 דק'", TimerRing.actionPi(this, TimerRing.ACTION_ADD, json, 34, 300_000L))
      .build()
  }

  private fun buildCue(r: JSONObject, mode: String): Notification {
    val json = r.toString()
    val title = when (mode) {
      "warn" -> "⏱️ " + r.optString("title", "טיימר")
      "short" -> "⏱️ " + r.optString("title", "טיימר")
      else -> r.optString("alertTitle", "⏱️ טיימר")
    }
    val text = when (mode) {
      "warn" -> "עוד דקה"
      "short" -> "הזמן נגמר"
      else -> r.optString("alertText", "")
    }
    val b = NotificationCompat.Builder(this, TimerRing.CHANNEL)
      .setSmallIcon(applicationInfo.icon)
      .setContentTitle(title)
      .setContentText(text)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setContentIntent(openAppPi())
    if (mode == "short") {
      b.addAction(0, "+1 דק'", TimerRing.actionPi(this, TimerRing.ACTION_ADD, json, 35, 60_000L))
      b.addAction(0, "🔁 שוב", TimerRing.actionPi(this, TimerRing.ACTION_AGAIN, json, 36))
      b.setTimeoutAfter(10 * 60_000L)
    }
    if (r.optBoolean("stopRepeat", false)) {
      b.addAction(0, "⏹ עצור את החזרה", TimerRing.actionPi(this, TimerRing.ACTION_STOP_REPEAT, json, 37))
      b.setTimeoutAfter(5 * 60_000L)
    }
    return b.build()
  }

  // ---------------------------------------------------------------- full ring

  private fun ringFull(r: JSONObject) {
    val ts = tset(r)
    var ms = r.optLong("ringMs", 5 * 60_000L)
    if (ms <= 0) ms = 30 * 60_000L
    TimerRing.ringingId = r.optString("id")
    RingScheduler.log(this, "⏱️ טיימר מצלצל: " + RingScheduler.label(r))
    holdWake(ms + 15_000L)
    raiseVolume(ts.optString("volume", "full"))
    if (ts.optBoolean("vibrate", true)) AlarmNotifier.startVibration(this, longArrayOf(700, 500), ms)
    if (ts.optBoolean("flip", false)) watchMotion()
    val speak = ts.optBoolean("speak", false)
    if (speak) {
      say(r.optString("title", "טיימר") + ". הזמן נגמר")
      handler.postDelayed({ play(r, true) }, 3500L)
      // say it again every minute, over a lowered sound
      val again = object : Runnable {
        override fun run() {
          if (TimerRing.ringingId.isEmpty()) return
          player?.setVolume(0.25f, 0.25f)
          say(r.optString("title", "טיימר") + ". הזמן נגמר")
          handler.postDelayed({ player?.setVolume(1f, 1f) }, 3500L)
          handler.postDelayed(this, 60_000L)
        }
      }
      handler.postDelayed(again, 60_000L)
    } else {
      play(r, true)
    }
    handler.postDelayed({ finishAll() }, ms)
  }

  private fun ringShort(r: JSONObject) {
    val ts = tset(r)
    TimerRing.ringingId = r.optString("id")
    holdWake(20_000L)
    raiseVolume(ts.optString("volume", "full"))
    if (ts.optBoolean("vibrate", true)) AlarmNotifier.startVibration(this, longArrayOf(400, 300), 2100L)
    if (ts.optBoolean("speak", false)) say(r.optString("title", "טיימר") + ". הזמן נגמר")
    val beepOnly = JSONObject(r.toString()).apply { if (optString("sound").isBlank()) put("sound", "beep") }
    handler.postDelayed({ play(beepOnly, true) }, if (ts.optBoolean("speak", false)) 3000L else 0L)
    handler.postDelayed({ finishKeepNotice() }, if (ts.optBoolean("speak", false)) 8000L else 5000L)
  }

  /** A short cue: [beeps] beeps on the alarm stream, then (optionally) speech; ends after [ms]. */
  private fun cue(r: JSONObject, beeps: Int, text: String, ms: Long, keep: Boolean) {
    holdWake(ms + 5000L)
    val ts = tset(r)
    val vol = when (ts.optString("volume", "full")) { "low" -> 45; "mid" -> 75; else -> 100 }
    try {
      val gen = ToneGenerator(AudioManager.STREAM_ALARM, vol)
      tone = gen
      for (i in 0 until beeps) handler.postDelayed({ try { gen.startTone(ToneGenerator.TONE_PROP_BEEP2, 350) } catch (e: Exception) {} }, i * 600L)
    } catch (e: Exception) {
    }
    if (ts.optBoolean("vibrate", true)) AlarmNotifier.startVibration(this, longArrayOf(250, 250), beeps * 500L)
    if (text.isNotBlank()) handler.postDelayed({ say(text) }, beeps * 600L + 300L)
    handler.postDelayed({ if (keep) finishKeepNotice() else finishAll() }, ms)
  }

  private fun say(text: String) {
    val v = when (tset(ring).optString("volume", "full")) { "low" -> 0.5f; "mid" -> 0.8f; else -> 1f }
    try { RestTimer.speak(this, text, false, v) } catch (e: Exception) {}
  }

  private fun play(r: JSONObject, loop: Boolean) {
    if (TimerRing.ringingId.isEmpty() && loop) return
    val tries = listOf(r.optString("sound", ""), "", "beep").distinct()
    for (s in tries) {
      try {
        val mp = MediaPlayer()
        mp.setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
        )
        mp.setDataSource(this, TimerRing.soundUri(this, s))
        mp.isLooping = loop
        mp.prepare()
        mp.start()
        player = mp
        return
      } catch (e: Exception) {
        RingScheduler.log(this, "⚠️ טיימר: הצליל לא נפתח (" + (if (s.isBlank()) "ברירת מחדל" else s.take(40)) + ")")
      }
    }
    // last resort: beeps
    try {
      val gen = ToneGenerator(AudioManager.STREAM_ALARM, 100)
      tone = gen
      val beat = object : Runnable {
        override fun run() {
          if (TimerRing.ringingId.isEmpty()) return
          try { gen.startTone(ToneGenerator.TONE_CDMA_ALERT_CALL_GUARD, 600) } catch (e: Exception) {}
          handler.postDelayed(this, 1200L)
        }
      }
      handler.post(beat)
    } catch (e: Exception) {
    }
  }

  private fun raiseVolume(level: String) {
    try {
      val audio = getSystemService(Context.AUDIO_SERVICE) as AudioManager
      val max = audio.getStreamMaxVolume(AudioManager.STREAM_ALARM)
      val want = Math.max(1, Math.round(max * when (level) { "low" -> 0.4f; "mid" -> 0.7f; else -> 1f }))
      val cur = audio.getStreamVolume(AudioManager.STREAM_ALARM)
      if (cur != want) {
        savedVolume = cur
        audio.setStreamVolume(AudioManager.STREAM_ALARM, want, 0)
        setVolume = want
      }
    } catch (e: Exception) {
    }
  }

  private fun restoreVolume() {
    if (savedVolume < 0) return
    try {
      val audio = getSystemService(Context.AUDIO_SERVICE) as AudioManager
      if (audio.getStreamVolume(AudioManager.STREAM_ALARM) == setVolume) audio.setStreamVolume(AudioManager.STREAM_ALARM, savedVolume, 0)
    } catch (e: Exception) {
    }
    savedVolume = -1
    setVolume = -1
  }

  private fun holdWake(ms: Long) {
    try {
      val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
      wake?.let { if (it.isHeld) it.release() }
      wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "personalboard:timer").apply { acquire(ms) }
    } catch (e: Exception) {
    }
  }

  /** 📳 flip the phone face down, or shake it, to stop the ring. */
  private fun watchMotion() {
    val sm = getSystemService(Context.SENSOR_SERVICE) as? SensorManager ?: return
    val accel = sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) ?: return
    var wasUp = false
    var downSince = 0L
    val shakes = ArrayList<Long>()
    var lastShake = 0L
    val l = object : SensorEventListener {
      override fun onSensorChanged(e: SensorEvent) {
        val x = e.values[0]; val y = e.values[1]; val z = e.values[2]
        val now = System.currentTimeMillis()
        if (z > 3f) { wasUp = true; downSince = 0L }
        if (wasUp && z < -7.5f) {
          if (downSince == 0L) downSince = now
          else if (now - downSince > 700L) { stopFromMotion("הפיכה"); return }
        } else if (z >= -7.5f) downSince = 0L
        val g = Math.sqrt((x * x + y * y + z * z).toDouble()) / SensorManager.GRAVITY_EARTH
        if (g > 2.0 && now - lastShake > 200L) {
          lastShake = now
          shakes.add(now)
          shakes.removeAll { now - it > 1500L }
          if (shakes.size >= 3) stopFromMotion("ניעור")
        }
      }
      override fun onAccuracyChanged(s: Sensor?, a: Int) {}
    }
    motion = l
    sensors = sm
    sm.registerListener(l, accel, SensorManager.SENSOR_DELAY_UI)
  }

  private fun stopFromMotion(how: String) {
    RingScheduler.log(this, "📳 טיימר נעצר ב$how")
    handler.post {
      AlarmActivity.finishIfShowing()
      finishAll()
    }
  }

  private fun cleanup() {
    handler.removeCallbacksAndMessages(null)
    try { player?.stop() } catch (e: Exception) {}
    try { player?.release() } catch (e: Exception) {}
    player = null
    try { tone?.release() } catch (e: Exception) {}
    tone = null
    motion?.let { sensors?.unregisterListener(it) }
    motion = null
    AlarmNotifier.stopVibration(this)
    restoreVolume()
  }

  /** Everything stops and the notification goes away. */
  fun finishAll() {
    val wasRinging = TimerRing.ringingId.isNotEmpty()
    TimerRing.ringingId = ""
    cleanup()
    if (wasRinging) AlarmActivity.finishIfShowing()
    try { wake?.let { if (it.isHeld) it.release() } } catch (e: Exception) {}
    wake = null
    try {
      if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE) else legacyStopForeground(true)
    } catch (e: Exception) {}
    stopSelf()
  }

  /** The sound stops; the notification stays (with +1 / again / stop the repeat). */
  private fun finishKeepNotice() {
    TimerRing.ringingId = ""
    cleanup()
    try { wake?.let { if (it.isHeld) it.release() } } catch (e: Exception) {}
    wake = null
    try {
      if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_DETACH) else legacyStopForeground(false)
    } catch (e: Exception) {}
    stopSelf()
  }

  @Suppress("DEPRECATION")
  private fun legacyStopForeground(remove: Boolean) = stopForeground(remove)

  override fun onDestroy() {
    cleanup()
    TimerRing.ringingId = ""
    try { wake?.let { if (it.isHeld) it.release() } } catch (e: Exception) {}
    if (current?.get() === this) current = null
    super.onDestroy()
  }
}

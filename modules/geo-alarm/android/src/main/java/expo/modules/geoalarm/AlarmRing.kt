package expo.modules.geoalarm

import android.app.Notification
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.media.ToneGenerator
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject
import java.lang.ref.WeakReference

/**
 * 1.54.0: alarm clocks and reminders ring through the app's own service, which plays the sound itself
 * (like the timer since 1.53.0 and like Google's clock). Until 1.53 the sound was the notification's,
 * played by the system – muted notifications, a changed channel or a deleted sound file meant a silent ring.
 *  - the chosen sound → the phone's alarm sound → its ringtone → the app's beep → plain beeps;
 *  - during a phone call: soft beeps in the call instead of the full sound;
 *  - several rings at once each keep their own notification; stopping one leaves the others ringing;
 *  - unanswered: an alarm snoozes itself (up to 3 times), then "⏰ לא עצרת את השעון".
 */
object AlarmRing {
  /** One ring and its snoozes share a key. */
  fun key(ring: JSONObject): String = ring.optString("id", "instant").substringBefore(":snooze")

  fun start(ctx: Context, ring: JSONObject): Boolean {
    val i = Intent(ctx, AlarmRingService::class.java).apply {
      putExtra(AlarmNotifier.EXTRA_RING, ring.toString())
    }
    return try {
      if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
      true
    } catch (e: Exception) {
      RingScheduler.log(ctx, "⚠️ שירות הצלצול לא עלה (" + e.javaClass.simpleName + ") – צלצול רגיל")
      false
    }
  }

  const val AUTO_SNOOZES = 3

  /** The ring's time ran out and nobody stopped it. */
  fun onUnanswered(ctx: Context, ring: JSONObject) {
    val kind = ring.optString("kind")
    val id = ring.optString("id")
    if (kind == "alarm" && id != "instant" && !id.contains("__test")) {
      val left = ring.optInt("autoLeft", AUTO_SNOOZES)
      if (left > 0) {
        val min = ring.optInt("snoozeMin", 0).let { if (it <= 0) 5 else it }
        val snooze = JSONObject(ring.toString()).apply {
          put("id", key(ring) + ":snooze")
          put("at", System.currentTimeMillis() + min * 60_000L)
          put("daysMask", 0)
          put("autoLeft", left - 1)
        }
        RingScheduler.schedule(ctx, snooze)
        RingScheduler.log(ctx, "😴 לא נעצר – נודניק אוטומטי בעוד $min דק' (" + RingScheduler.label(ring) + ")")
        return
      }
    }
    RingScheduler.log(ctx, "🔕 לא נעצר: " + RingScheduler.label(ring))
    try { AlarmNotifier.showMissed(ctx, ring, true) } catch (e: Exception) {}
  }
}

class AlarmRingService : Service() {
  private val handler = Handler(Looper.getMainLooper())
  private var player: MediaPlayer? = null
  private var tone: ToneGenerator? = null
  private var wake: PowerManager.WakeLock? = null
  private var inCall = false
  private var soundRing: JSONObject = JSONObject()
  private var callCheck: Runnable? = null
  private val timeouts = HashMap<String, Runnable>()

  companion object {
    private var current: WeakReference<AlarmRingService>? = null
    /** Rings sounding now, oldest first (main thread). */
    private val active = LinkedHashMap<String, JSONObject>()

    fun isRinging(): Boolean = active.isNotEmpty()
    fun isActive(key: String): Boolean = active.containsKey(key)
    fun newest(): JSONObject? = active.values.lastOrNull()

    /** Stops one ring (its key); the others go on. */
    fun stopRing(key: String) {
      val s = current?.get() ?: run { active.remove(key); return }
      if (Looper.myLooper() == Looper.getMainLooper()) s.remove(key, false) else s.handler.post { s.remove(key, false) }
    }

    fun stopAll() {
      val s = current?.get() ?: run { active.clear(); return }
      if (Looper.myLooper() == Looper.getMainLooper()) s.finishAll() else s.handler.post { s.finishAll() }
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    current = WeakReference(this)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val r = try { JSONObject(intent?.getStringExtra(AlarmNotifier.EXTRA_RING) ?: "") } catch (e: Exception) { null }
    if (r == null) {
      // restarted without a ring – keep the foreground promise, then go
      foreground(AlarmNotifier.ringNotifId(JSONObject()), quietNotice(JSONObject()))
      if (active.isEmpty()) finishAll()
      return START_NOT_STICKY
    }
    val key = AlarmRing.key(r)
    val n = AlarmNotifier.buildRingNotification(this, r, AlarmNotifier.quietRingChannel(this), null)
    if (!foreground(AlarmNotifier.ringNotifId(r), n)) {
      AlarmNotifier.showWithSystemSound(this, r)
      if (active.isEmpty()) finishAll()
      return START_NOT_STICKY
    }
    active.remove(key)
    active[key] = r
    val durationMs = r.optLong("durationMs", AlarmNotifier.DEFAULT_DURATION_MS).let { if (it <= 0) AlarmNotifier.DEFAULT_DURATION_MS else it }
    timeouts.remove(key)?.let { handler.removeCallbacks(it) }
    val timeout = Runnable { onTimeout(key) }
    timeouts[key] = timeout
    handler.postDelayed(timeout, durationMs)
    holdWake(durationMs + 10_000L)
    startSound(r)
    AlarmNotifier.startVibration(this, longArrayOf(800, 600), durationMs)
    AlarmActivity.onRingsChanged()
    AlarmNotifier.openScreenIfInUse(this, r)
    return START_NOT_STICKY
  }

  private fun quietNotice(r: JSONObject): Notification =
    AlarmNotifier.buildRingNotification(this, r, AlarmNotifier.quietRingChannel(this), null)

  private fun foreground(id: Int, n: Notification): Boolean {
    return try {
      if (Build.VERSION.SDK_INT >= 29) startForeground(id, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
      else startForeground(id, n)
      true
    } catch (e: Exception) {
      RingScheduler.log(this, "⚠️ שירות הצלצול: " + e.javaClass.simpleName)
      false
    }
  }

  private fun onTimeout(key: String) {
    val ring = active[key] ?: return
    try { AlarmRing.onUnanswered(this, ring) } catch (e: Exception) {}
    remove(key, true)
  }

  /** One ring ends: its notification goes; with none left everything stops. */
  fun remove(key: String, timedOut: Boolean) {
    val ring = active.remove(key)
    timeouts.remove(key)?.let { handler.removeCallbacks(it) }
    if (active.isEmpty()) {
      finishAll()
      return
    }
    // the foreground notification moves to the newest ring that is still sounding, then the old one goes
    val next = active.values.last()
    foreground(AlarmNotifier.ringNotifId(next), quietNotice(next))
    if (ring != null) {
      try { NotificationManagerCompat.from(this).cancel(AlarmNotifier.ringNotifId(ring)) } catch (e: Exception) {}
      if (AlarmRing.key(soundRing) == key) startSound(next)
    }
    AlarmActivity.onRingsChanged()
  }

  // ---------- sound ----------

  private fun audio() = getSystemService(Context.AUDIO_SERVICE) as AudioManager

  private fun callNow(): Boolean = try {
    val m = audio().mode
    m == AudioManager.MODE_IN_CALL || m == AudioManager.MODE_IN_COMMUNICATION
  } catch (e: Exception) { false }

  private fun startSound(r: JSONObject) {
    stopSound()
    soundRing = r
    inCall = callNow()
    if (inCall) {
      RingScheduler.log(this, "📞 צלצול בזמן שיחה – צפצוף בתוך השיחה")
      callBeeps()
    } else {
      play(r)
    }
    // a call that starts / ends while ringing switches between the two
    callCheck?.let { handler.removeCallbacks(it) }
    val check = object : Runnable {
      override fun run() {
        if (active.isEmpty()) return
        if (callNow() != inCall) startSound(soundRing) else handler.postDelayed(this, 3000L)
      }
    }
    callCheck = check
    handler.postDelayed(check, 3000L)
  }

  private fun play(r: JSONObject) {
    val tries = ArrayList<Uri>()
    val chosen = r.optString("sound", "")
    if (chosen.isNotBlank()) tries.add(Uri.parse(chosen))
    RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)?.let { tries.add(it) }
    RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)?.let { tries.add(it) }
    val beep = resources.getIdentifier("timer_beep", "raw", packageName)
    if (beep != 0) tries.add(Uri.parse("android.resource://$packageName/$beep"))
    for ((i, uri) in tries.distinct().withIndex()) {
      try {
        val mp = MediaPlayer()
        mp.setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
        )
        mp.setDataSource(this, uri)
        mp.isLooping = true
        mp.prepare()
        mp.start()
        player = mp
        if (i > 0) RingScheduler.log(this, "⚠️ הצליל שנבחר לא נפתח – הושמע צליל גיבוי")
        return
      } catch (e: Exception) {
      }
    }
    RingScheduler.log(this, "⚠️ אף צליל לא נפתח – צפצופים")
    try {
      val gen = ToneGenerator(AudioManager.STREAM_ALARM, 100)
      tone = gen
      handler.post(object : Runnable {
        override fun run() {
          if (active.isEmpty() || tone !== gen) return
          try { gen.startTone(ToneGenerator.TONE_CDMA_ALERT_CALL_GUARD, 600) } catch (e: Exception) {}
          handler.postDelayed(this, 1200L)
        }
      })
    } catch (e: Exception) {
    }
  }

  /** In a call: a soft double beep in the earpiece every few seconds (like Google's clock). */
  private fun callBeeps() {
    try {
      val gen = ToneGenerator(AudioManager.STREAM_VOICE_CALL, 80)
      tone = gen
      handler.post(object : Runnable {
        override fun run() {
          if (active.isEmpty() || tone !== gen) return
          try { gen.startTone(ToneGenerator.TONE_SUP_CALL_WAITING, 800) } catch (e: Exception) {}
          handler.postDelayed(this, 4000L)
        }
      })
    } catch (e: Exception) {
    }
  }

  private fun stopSound() {
    try { player?.stop() } catch (e: Exception) {}
    try { player?.release() } catch (e: Exception) {}
    player = null
    try { tone?.release() } catch (e: Exception) {}
    tone = null
  }

  private fun holdWake(ms: Long) {
    try {
      val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
      wake?.let { if (it.isHeld) it.release() }
      wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "personalboard:alarm").apply { acquire(ms) }
    } catch (e: Exception) {
    }
  }

  fun finishAll() {
    val had = active.isNotEmpty()
    val ids = active.values.map { AlarmNotifier.ringNotifId(it) }
    active.clear()
    handler.removeCallbacksAndMessages(null)
    timeouts.clear()
    stopSound()
    AlarmNotifier.stopVibration(this)
    try { wake?.let { if (it.isHeld) it.release() } } catch (e: Exception) {}
    wake = null
    try {
      if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE) else legacyStopForeground()
    } catch (e: Exception) {}
    for (id in ids) try { NotificationManagerCompat.from(this).cancel(id) } catch (e: Exception) {}
    if (had) AlarmActivity.onRingsChanged()
    stopSelf()
  }

  @Suppress("DEPRECATION")
  private fun legacyStopForeground() = stopForeground(true)

  override fun onDestroy() {
    handler.removeCallbacksAndMessages(null)
    stopSound()
    active.clear()
    try { wake?.let { if (it.isHeld) it.release() } } catch (e: Exception) {}
    if (current?.get() === this) current = null
    super.onDestroy()
  }
}

package expo.modules.geoalarm

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.speech.tts.TextToSpeech
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

/**
 * Rest between sets (1.29.0). The countdown lives here, not in the app, so it works with the screen
 * locked or the app in the background: exact alarms fire the cues (10 seconds left, 3-2-1, the end),
 * which beep / vibrate / speak and keep a live countdown notification up to date.
 *
 * State (JSON in prefs):
 *  segs: [{ms, label, say}]  one segment = a plain rest; several = intervals (work / rest rounds)
 *  idx, segEnd (epoch ms), pausedLeft (ms, 0 = running), endedAt (epoch ms, 0 = not ended)
 *  title, sub (notification), sayStart, sayEnd, seq (cues from an older schedule are ignored)
 *  opts: {sound: "both"|"beep"|"vibrate", voice, voiceHp (only with headphones), warn, count, notif, volume 0..100}
 */
object RestTimer {
  private const val PREFS = "geo_alarm_rest_v1"
  private const val KEY = "state"
  const val ACTION_CUE = "expo.modules.geoalarm.REST_CUE"
  const val ACTION_PLUS = "expo.modules.geoalarm.REST_PLUS"
  const val ACTION_PAUSE = "expo.modules.geoalarm.REST_PAUSE"
  const val ACTION_SKIP = "expo.modules.geoalarm.REST_SKIP"
  const val EXTRA_CUE = "cue"
  const val EXTRA_SEQ = "seq"
  const val CUE_WARN = "warn"
  const val CUE_COUNT = "count"
  const val CUE_END = "end"
  private const val CHANNEL = "rest_live_v1"
  private const val NOTIF_ID = 47311
  private val main = Handler(Looper.getMainLooper())

  // ---------------------------------------------------------------- state

  private fun load(ctx: Context): JSONObject? {
    val raw = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null) ?: return null
    return try { JSONObject(raw) } catch (e: Exception) { null }
  }

  private fun save(ctx: Context, st: JSONObject?) {
    val ed = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
    if (st == null) ed.remove(KEY) else ed.putString(KEY, st.toString())
    ed.apply()
  }

  fun stateJson(ctx: Context): String {
    val st = load(ctx) ?: JSONObject()
    st.put("now", System.currentTimeMillis())
    return st.toString()
  }

  private fun opts(st: JSONObject): JSONObject = st.optJSONObject("opts") ?: JSONObject()
  private fun segs(st: JSONObject): JSONArray = st.optJSONArray("segs") ?: JSONArray()

  // ---------------------------------------------------------------- commands

  fun start(ctx: Context, json: String) {
    val st = JSONObject(json)
    val list = segs(st)
    if (list.length() == 0) return
    val now = System.currentTimeMillis()
    st.put("idx", 0)
    st.put("segEnd", now + list.getJSONObject(0).optLong("ms", 60_000L))
    st.put("pausedLeft", 0L)
    st.put("endedAt", 0L)
    st.put("startedAt", now)
    st.put("seq", (load(ctx)?.optInt("seq", 0) ?: 0) + 1)
    save(ctx, st)
    schedule(ctx, st)
    notify(ctx, st)
    val sayStart = st.optString("sayStart", "")
    if (sayStart.isNotBlank()) speakIfAllowed(ctx, st, sayStart)
  }

  fun adjust(ctx: Context, deltaMs: Long) {
    val st = load(ctx) ?: return
    val now = System.currentTimeMillis()
    if (st.optLong("endedAt", 0L) > 0L) {
      // "+30" after the end: a new short rest
      if (deltaMs <= 0) return
      val again = JSONObject(st.toString())
      again.put("segs", JSONArray().put(JSONObject().put("ms", deltaMs).put("label", "").put("say", "")))
      again.put("sayStart", "")
      start(ctx, again.toString())
      return
    }
    val paused = st.optLong("pausedLeft", 0L)
    if (paused > 0) st.put("pausedLeft", Math.max(1000L, paused + deltaMs))
    else st.put("segEnd", Math.max(now + 1000L, st.optLong("segEnd", now) + deltaMs))
    st.put("seq", st.optInt("seq", 0) + 1)
    save(ctx, st)
    schedule(ctx, st)
    notify(ctx, st)
  }

  fun pause(ctx: Context) {
    val st = load(ctx) ?: return
    if (st.optLong("endedAt", 0L) > 0L || st.optLong("pausedLeft", 0L) > 0L) return
    val now = System.currentTimeMillis()
    st.put("pausedLeft", Math.max(1000L, st.optLong("segEnd", now) - now))
    st.put("seq", st.optInt("seq", 0) + 1)
    save(ctx, st)
    cancelCues(ctx)
    notify(ctx, st)
  }

  fun resume(ctx: Context) {
    val st = load(ctx) ?: return
    val left = st.optLong("pausedLeft", 0L)
    if (left <= 0L) return
    st.put("segEnd", System.currentTimeMillis() + left)
    st.put("pausedLeft", 0L)
    st.put("seq", st.optInt("seq", 0) + 1)
    save(ctx, st)
    schedule(ctx, st)
    notify(ctx, st)
  }

  /** Plain rest: end it now, quietly. Intervals: go on to the next part. */
  fun skip(ctx: Context) {
    val st = load(ctx) ?: return
    if (st.optLong("endedAt", 0L) > 0L) return
    val list = segs(st)
    val idx = st.optInt("idx", 0)
    if (idx < list.length() - 1) {
      st.put("idx", idx + 1)
      st.put("segEnd", System.currentTimeMillis() + list.getJSONObject(idx + 1).optLong("ms", 30_000L))
      st.put("pausedLeft", 0L)
      st.put("seq", st.optInt("seq", 0) + 1)
      save(ctx, st)
      schedule(ctx, st)
      notify(ctx, st)
      return
    }
    st.put("endedAt", System.currentTimeMillis())
    st.put("skipped", true)
    st.put("pausedLeft", 0L)
    st.put("seq", st.optInt("seq", 0) + 1)
    save(ctx, st)
    cancelCues(ctx)
    cancelNotification(ctx)
  }

  fun stop(ctx: Context) {
    cancelCues(ctx)
    cancelNotification(ctx)
    val seq = load(ctx)?.optInt("seq", 0) ?: 0
    save(ctx, JSONObject().put("seq", seq + 1))
  }

  // ---------------------------------------------------------------- cues

  private fun cuePi(ctx: Context, cue: String, seq: Int): PendingIntent {
    val intent = Intent(ctx, RestReceiver::class.java).apply {
      action = ACTION_CUE
      putExtra(EXTRA_CUE, cue)
      putExtra(EXTRA_SEQ, seq)
      data = android.net.Uri.parse("geoalarm://rest/$cue")
    }
    return PendingIntent.getBroadcast(ctx, when (cue) { CUE_WARN -> 4801; CUE_COUNT -> 4802; else -> 4803 }, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  private fun cancelCues(ctx: Context) {
    val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    for (c in arrayOf(CUE_WARN, CUE_COUNT, CUE_END)) am.cancel(cuePi(ctx, c, 0))
  }

  private fun setExact(ctx: Context, at: Long, pi: PendingIntent) {
    val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    try {
      if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms()) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
      else am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
    } catch (e: SecurityException) {
      am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
    }
  }

  private fun schedule(ctx: Context, st: JSONObject) {
    cancelCues(ctx)
    if (st.optLong("endedAt", 0L) > 0L || st.optLong("pausedLeft", 0L) > 0L) return
    val list = segs(st)
    val idx = st.optInt("idx", 0)
    if (idx >= list.length()) return
    val segMs = list.getJSONObject(idx).optLong("ms", 0L)
    val end = st.optLong("segEnd", 0L)
    val seq = st.optInt("seq", 0)
    val now = System.currentTimeMillis()
    val o = opts(st)
    if (o.optBoolean("warn", true) && segMs >= 20_000L && end - 10_000L > now + 500L) setExact(ctx, end - 10_000L, cuePi(ctx, CUE_WARN, seq))
    if (o.optBoolean("count", true) && segMs >= 6_000L && end - 3_000L > now + 200L) setExact(ctx, end - 3_000L, cuePi(ctx, CUE_COUNT, seq))
    setExact(ctx, end, cuePi(ctx, CUE_END, seq))
  }

  /** A cue fired (from RestReceiver). Returns how long the receiver should stay alive (sound / speech). */
  fun onCue(ctx: Context, cue: String, seq: Int): Long {
    val st = load(ctx) ?: return 0L
    if (seq != st.optInt("seq", 0)) return 0L
    if (st.optLong("endedAt", 0L) > 0L || st.optLong("pausedLeft", 0L) > 0L) return 0L
    val o = opts(st)
    val beep = o.optString("sound", "both") != "vibrate"
    val vib = o.optString("sound", "both") != "beep"
    when (cue) {
      CUE_WARN -> {
        if (vib) vibrate(ctx, longArrayOf(0, 120, 120, 120))
        val said = speakIfAllowed(ctx, st, "עשר שניות")
        if (!said && beep) tones(ctx, o, intArrayOf(0), 120)
        return 3000L
      }
      CUE_COUNT -> {
        if (beep) tones(ctx, o, intArrayOf(0, 1000, 2000), 150)
        if (vib) vibrate(ctx, longArrayOf(0, 100, 900, 100, 900, 100))
        return 3500L
      }
      CUE_END -> {
        val list = segs(st)
        val idx = st.optInt("idx", 0)
        if (idx < list.length() - 1) {
          // intervals: next part
          val next = list.getJSONObject(idx + 1)
          st.put("idx", idx + 1)
          st.put("segEnd", Math.max(System.currentTimeMillis() + 1000L, st.optLong("segEnd", 0L) + next.optLong("ms", 30_000L)))
          st.put("seq", st.optInt("seq", 0) + 1)
          save(ctx, st)
          schedule(ctx, st)
          notify(ctx, st)
          if (beep) tones(ctx, o, intArrayOf(0), 450)
          if (vib) vibrate(ctx, longArrayOf(0, 350))
          val say = next.optString("say", "")
          if (say.isNotBlank()) speakIfAllowed(ctx, st, say)
          return 4000L
        }
        st.put("endedAt", System.currentTimeMillis())
        st.put("seq", st.optInt("seq", 0) + 1)
        save(ctx, st)
        notify(ctx, st)
        if (beep) tones(ctx, o, intArrayOf(0, 260, 520), 200)
        if (vib) vibrate(ctx, longArrayOf(0, 500, 200, 500))
        val say = st.optString("sayEnd", "")
        if (say.isNotBlank()) main.postDelayed({ speakIfAllowed(ctx.applicationContext, st, say) }, 800L)
        return 8000L
      }
    }
    return 0L
  }

  /** Settings preview: the end sound (and voice) with the given options. */
  fun preview(ctx: Context, optsJson: String) {
    val st = JSONObject().put("opts", JSONObject(optsJson))
    val o = opts(st)
    if (o.optString("sound", "both") != "vibrate") tones(ctx, o, intArrayOf(0, 260, 520), 200)
    if (o.optString("sound", "both") != "beep") vibrate(ctx, longArrayOf(0, 500, 200, 500))
    main.postDelayed({ speakIfAllowed(ctx.applicationContext, st, "קדימה, לסט הבא") }, 900L)
  }

  // ---------------------------------------------------------------- sound, vibration, voice

  fun headphones(ctx: Context): Boolean {
    if (Build.VERSION.SDK_INT < 23) return false
    return try {
      val audio = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
      val types = mutableSetOf(
        AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
        AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLUETOOTH_SCO
      )
      if (Build.VERSION.SDK_INT >= 26) types.add(AudioDeviceInfo.TYPE_USB_HEADSET)
      if (Build.VERSION.SDK_INT >= 31) types.add(AudioDeviceInfo.TYPE_BLE_HEADSET)
      audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { types.contains(it.type) }
    } catch (e: Exception) {
      false
    }
  }

  private var focusRequest: Any? = null
  private var focusUntil = 0L
  private val focusListener = AudioManager.OnAudioFocusChangeListener { }

  /** Lower other apps' music (not stop it) for [ms]. */
  private fun duck(ctx: Context, ms: Long) {
    val app = ctx.applicationContext
    val audio = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    if (focusRequest == null) {
      try {
        if (Build.VERSION.SDK_INT >= 26) {
          val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            .setAudioAttributes(
              AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
            )
            .setOnAudioFocusChangeListener(focusListener)
            .build()
          audio.requestAudioFocus(req)
          focusRequest = req
        } else {
          @Suppress("DEPRECATION")
          audio.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
          focusRequest = focusListener
        }
      } catch (e: Exception) {
      }
    }
    val until = SystemClock.uptimeMillis() + ms
    if (until > focusUntil) {
      focusUntil = until
      main.postAtTime({ releaseFocus(app) }, until)
    }
  }

  private fun releaseFocus(ctx: Context) {
    if (SystemClock.uptimeMillis() < focusUntil - 50) return
    val req = focusRequest ?: return
    try {
      val audio = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
      if (Build.VERSION.SDK_INT >= 26 && req is AudioFocusRequest) {
        audio.abandonAudioFocusRequest(req)
      } else {
        @Suppress("DEPRECATION")
        audio.abandonAudioFocus(focusListener)
      }
    } catch (e: Exception) {
    }
    focusRequest = null
  }

  private fun volumeOf(o: JSONObject): Int = Math.max(10, Math.min(100, o.optInt("volume", 70)))

  /** Short beeps at the given offsets (ms). With headphones they go to the headphones, otherwise to the speaker. */
  private fun tones(ctx: Context, o: JSONObject, at: IntArray, len: Int) {
    val hp = headphones(ctx)
    val stream = if (hp) AudioManager.STREAM_MUSIC else AudioManager.STREAM_ALARM
    val gen = try { ToneGenerator(stream, volumeOf(o)) } catch (e: Exception) { return }
    duck(ctx, (at.last() + len + 400).toLong())
    for (t in at) main.postDelayed({ try { gen.startTone(ToneGenerator.TONE_PROP_BEEP, len) } catch (e: Exception) {} }, t.toLong())
    main.postDelayed({ try { gen.release() } catch (e: Exception) {} }, (at.last() + len + 500).toLong())
  }

  private fun vibrate(ctx: Context, pattern: LongArray) {
    try {
      @Suppress("DEPRECATION")
      val v = ctx.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator ?: return
      if (Build.VERSION.SDK_INT >= 26) {
        v.vibrate(VibrationEffect.createWaveform(pattern, -1))
      } else {
        @Suppress("DEPRECATION")
        v.vibrate(pattern, -1)
      }
    } catch (e: Exception) {
    }
  }

  private var tts: TextToSpeech? = null
  private var ttsReady = false
  private var ttsFailed = false
  private class Say(val text: String, val hp: Boolean, val volume: Float, val rate: Float, val pitch: Float, val voice: String?)
  private val ttsQueue = ArrayList<Say>()
  private var defaultVoice: android.speech.tts.Voice? = null

  /** Hebrew voices installed on the phone (names), for the AI coach (1.45.0). Empty until the engine is ready. */
  fun hebrewVoices(ctx: Context): List<String> {
    val engine = tts
    if (engine == null || !ttsReady) {
      speak(ctx, "", false, 0f) // starts the engine
      return emptyList()
    }
    return try {
      engine.voices
        ?.filter { (it.locale.language == "he" || it.locale.language == "iw") && !it.isNetworkConnectionRequired }
        ?.map { it.name }
        ?.sorted()
        ?: emptyList()
    } catch (e: Exception) {
      emptyList()
    }
  }

  /** Speaks if the voice is on (and, when asked, only with headphones). Returns true if it will speak. */
  fun speakIfAllowed(ctx: Context, st: JSONObject, text: String): Boolean {
    val o = opts(st)
    if (!o.optBoolean("voice", true)) return false
    val hp = headphones(ctx)
    if (o.optBoolean("voiceHp", false) && !hp) return false
    speak(ctx, text, hp, volumeOf(o) / 100f)
    return true
  }

  fun speak(ctx: Context, text: String, hp: Boolean, volume: Float, rate: Float = 1f, pitch: Float = 1f, voice: String? = null) {
    if (ttsFailed) return
    val app = ctx.applicationContext
    main.post {
      if (ttsReady) {
        if (text.isNotEmpty()) speakNow(app, Say(text, hp, volume, rate, pitch, voice))
        return@post
      }
      if (text.isNotEmpty()) ttsQueue.add(Say(text, hp, volume, rate, pitch, voice))
      if (tts == null) {
        tts = TextToSpeech(app) { status ->
          main.post {
            val engine = tts
            if (status != TextToSpeech.SUCCESS || engine == null) {
              ttsFailed = true
              ttsQueue.clear()
              return@post
            }
            var lang = engine.setLanguage(Locale("he", "IL"))
            if (lang < TextToSpeech.LANG_AVAILABLE) lang = engine.setLanguage(Locale("iw", "IL"))
            if (lang < TextToSpeech.LANG_AVAILABLE) {
              ttsFailed = true
              ttsQueue.clear()
              return@post
            }
            ttsReady = true
            defaultVoice = try { engine.voice } catch (e: Exception) { null }
            val q = ArrayList(ttsQueue)
            ttsQueue.clear()
            for (x in q) speakNow(app, x)
          }
        }
      }
    }
  }

  private fun speakNow(ctx: Context, x: Say) {
    val text = x.text
    val hp = x.hp
    val volume = x.volume
    val engine = tts ?: return
    // the coach may ask for its own speed / pitch / voice; everything else uses the defaults
    try {
      engine.setSpeechRate(x.rate)
      engine.setPitch(x.pitch)
      val want = x.voice
      val v = if (!want.isNullOrEmpty()) engine.voices?.firstOrNull { it.name == want } else null
      if (v != null) engine.setVoice(v) else if (defaultVoice != null && engine.voice != defaultVoice) engine.setVoice(defaultVoice)
    } catch (e: Exception) {
    }
    try {
      engine.setAudioAttributes(
        AudioAttributes.Builder()
          .setUsage(if (hp) AudioAttributes.USAGE_MEDIA else AudioAttributes.USAGE_ALARM)
          .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
          .build()
      )
    } catch (e: Exception) {
    }
    duck(ctx, 900L + text.length * 95L)
    val params = Bundle()
    params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, volume)
    engine.speak(text, TextToSpeech.QUEUE_ADD, params, "rest" + SystemClock.uptimeMillis())
  }

  // ---------------------------------------------------------------- notification

  private fun cancelNotification(ctx: Context) {
    NotificationManagerCompat.from(ctx).cancel(NOTIF_ID)
  }

  private fun actionPi(ctx: Context, action: String, code: Int): PendingIntent {
    val intent = Intent(ctx, RestReceiver::class.java).apply { this.action = action }
    return PendingIntent.getBroadcast(ctx, code, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  private fun fmt(ms: Long): String {
    val s = Math.max(0L, (ms + 999L) / 1000L)
    return "${s / 60}:${String.format(Locale.US, "%02d", s % 60)}"
  }

  fun notify(ctx: Context, st: JSONObject) {
    if (!opts(st).optBoolean("notif", true)) {
      cancelNotification(ctx)
      return
    }
    if (Build.VERSION.SDK_INT >= 26) {
      val manager = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (manager.getNotificationChannel(CHANNEL) == null) {
        val ch = NotificationChannel(CHANNEL, "מנוחה בין סטים", NotificationManager.IMPORTANCE_LOW)
        ch.description = "שעון חי בזמן מנוחה בין סטים (רק בזמן המנוחה)"
        ch.setShowBadge(false)
        ch.setSound(null, null)
        ch.enableVibration(false)
        ch.lockscreenVisibility = NotificationCompat.VISIBILITY_PUBLIC
        manager.createNotificationChannel(ch)
      }
    }
    val launch = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: Intent()
    val openPi = PendingIntent.getActivity(ctx, 4810, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val list = segs(st)
    val idx = st.optInt("idx", 0)
    val segLabel = if (idx < list.length()) list.getJSONObject(idx).optString("label", "") else ""
    val title = if (segLabel.isNotBlank()) segLabel else st.optString("title", "⏱ מנוחה")
    val sub = st.optString("sub", "")
    val b = NotificationCompat.Builder(ctx, CHANNEL)
      .setSmallIcon(ctx.applicationInfo.icon)
      .setSilent(true)
      .setOnlyAlertOnce(true)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
      .setContentIntent(openPi)
      .setPriority(NotificationCompat.PRIORITY_LOW)
    val endedAt = st.optLong("endedAt", 0L)
    val paused = st.optLong("pausedLeft", 0L)
    if (endedAt > 0L) {
      b.setContentTitle("✅ המנוחה נגמרה – לסט הבא!")
        .setContentText(if (sub.isNotBlank()) sub else "עבר זמן מאז סוף המנוחה")
        .setShowWhen(true).setUsesChronometer(true).setWhen(endedAt)
        .setOngoing(false).setAutoCancel(true)
        .setTimeoutAfter(3L * 60_000L)
        .addAction(0, "‎+30 שנ׳", actionPi(ctx, ACTION_PLUS, 4811))
    } else if (paused > 0L) {
      b.setContentTitle("⏸ $title · ${fmt(paused)}")
        .setContentText(if (sub.isNotBlank()) sub else "מושהה")
        .setShowWhen(false)
        .setOngoing(true)
        .addAction(0, "▶ המשך", actionPi(ctx, ACTION_PAUSE, 4812))
        .addAction(0, "דלג", actionPi(ctx, ACTION_SKIP, 4813))
    } else {
      b.setContentTitle(title)
        .setContentText(sub)
        .setShowWhen(true).setUsesChronometer(true).setChronometerCountDown(true)
        .setWhen(st.optLong("segEnd", System.currentTimeMillis()))
        .setOngoing(true)
        .addAction(0, "‎+15 שנ׳", actionPi(ctx, ACTION_PLUS, 4811))
        .addAction(0, "⏸", actionPi(ctx, ACTION_PAUSE, 4812))
        .addAction(0, "דלג", actionPi(ctx, ACTION_SKIP, 4813))
    }
    try {
      NotificationManagerCompat.from(ctx).notify(NOTIF_ID, b.build())
    } catch (e: SecurityException) {
    }
  }

  /** Buttons on the notification. */
  fun onAction(ctx: Context, action: String) {
    val st = load(ctx) ?: return
    when (action) {
      ACTION_PLUS -> adjust(ctx, if (st.optLong("endedAt", 0L) > 0L) 30_000L else 15_000L)
      ACTION_PAUSE -> if (st.optLong("pausedLeft", 0L) > 0L) resume(ctx) else pause(ctx)
      ACTION_SKIP -> skip(ctx)
    }
  }
}

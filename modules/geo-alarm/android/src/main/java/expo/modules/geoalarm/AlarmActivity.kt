package expo.modules.geoalarm

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.media.AudioAttributes
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.text.InputType
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import java.lang.ref.WeakReference
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class AlarmActivity : Activity() {
  private val handler = Handler(Looper.getMainLooper())
  private var ring: JSONObject = JSONObject()
  private var actions: LinearLayout? = null
  private var sensorManager: SensorManager? = null
  private var shakeListener: SensorEventListener? = null
  private var tts: TextToSpeech? = null
  private var finishing = false
  private var speaking = false

  companion object {
    private var current: WeakReference<AlarmActivity>? = null

    /** Closes the screen – unless it shows an alarm / reminder that is still ringing (1.54.0: a timer's end
     *  mustn't close an alarm's screen). */
    fun finishIfShowing() {
      val a = current?.get() ?: return
      if (a.ring.optString("kind") != "timer" && AlarmRingService.isActive(AlarmRing.key(a.ring))) return
      a.finish()
      current = null
    }

    /**
     * 1.54.0: the rings sounding now changed (one stopped / timed out / a new one came). The screen shows the
     * newest ring still sounding, and closes when none is left.
     */
    fun onRingsChanged() {
      val a = current?.get() ?: return
      a.handler.post { a.refresh() }
    }
  }

  private fun refresh() {
    if (finishing || speaking || cancellingBackup || isFinishing) return
    if (ring.optString("kind") == "timer") return
    if (AlarmRingService.isActive(AlarmRing.key(ring))) return
    val next = AlarmRingService.newest()
    if (next != null && next.optString("kind") != "timer") showRing(next) else closeNow()
  }

  private fun showRing(r: JSONObject) {
    bind(Intent(this, AlarmActivity::class.java).putExtra(AlarmNotifier.EXTRA_RING, r.toString()))
  }

  /** A new ring while this screen is open (singleInstance): show it instead of ignoring it. */
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    bind(intent)
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    current = WeakReference(this)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      setShowWhenLocked(true)
      setTurnScreenOn(true)
      val keyguard = getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
      keyguard.requestDismissKeyguard(this, null)
    } else {
      @Suppress("DEPRECATION")
      window.addFlags(
        WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
          WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
          WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD
      )
    }
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    bind(intent)
  }

  private fun bind(intent: Intent?) {
    handler.removeCallbacksAndMessages(null)
    shakeListener?.let { sensorManager?.unregisterListener(it) }
    shakeListener = null
    finishing = false
    speaking = false
    ring = try {
      JSONObject(intent?.getStringExtra(AlarmNotifier.EXTRA_RING) ?: "{}")
    } catch (e: Exception) {
      JSONObject()
    }
    val title = ring.optString("title", "שעון מעורר")
    val body = ring.optString("body", "")

    if (ring.optString("kind") == "timer") {
      // ⏱️ 1.53.0: the timer's own screen – overtime count, stop, +1 / +5, again
      setContentView(buildTimerLayout(title))
      var ms = ring.optLong("ringMs", 5 * 60_000L)
      if (ms <= 0) ms = 30 * 60_000L
      handler.postDelayed({ if (!finishing) { finishing = true; finish() } }, ms)
      return
    }

    setContentView(buildLayout(title, body))

    // 1.54.0: the ring service times the ring (and snoozes it when unanswered); this timeout is only for
    // the fallback ring that the system plays.
    if (!AlarmRingService.isActive(AlarmRing.key(ring))) {
      val duration = ring.optLong("durationMs", AlarmNotifier.DEFAULT_DURATION_MS)
      handler.postDelayed({ stopAndClose() }, if (duration > 0) duration else AlarmNotifier.DEFAULT_DURATION_MS)
    }
  }

  private fun buildTimerLayout(title: String): LinearLayout {
    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
      setBackgroundColor(Color.parseColor("#0F172A"))
      setPadding(dp(24), dp(40), dp(24), dp(40))
      layoutDirection = android.view.View.LAYOUT_DIRECTION_RTL
    }
    root.addView(label("⏱️", 60f))
    root.addView(label(title, 30f, "#FACC15").apply { typeface = Typeface.DEFAULT_BOLD })
    root.addView(label("הזמן נגמר", 22f, "#FFFFFF"))
    val over = label("-00:00", 30f, "#FCA5A5").apply {
      typeface = Typeface.MONOSPACE
      textDirection = android.view.View.TEXT_DIRECTION_LTR
      setPadding(0, dp(4), 0, 0)
    }
    root.addView(over)
    root.addView(label("עבר מאז הסיום", 14f, "#94A3B8").apply { setPadding(0, 0, 0, dp(8)) })
    val endAt = ring.optLong("at", System.currentTimeMillis())
    val tick = object : Runnable {
      override fun run() {
        val sec = Math.max(0L, (System.currentTimeMillis() - endAt) / 1000L)
        over.text = String.format(Locale.US, "-%02d:%02d", sec / 60, sec % 60)
        handler.postDelayed(this, 1000L)
      }
    }
    handler.post(tick)

    val stopBtn = Button(this).apply {
      text = "⏹ עצור"
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 32f)
      typeface = Typeface.DEFAULT_BOLD
      isAllCaps = false
      background = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(Color.parseColor("#DC2626"))
      }
      setOnClickListener { stopAndClose() }
    }
    root.addView(stopBtn, LinearLayout.LayoutParams(dp(190), dp(190)).apply {
      topMargin = dp(28)
      bottomMargin = dp(28)
      gravity = Gravity.CENTER_HORIZONTAL
    })

    val row = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER
    }
    fun small(text: String, onClick: () -> Unit) = Button(this).apply {
      this.text = text
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 19f)
      isAllCaps = false
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#334155"))
        cornerRadius = dp(14).toFloat()
      }
      setOnClickListener { onClick() }
    }
    val lp = { LinearLayout.LayoutParams(0, dp(64), 1f).apply { marginStart = dp(6); marginEnd = dp(6) } }
    row.addView(small("+1 דק'") { timerAction { TimerRing.extend(this, ring, 60_000L) } }, lp())
    row.addView(small("+5 דק'") { timerAction { TimerRing.extend(this, ring, 300_000L) } }, lp())
    if ((ring.optJSONArray("all")?.length() ?: 0) > 0) {
      row.addView(small("🔁 שוב") { timerAction { TimerRing.again(this, ring) } }, lp())
    }
    root.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    return root
  }

  private fun timerAction(action: () -> Unit) {
    if (finishing) return
    try { action() } catch (e: Exception) {}
    finishing = true
    finish()
  }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()

  private fun buildLayout(title: String, body: String): LinearLayout {
    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
      setBackgroundColor(Color.parseColor("#0F172A"))
      setPadding(dp(28), dp(48), dp(28), dp(48))
      layoutDirection = android.view.View.LAYOUT_DIRECTION_RTL
    }

    val time = TextView(this).apply {
      text = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date())
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 72f)
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
    }
    root.addView(time)

    val icon = TextView(this).apply {
      text = when (ring.optString("kind")) {
        "geo" -> "📍"
        "timer" -> "⏱️"
        "reminder" -> "📝"
        "transit" -> "🚌"
        else -> "⏰"
      }
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 48f)
      gravity = Gravity.CENTER
      setPadding(0, dp(16), 0, dp(8))
    }
    root.addView(icon)

    val titleView = TextView(this).apply {
      text = title
      setTextColor(Color.parseColor("#FACC15"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 30f)
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
    }
    root.addView(titleView)

    if (body.isNotBlank()) {
      val bodyView = TextView(this).apply {
        text = body
        setTextColor(Color.parseColor("#E2E8F0"))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
        gravity = Gravity.CENTER
        setPadding(0, dp(12), 0, 0)
      }
      root.addView(bodyView)
    }

    val stop = Button(this).apply {
      text = "עצור"
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 30f)
      typeface = Typeface.DEFAULT_BOLD
      isAllCaps = false
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#DC2626"))
        cornerRadius = dp(48).toFloat()
      }
      setOnClickListener { onStopPressed() }
    }
    val params = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(96)).apply {
      topMargin = dp(56)
    }
    val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    actions = box
    root.addView(box, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    box.addView(stop, params)

    // recurring task (1.29.3): done for this time only, the task moves to its next date
    if (RingScheduler.isRepeatTask(ring)) {
      val done = bigButton("✓ בוצע הפעם", "#16A34A") {
        try { RingScheduler.markTaskDone(this, ring) } catch (e: Exception) {}
        stopAndClose()
      }
      box.addView(done, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(80)).apply { topMargin = dp(20) })
    }

    if (AlarmNotifier.canSnooze(ring)) {
      val snooze = Button(this).apply {
        text = "נודניק " + ring.optInt("snoozeMin") + " דק'"
        setTextColor(Color.parseColor("#0F172A"))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 24f)
        typeface = Typeface.DEFAULT_BOLD
        isAllCaps = false
        background = GradientDrawable().apply {
          setColor(Color.parseColor("#FACC15"))
          cornerRadius = dp(40).toFloat()
        }
        setOnClickListener { snoozeAndClose() }
      }
      val sp = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(80)).apply {
        topMargin = dp(20)
      }
      box.addView(snooze, sp)
    }

    return root
  }

  private fun snoozeButton(): Button? {
    if (!AlarmNotifier.canSnooze(ring)) return null
    return Button(this).apply {
      text = "נודניק " + ring.optInt("snoozeMin") + " דק'"
      setTextColor(Color.parseColor("#0F172A"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
      typeface = Typeface.DEFAULT_BOLD
      isAllCaps = false
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#FACC15"))
        cornerRadius = dp(40).toFloat()
      }
      setOnClickListener { snoozeAndClose() }
    }
  }

  private fun label(text: String, sizeSp: Float, color: String = "#E2E8F0"): TextView =
    TextView(this).apply {
      this.text = text
      setTextColor(Color.parseColor(color))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
      gravity = Gravity.CENTER
      setPadding(0, dp(10), 0, dp(10))
    }

  private fun bigButton(text: String, color: String, onClick: () -> Unit): Button =
    Button(this).apply {
      this.text = text
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 26f)
      typeface = Typeface.DEFAULT_BOLD
      isAllCaps = false
      background = GradientDrawable().apply {
        setColor(Color.parseColor(color))
        cornerRadius = dp(44).toFloat()
      }
      setOnClickListener { onClick() }
    }

  /** Replaces the buttons area; the snooze button (if any) stays at the bottom. */
  private fun setActions(views: List<android.view.View>, withSnooze: Boolean) {
    val box = actions ?: return
    box.removeAllViews()
    for (v in views) {
      val lp = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
      if (v is Button) { lp.height = dp(84); lp.topMargin = dp(16) }
      box.addView(v, lp)
    }
    if (withSnooze) {
      snoozeButton()?.let {
        box.addView(it, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(72)).apply { topMargin = dp(20) })
      }
    }
  }

  // ---------- stopping: optional challenge, then optional read-aloud ----------

  private fun onStopPressed() {
    val challenge = if (ring.optString("kind") == "alarm") ring.optString("challenge", "none") else "none"
    when (challenge) {
      "math" -> showMath(null)
      "shake" -> showShake()
      else -> afterStop()
    }
  }

  private fun showMath(message: String?) {
    val rnd = java.util.Random()
    val a = 12 + rnd.nextInt(38)
    val b = 12 + rnd.nextInt(38)
    val question = label("כמה זה  $a + $b ?", 34f, "#FFFFFF").apply { typeface = Typeface.DEFAULT_BOLD }
    val input = EditText(this).apply {
      inputType = InputType.TYPE_CLASS_NUMBER
      setTextColor(Color.WHITE)
      setHintTextColor(Color.parseColor("#94A3B8"))
      hint = "התשובה"
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 30f)
      gravity = Gravity.CENTER
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#1E293B"))
        cornerRadius = dp(16).toFloat()
      }
      setPadding(dp(12), dp(12), dp(12), dp(12))
    }
    val ok = bigButton("אישור", "#16A34A") {
      if (input.text.toString().trim().toIntOrNull() == a + b) afterStop()
      else showMath("לא נכון, נסה שוב")
    }
    val views = ArrayList<android.view.View>()
    views.add(label(message ?: "כדי לעצור, פתור את התרגיל", 18f, if (message != null) "#F87171" else "#E2E8F0"))
    views.add(question)
    views.add(input)
    views.add(ok)
    setActions(views, true)
    input.requestFocus()
    window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE)
  }

  private fun showShake() {
    val sm = getSystemService(Context.SENSOR_SERVICE) as? SensorManager
    val accel = sm?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
    if (sm == null || accel == null) {
      showMath(null) // no motion sensor: fall back to the exercise
      return
    }
    val needed = 15
    var count = 0
    var lastAt = 0L
    val progress = label("נער את הטלפון חזק: 0 / $needed", 26f, "#FFFFFF").apply { typeface = Typeface.DEFAULT_BOLD }
    setActions(listOf(label("כדי לעצור, נער את הטלפון", 18f), progress), true)
    val listener = object : SensorEventListener {
      override fun onSensorChanged(e: SensorEvent) {
        val x = e.values[0]; val y = e.values[1]; val z = e.values[2]
        val g = Math.sqrt((x * x + y * y + z * z).toDouble()) / SensorManager.GRAVITY_EARTH
        val now = System.currentTimeMillis()
        if (g > 1.9 && now - lastAt > 250) {
          lastAt = now
          count++
          progress.text = "נער את הטלפון חזק: $count / $needed"
          if (count >= needed) {
            sm.unregisterListener(this)
            shakeListener = null
            afterStop()
          }
        }
      }
      override fun onAccuracyChanged(s: Sensor?, a: Int) {}
    }
    shakeListener = listener
    sensorManager = sm
    sm.registerListener(listener, accel, SensorManager.SENSOR_DELAY_GAME)
  }

  private fun afterStop() {
    if (ring.optString("kind") == "alarm" && ring.optBoolean("speak", false)) speakThenClose() else stopAndClose()
  }

  /** 🛡️ 1.62.0 / 1.63.0: the alarm was stopped here – ask the phone's clock to skip its backup of it (BackupDismissActivity). */
  private fun dismissBackup() {
    if (ring.optString("kind") == "alarm") PhoneClock.dismissAfterStop(this, this, ring)
  }

  private fun speakThenClose() {
    speaking = true
    dismissBackup()
    AlarmNotifier.stopOne(this, ring)
    handler.removeCallbacksAndMessages(null)
    val text = WakeSpeech.text(this)
    val status = label("🔊", 40f)
    setActions(listOf(status, label(text, 20f, "#FFFFFF"), bigButton("סגור", "#334155") { closeNow() }), false)
    handler.postDelayed({ closeNow() }, 90_000L)
    // The init callback can come before the constructor returns, so continue on the next loop turn.
    tts = TextToSpeech(this) { st -> handler.post { onTtsReady(st, text, status) } }
  }

  private fun onTtsReady(st: Int, text: String, status: TextView) {
    run {
      val engine = tts
      if (finishing) return
      if (st != TextToSpeech.SUCCESS || engine == null) {
        status.text = "לא ניתן להקריא בטלפון הזה"
        return
      }
      var lang = engine.setLanguage(Locale("he", "IL"))
      if (lang < TextToSpeech.LANG_AVAILABLE) lang = engine.setLanguage(Locale("iw", "IL"))
      if (lang < TextToSpeech.LANG_AVAILABLE) {
        status.text = "אין בטלפון קול בעברית להקראה"
        return
      }
      try {
        engine.setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        )
      } catch (e: Exception) {
      }
      engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
        override fun onStart(id: String?) {}
        override fun onDone(id: String?) { handler.postDelayed({ closeNow() }, 2500L) }
        @Deprecated("Deprecated in Java")
        override fun onError(id: String?) {}
      })
      engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, "wake")
    }
  }

  private fun closeNow() {
    if (finishing) return
    finishing = true
    finish()
  }

  private var snoozing = false

  private fun snoozeAndClose() {
    snoozing = true
    try { RingScheduler.snooze(this, ring) } catch (e: Exception) {}
    stopAndClose()
  }

  private fun stopAndClose() {
    if (ring.optString("kind") == "timer") {
      AlarmNotifier.stopTimer(this)
      finish()
      return
    }
    val wasSnooze = snoozing
    snoozing = false
    AlarmNotifier.stopOne(this, ring)
    // another ring still sounding: show it rather than close
    val next = AlarmRingService.newest()
    if (next != null && next.optString("kind") != "timer" && AlarmRing.key(next) != AlarmRing.key(ring)) {
      if (!wasSnooze) dismissBackup()
      showRing(next)
      return
    }
    // 1.63.2: cancel the backup from THIS screen while it is still in front (from the small helper screen the
    // requests went out "in the background" and may have been blocked by Android)
    if (!wasSnooze && ring.optString("kind") == "alarm" && cancelBackupHere()) return
    finishing = true
    finish()
  }

  // ---------- 🛡️ 1.63.2: cancel the phone-clock backup from the alarm screen itself ----------

  private var cancellingBackup = false
  private var resumedNow = false
  override fun onResume() { super.onResume(); resumedNow = true }
  override fun onPause() { resumedNow = false; super.onPause() }

  /** true = the screen stays a few seconds and closes by itself afterwards. */
  private fun cancelBackupHere(): Boolean {
    val now = System.currentTimeMillis()
    val at = PhoneClock.backupAtForStop(ring, now)
    if (at == 0L) return false
    if (at <= now + 5_000L || PhoneClock.backupWaiting(this, at) != true) {
      // already ringing / can't check from here – the helper screen does it (as in 1.63.1)
      dismissBackup()
      return false
    }
    val bLabel = ring.optString("backupLabel", "")
    val time = java.text.SimpleDateFormat("HH:mm", java.util.Locale.US).format(java.util.Date(at))
    cancellingBackup = true
    handler.removeCallbacksAndMessages(null)
    RingScheduler.log(this, "🛡️ מנסה לבטל את הגיבוי של $time (מהמסך הגדול)")
    val status = label("🛡️ מבטל את הגיבוי בשעון של הטלפון…", 22f, "#FFFFFF")
    setActions(listOf(status, bigButton("סגור", "#334155") { endCancel() }), false)
    val modes = listOf("label", "plain", "time")
    fun step(i: Int) {
      if (!cancellingBackup) return
      if (i >= modes.size) {
        RingScheduler.log(this, "❌ השעון של הטלפון לא ביטל את הגיבוי של $time (3 דרכים, מהמסך הגדול)")
        status.text = "השעון של הטלפון לא הסכים לבטל.\nהגיבוי יצלצל ב-$time – עצור אותו בלחיצה."
        PhoneClock.scheduleHelper(this, at + 15_000L, bLabel, at, BackupDismissActivity.WHY_RINGING)
        handler.postDelayed({ endCancel() }, 4_000L)
        return
      }
      val m = modes[i]
      val front = resumedNow
      if (PhoneClock.sendDismiss(this, this, m, bLabel, at)) {
        RingScheduler.log(this, "🛡️ נשלח ביטול " + PhoneClock.modeText(m) + (if (front) " (המסך בחזית)" else " (ברקע)"))
      }
      handler.postDelayed({
        if (!cancellingBackup) return@postDelayed
        if (PhoneClock.backupGone(this, at)) {
          RingScheduler.log(this, "✅ הגיבוי של $time בוטל בשעון של הטלפון (" + PhoneClock.modeText(m) + ", מהמסך הגדול)")
          status.text = "✅ הגיבוי של $time בוטל"
          handler.postDelayed({ endCancel() }, 1_500L)
        } else {
          RingScheduler.log(this, "🛡️ ביטול " + PhoneClock.modeText(m) + " – הגיבוי עדיין קבוע")
          step(i + 1)
        }
      }, 2_500L)
    }
    step(0)
    return true
  }

  private fun endCancel() {
    if (!cancellingBackup) return
    cancellingBackup = false
    handler.removeCallbacksAndMessages(null)
    val next = AlarmRingService.newest()
    if (next != null && next.optString("kind") != "timer") { showRing(next); return }
    finishing = true
    finish()
  }

  override fun onBackPressed() {
    // Back does nothing: the alarm is stopped only with the button (or after its time runs out).
  }

  override fun onDestroy() {
    handler.removeCallbacksAndMessages(null)
    shakeListener?.let { sensorManager?.unregisterListener(it) }
    shakeListener = null
    try { tts?.stop(); tts?.shutdown() } catch (e: Exception) {}
    tts = null
    if (current?.get() === this) current = null
    super.onDestroy()
  }
}

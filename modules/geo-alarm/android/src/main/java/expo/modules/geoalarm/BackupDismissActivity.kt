package expo.modules.geoalarm

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.WindowManager
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 🛡️ 1.63.0: an invisible helper screen that asks the phone's clock to skip a backup alarm.
 * Android only lets a SCREEN send such a request, and the clock may ignore it, so it tries three ways
 * (by label, by label without 🛡️, by time) and checks after each one whether the phone's next alarm is
 * still the backup. Every try and its result go to the ring log.
 * Reasons: stop (the app's alarm was stopped), holiday (tomorrow the app's alarm skips the day),
 * ringing (the backup should be ringing now – a last try while it rings).
 */
class BackupDismissActivity : Activity() {
  companion object {
    const val WHY_STOP = "stop"
    const val WHY_HOLIDAY = "holiday"
    const val WHY_RINGING = "ringing"
    private const val EXTRA_LABEL = "label"
    private const val EXTRA_AT = "backupAt"
    private const val EXTRA_WHY = "why"
    private const val EXTRA_DAY = "dayText"
    private const val PREFS = "geo_alarm_backup_dismiss_v1"
    private val MODES = listOf("label", "plain", "time")

    fun intent(ctx: Context, label: String, at: Long, why: String, dayText: String = ""): Intent =
      Intent(ctx, BackupDismissActivity::class.java).apply {
        putExtra(EXTRA_LABEL, label)
        putExtra(EXTRA_AT, at)
        putExtra(EXTRA_WHY, why)
        putExtra(EXTRA_DAY, dayText)
        addFlags(Intent.FLAG_ACTIVITY_NO_ANIMATION or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS)
      }
  }

  private val handler = Handler(Looper.getMainLooper())
  private var label = ""
  private var at = 0L
  private var why = WHY_STOP
  private var dayText = ""
  private var done = false

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (Build.VERSION.SDK_INT >= 27) setShowWhenLocked(true)
    // never in the way: touches go to whatever is under it
    window.addFlags(WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE)
    label = intent.getStringExtra(EXTRA_LABEL) ?: ""
    at = intent.getLongExtra(EXTRA_AT, 0L)
    why = intent.getStringExtra(EXTRA_WHY) ?: WHY_STOP
    dayText = intent.getStringExtra(EXTRA_DAY) ?: ""
    if (label.isEmpty() || at == 0L) {
      RingScheduler.log(this, "⚠️ ביטול הגיבוי: חסרים פרטי הגיבוי")
      finishNow()
      return
    }
    // 1.63.1: a line at once, so the log always shows that the attempt started
    RingScheduler.log(this, "🛡️ מנסה לבטל את הגיבוי של " + time() + when (why) {
      WHY_HOLIDAY -> " (" + (if (dayText.isNotEmpty()) dayText else "יום בלי צלצול") + ")"
      WHY_RINGING -> " בזמן שהוא מצלצל"
      else -> " (עצרת את השעון)"
    })
    // safety: never stay longer than 20 seconds
    handler.postDelayed({
      if (!done) RingScheduler.log(this, "⚠️ ביטול הגיבוי לא הסתיים תוך 25 שנ'")
      finishNow()
    }, 25_000L)
    if (why == WHY_RINGING) ringingTry() else tryModes()
  }

  private fun time(): String = SimpleDateFormat("HH:mm", Locale.US).format(Date(at))

  // 1.63.1: the phone's clock may come to the front for a moment – this screen must NOT close then
  // (1.63.0 had noHistory, so it closed after the first try and nothing more ran or was logged)
  private var resumed = false
  override fun onResume() { super.onResume(); resumed = true }
  override fun onPause() { resumed = false; super.onPause() }

  /** Sends one try and writes it to the log ("ברקע" = this screen was covered at that moment). */
  private fun send(m: String): Boolean {
    val ok = PhoneClock.sendDismiss(this, this, m, label, at)
    if (ok) RingScheduler.log(this, "🛡️ נשלח ביטול " + PhoneClock.modeText(m) + (if (resumed) "" else " (ברקע)"))
    return ok
  }

  private fun prefs() = RingScheduler.storage(this).getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  /** The mode that worked last time goes first. */
  private fun order(): List<String> {
    val good = prefs().getString("works", "") ?: ""
    return if (good in MODES) listOf(good) + MODES.filter { it != good } else MODES
  }

  private fun tryModes() {
    val baseline = PhoneClock.backupWaiting(this, at) == true
    val modes = order()
    if (!baseline) {
      // the phone doesn't show the backup as its next alarm – send all three, can't check the result
      modes.forEachIndexed { i, m -> handler.postDelayed({ send(m) }, i * 1_200L) }
      handler.postDelayed({
        RingScheduler.log(this, "🛡️ ביקשתי מהשעון של הטלפון לבטל את הגיבוי של " + time() + " (3 דרכים) – אי אפשר לוודא מכאן")
        onFailed(false)
      }, modes.size * 1_200L + 300L)
      return
    }
    step(modes, 0)
  }

  private fun step(modes: List<String>, i: Int) {
    if (i >= modes.size) {
      RingScheduler.log(this, "❌ השעון של הטלפון לא ביטל את הגיבוי של " + time() + " (ניסיתי 3 דרכים)")
      onFailed(true)
      return
    }
    val m = modes[i]
    if (!send(m)) { step(modes, i + 1); return }
    handler.postDelayed({
      if (PhoneClock.backupGone(this, at)) {
        RingScheduler.log(this, "✅ הגיבוי של " + time() + " בוטל בשעון של הטלפון (" + PhoneClock.modeText(m) + ")")
        prefs().edit().putString("works", m).apply()
        finishNow()
      } else {
        RingScheduler.log(this, "🛡️ ביטול " + PhoneClock.modeText(m) + " – הגיבוי עדיין קבוע")
        step(modes, i + 1)
      }
    }, 2_500L)
  }

  /** Not cancelled (or unknown): one more try while the backup rings; before a holiday, also tell the user. */
  private fun onFailed(sure: Boolean) {
    if (at > System.currentTimeMillis()) {
      PhoneClock.scheduleHelper(this, at + 15_000L, label, at, WHY_RINGING)
    }
    if (why == WHY_HOLIDAY) BackupSkip.notifyHoliday(this, label, at, dayText, sure)
    finishNow()
  }

  private fun ringingTry() {
    MODES.forEachIndexed { i, m -> handler.postDelayed({ send(m) }, i * 1_000L) }
    handler.postDelayed({
      RingScheduler.log(this, "🛡️ ביקשתי מהשעון של הטלפון לעצור את הגיבוי של " + time() + " בזמן שהוא מצלצל")
      finishNow()
    }, MODES.size * 1_000L + 500L)
  }

  private fun finishNow() {
    if (done) return
    done = true
    handler.removeCallbacksAndMessages(null)
    finish()
    if (Build.VERSION.SDK_INT >= 34) {
      overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, 0)
    } else {
      @Suppress("DEPRECATION")
      overridePendingTransition(0, 0)
    }
  }

  override fun onDestroy() {
    handler.removeCallbacksAndMessages(null)
    super.onDestroy()
  }
}

package expo.modules.geoalarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper

/** Cues of the rest timer (10 seconds left, 3-2-1, end) and the buttons on its notification. */
class RestReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val action = intent.action ?: return
    if (action == RestTimer.ACTION_CUE) {
      val keep = RestTimer.onCue(context, intent.getStringExtra(RestTimer.EXTRA_CUE) ?: "", intent.getIntExtra(RestTimer.EXTRA_SEQ, -1))
      if (keep > 0L) {
        // stay alive while the beeps / speech play (the process may otherwise be stopped)
        val pending = goAsync()
        Handler(Looper.getMainLooper()).postDelayed({ try { pending.finish() } catch (e: Exception) {} }, keep)
      }
      return
    }
    RestTimer.onAction(context, action)
  }
}

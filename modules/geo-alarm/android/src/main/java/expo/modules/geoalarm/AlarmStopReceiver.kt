package expo.modules.geoalarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import org.json.JSONObject

class AlarmStopReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    // ⏱️ timer buttons (1.53.0): +1 / +5, again, stop a repeating timer
    when (intent.action) {
      TimerRing.ACTION_ADD, TimerRing.ACTION_AGAIN, TimerRing.ACTION_STOP_REPEAT -> {
        val raw = intent.getStringExtra(AlarmNotifier.EXTRA_RING) ?: return
        try {
          val ring = JSONObject(raw)
          when (intent.action) {
            TimerRing.ACTION_ADD -> TimerRing.extend(context, ring, intent.getLongExtra(TimerRing.EXTRA_ADD_MS, 60_000L))
            TimerRing.ACTION_AGAIN -> TimerRing.again(context, ring)
            else -> TimerRing.stopRepeat(context, ring)
          }
        } catch (e: Exception) {}
        if (intent.action != TimerRing.ACTION_STOP_REPEAT) {
          AlarmActivity.finishIfShowing()
          androidx.core.app.NotificationManagerCompat.from(context).cancel(TimerRing.NOTIF_ID)
        }
        return
      }
    }
    if (intent.action == AlarmNotifier.ACTION_TASK_DONE) {
      val raw = intent.getStringExtra(AlarmNotifier.EXTRA_RING)
      if (raw != null) {
        try {
          val ring = JSONObject(raw)
          RingScheduler.markTaskDone(context, ring)
          if (ring.optBoolean("silent", false)) {
            AlarmNotifier.cancelSilent(context, ring)
            return
          }
        } catch (e: Exception) {}
      }
    }
    if (intent.action == AlarmNotifier.ACTION_SNOOZE) {
      val raw = intent.getStringExtra(AlarmNotifier.EXTRA_RING)
      if (raw != null) {
        try { RingScheduler.snooze(context, JSONObject(raw)) } catch (e: Exception) {}
      }
    }
    AlarmNotifier.stop(context)
    AlarmActivity.finishIfShowing()
  }
}

package expo.modules.geoalarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import org.json.JSONObject

/**
 * 🔔 1.66.0: "wake me before I get off". The trip service of the transit part (il.board.transit, plain Java that
 * knows nothing about this module) asks here for a ring, so it sounds like the alarm clock: app-played sound,
 * vibration, full screen until "עצור", also locked / silent, and stored so that a restart doesn't lose it.
 * Extras: id (which part of the trip; -1 = remove every ring that is still to come), title, body,
 * at (epoch ms, 0 = now).
 */
class TransitRingReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    try {
      val id = intent.getIntExtra("id", -1)
      val now = System.currentTimeMillis()
      if (id < 0) {
        for (ring in RingScheduler.ids(context)) {
          if (!ring.startsWith(PREFIX)) continue
          // one that is due right now was just asked for by the end of the trip
          if ((RingScheduler.get(context, ring)?.optLong("at", 0L) ?: 0L) > now + 3_000L) RingScheduler.cancel(context, ring)
        }
        return
      }
      val at = intent.getLongExtra("at", 0L)
      RingScheduler.schedule(
        context,
        JSONObject()
          .put("id", PREFIX + id)
          .put("at", if (at <= now) now + 200L else at)
          .put("title", intent.getStringExtra("title") ?: "🔔 מתקרבים לירידה")
          .put("body", intent.getStringExtra("body") ?: "")
          .put("kind", "transit")
          .put("sound", "")
          .put("durationMs", 3L * 60_000L)
          .put("snoozeMin", 0)
          .put("snoozeLeft", 0)
          .put("daysMask", 0)
          .put("hour", 0)
          .put("minute", 0)
      )
    } catch (e: Exception) {
      RingScheduler.log(context, "⚠️ צלצול לפני ירידה: " + (e.message ?: e.javaClass.simpleName))
    }
  }

  companion object {
    private const val PREFIX = "transit:"
  }
}

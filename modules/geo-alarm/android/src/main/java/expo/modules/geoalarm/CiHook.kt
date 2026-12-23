package expo.modules.geoalarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import org.json.JSONObject

/**
 * 🧪 1.67.0: a hook for the automated alarm tests on an emulator (.github/workflows/alarm-tests.yml).
 * Only adb can call it – the receiver requires android.permission.DUMP, which ordinary apps can't hold.
 * Commands (extra "cmd"): schedule (extra "sec": ring in N seconds), drop (Android "forgets" the test ring,
 * as a phone might), canary (run the check from 30 minutes before now), status, stop, clear.
 * Every answer goes to logcat with the tag PBTest as one JSON line.
 */
class CiHook : BroadcastReceiver() {
  companion object {
    const val TEST_ID = "alarm:__ci"
    const val TAG = "PBTest"
  }

  override fun onReceive(context: Context, intent: Intent) {
    val cmd = intent.getStringExtra("cmd") ?: "status"
    val out = JSONObject().put("cmd", cmd)
    try {
      when (cmd) {
        "schedule" -> {
          val sec = intent.getIntExtra("sec", 120)
          val at = System.currentTimeMillis() + sec * 1000L
          RingScheduler.schedule(
            context,
            JSONObject()
              .put("id", TEST_ID).put("at", at).put("title", "בדיקה אוטומטית").put("body", "CI")
              .put("kind", "alarm").put("sound", "").put("durationMs", 20_000L)
              .put("snoozeMin", 0).put("snoozeLeft", 0).put("daysMask", 0)
              .put("src", "CI")
          )
          out.put("at", at)
        }
        "drop" -> out.put("dropped", RingScheduler.forgetForTest(context, TEST_ID))
        "canary" -> out.put("fixed", Canary.run(context, "ci"))
        "stop" -> AlarmNotifier.stop(context)
        "clear" -> RingScheduler.cancel(context, TEST_ID, "CI")
      }
      val st = RingScheduler.status(context)
      out.put("registered", RingScheduler.get(context, TEST_ID) != null && RingScheduler.unregistered(context) == 0)
        .put("stored", RingScheduler.get(context, TEST_ID) != null)
        .put("unregistered", RingScheduler.unregistered(context))
        .put("nextAt", st.optLong("nextAt"))
        .put("systemNextAt", st.optLong("systemNextAt"))
        .put("ringing", AlarmRingService.isRinging())
        .put("lastLog", st.optJSONArray("log")?.let { if (it.length() > 0) it.optString(it.length() - 1) else "" } ?: "")
    } catch (e: Exception) {
      out.put("error", e.javaClass.simpleName + ": " + (e.message ?: ""))
    }
    Log.i(TAG, out.toString())
  }
}

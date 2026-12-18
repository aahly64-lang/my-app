package expo.modules.geoalarm

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import com.google.android.gms.location.ActivityRecognition
import com.google.android.gms.location.ActivityTransition
import com.google.android.gms.location.ActivityTransitionRequest
import com.google.android.gms.location.ActivityTransitionResult
import com.google.android.gms.location.DetectedActivity
import org.json.JSONArray
import org.json.JSONObject

/**
 * 🚗 Rides (1.40.0). Google's activity recognition (Play services, low power – it runs on the
 * phone's motion hub) tells us when a car / bus / train ride or a bike ride starts and ends.
 * Steps counted during a ride are marked "not sure" – never deleted, because the step chip gives
 * a total only and real steps (getting off the bus, walking in the train) are mixed in.
 *
 * Prefs (geo_alarm_steps_v1): vehicleOn (default true), moveType ("car"/"bike"/""), moveSince,
 * moves [{from, to, type}] – last 3 days.
 */
object VehicleWatch {
  private const val PREFS = "geo_alarm_steps_v1"
  private const val RC = 47302

  private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun isOn(ctx: Context) = prefs(ctx).getBoolean("vehicleOn", true)

  /** "car" / "bike" while a ride is going on, else "". */
  fun current(ctx: Context): String = prefs(ctx).getString("moveType", "") ?: ""

  private fun pending(ctx: Context): PendingIntent {
    // must be mutable: Play services adds the result to the intent
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
    return PendingIntent.getBroadcast(ctx, RC, Intent(ctx, VehicleReceiver::class.java), flags)
  }

  fun setOn(ctx: Context, on: Boolean) {
    prefs(ctx).edit().putBoolean("vehicleOn", on).apply()
    if (on) register(ctx) else unregister(ctx)
  }

  @SuppressLint("MissingPermission") // checked: StepCounter.hasPermission
  fun register(ctx: Context) {
    if (!isOn(ctx) || !StepCounter.hasPermission(ctx)) return
    val list = ArrayList<ActivityTransition>()
    for (type in listOf(DetectedActivity.IN_VEHICLE, DetectedActivity.ON_BICYCLE)) {
      for (t in listOf(ActivityTransition.ACTIVITY_TRANSITION_ENTER, ActivityTransition.ACTIVITY_TRANSITION_EXIT)) {
        list.add(ActivityTransition.Builder().setActivityType(type).setActivityTransition(t).build())
      }
    }
    try {
      ActivityRecognition.getClient(ctx).requestActivityTransitionUpdates(ActivityTransitionRequest(list), pending(ctx))
    } catch (_: SecurityException) {
    } catch (_: Exception) {}
  }

  @SuppressLint("MissingPermission")
  private fun unregister(ctx: Context) {
    try {
      ActivityRecognition.getClient(ctx).removeActivityTransitionUpdates(pending(ctx))
    } catch (_: Exception) {}
    prefs(ctx).edit().putString("moveType", "").apply()
  }

  @Synchronized
  fun onResult(ctx: Context, intent: Intent) {
    if (!ActivityTransitionResult.hasResult(intent)) return
    val result = ActivityTransitionResult.extractResult(intent) ?: return
    val p = prefs(ctx)
    var type = p.getString("moveType", "") ?: ""
    var since = p.getLong("moveSince", 0L)
    val moves = try {
      JSONArray(p.getString("moves", "[]") ?: "[]")
    } catch (_: Exception) {
      JSONArray()
    }
    val nowWall = System.currentTimeMillis()
    val nowElapsed = SystemClock.elapsedRealtimeNanos()
    for (e in result.transitionEvents) {
      val at = nowWall - (nowElapsed - e.elapsedRealTimeNanos) / 1_000_000L
      val kind = if (e.activityType == DetectedActivity.ON_BICYCLE) "bike" else "car"
      if (e.transitionType == ActivityTransition.ACTIVITY_TRANSITION_ENTER) {
        if (type.isNotEmpty() && since > 0) moves.put(JSONObject().put("from", since).put("to", at).put("type", type))
        type = kind
        since = at
      } else if (type == kind) {
        if (since > 0) moves.put(JSONObject().put("from", since).put("to", at).put("type", type))
        type = ""
        since = 0L
      }
    }
    // keep 3 days
    val keep = JSONArray()
    for (i in 0 until moves.length()) {
      val m = moves.optJSONObject(i) ?: continue
      if (m.optLong("to") > nowWall - 3L * 86400_000L) keep.put(m)
    }
    p.edit().putString("moveType", type).putLong("moveSince", since).putString("moves", keep.toString()).apply()
  }

  /** Share of [from, to] that was inside a ride (0..1). A ride still going on counts until now. */
  fun overlap(ctx: Context, from: Long, to: Long): Double {
    if (to <= from || !isOn(ctx)) return 0.0
    val p = prefs(ctx)
    var inside = 0L
    val moves = try {
      JSONArray(p.getString("moves", "[]") ?: "[]")
    } catch (_: Exception) {
      JSONArray()
    }
    for (i in 0 until moves.length()) {
      val m = moves.optJSONObject(i) ?: continue
      inside += maxOf(0L, minOf(to, m.optLong("to")) - maxOf(from, m.optLong("from")))
    }
    val type = p.getString("moveType", "") ?: ""
    val since = p.getLong("moveSince", 0L)
    // a ride "going on" for more than 6 hours is probably a missed exit – don't trust it
    if (type.isNotEmpty() && since > 0 && to - since < 6L * 3600_000L) inside += maxOf(0L, to - maxOf(from, since))
    return minOf(1.0, inside.toDouble() / (to - from).toDouble())
  }
}

class VehicleReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    // read the step chip first, so the steps before the ride start / after it ends fall on the right side
    val pending = goAsync()
    try {
      StepCounter.sample(context) {
        try {
          VehicleWatch.onResult(context, intent)
        } catch (_: Exception) {}
        try { RingScheduler.ensureRegistered(context, "ride") } catch (_: Exception) {} // 1.54.0
        pending.finish()
      }
    } catch (_: Exception) {
      pending.finish()
    }
  }
}

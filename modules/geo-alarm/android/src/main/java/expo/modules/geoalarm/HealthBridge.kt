package expo.modules.geoalarm

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.annotation.RequiresApi
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.time.TimeRangeFilter
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import java.time.LocalDate
import java.time.Period

/**
 * Health Connect (1.40.0) – read only. Shows next to our own count how many steps the phone's
 * health system has for each day (from HONOR Health, a watch, Google Fit…), for comparison.
 * We don't write our steps there: a health app on the phone usually already does, and the same
 * steps twice would be confusing.
 */
object HealthBridge {
  val READ_STEPS: String
    get() = HealthPermission.getReadPermission(StepsRecord::class)

  /** "ok" | "update" (Health Connect needs installing / updating) | "none" (not on this phone). */
  fun status(ctx: Context): String {
    if (Build.VERSION.SDK_INT < 26) return "none"
    return try {
      when (HealthConnectClient.getSdkStatus(ctx)) {
        HealthConnectClient.SDK_AVAILABLE -> "ok"
        HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "update"
        else -> "none"
      }
    } catch (_: Throwable) {
      "none"
    }
  }

  @RequiresApi(26)
  fun granted(ctx: Context): Boolean =
    try {
      runBlocking { HealthConnectClient.getOrCreate(ctx).permissionController.getGrantedPermissions().contains(READ_STEPS) }
    } catch (_: Throwable) {
      false
    }

  /** The system screen that asks for "read steps"; null when Health Connect isn't there. */
  @RequiresApi(26)
  fun permissionIntent(ctx: Context): Intent? =
    try {
      PermissionController.createRequestPermissionResultContract().createIntent(ctx, setOf(READ_STEPS))
    } catch (_: Throwable) {
      null
    }

  /** Steps per day between two dates (YYYY-MM-DD, inclusive) as {"YYYY-MM-DD": n}. */
  @RequiresApi(26)
  fun stepsByDay(ctx: Context, from: String, to: String): String {
    val out = JSONObject()
    try {
      val start = LocalDate.parse(from).atStartOfDay()
      val end = LocalDate.parse(to).plusDays(1).atStartOfDay()
      val rows = runBlocking {
        HealthConnectClient.getOrCreate(ctx).aggregateGroupByPeriod(
          AggregateGroupByPeriodRequest(
            metrics = setOf(StepsRecord.COUNT_TOTAL),
            timeRangeFilter = TimeRangeFilter.between(start, end),
            timeRangeSlicer = Period.ofDays(1)
          )
        )
      }
      for (r in rows) {
        val n = r.result[StepsRecord.COUNT_TOTAL] ?: continue
        out.put(r.startTime.toLocalDate().toString(), n)
      }
    } catch (_: Throwable) {}
    return out.toString()
  }

  /** Health Connect's own app / settings screen. */
  fun open(ctx: Context): Boolean {
    val intents = listOf(
      Intent("android.health.connect.action.HEALTH_HOME_SETTINGS"),
      Intent(HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS),
      Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.google.android.apps.healthdata"))
    )
    for (i in intents) {
      try {
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(i)
        return true
      } catch (_: Throwable) {}
    }
    return false
  }
}

/** Health Connect asks every app reading health data for its privacy policy: open ours. */
class HealthPrivacyActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    try {
      startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://aahly64-lang.github.io/my-app/privacy.html")))
    } catch (_: Throwable) {}
    finish()
  }
}

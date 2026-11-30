package expo.modules.geoalarm

import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.provider.CalendarContract
import org.json.JSONArray
import org.json.JSONObject
import java.util.TimeZone

/**
 * The phone's calendar (the same calendars Google Calendar shows; the phone syncs them with Google).
 * Tasks are written as events, and the user's meetings are read back for the tasks tab and the morning summary.
 */
object CalendarSync {
  private fun can(ctx: Context, perm: String) =
    ctx.checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED

  fun hasRead(ctx: Context) = can(ctx, android.Manifest.permission.READ_CALENDAR)
  fun hasWrite(ctx: Context) = can(ctx, android.Manifest.permission.WRITE_CALENDAR)

  /** All calendars on the phone: [{id, name, account, color, writable, primary}] as JSON. */
  fun listCalendars(ctx: Context): String {
    val out = JSONArray()
    if (!hasRead(ctx)) return out.toString()
    val cols = arrayOf(
      CalendarContract.Calendars._ID,
      CalendarContract.Calendars.CALENDAR_DISPLAY_NAME,
      CalendarContract.Calendars.ACCOUNT_NAME,
      CalendarContract.Calendars.CALENDAR_COLOR,
      CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL,
      CalendarContract.Calendars.IS_PRIMARY,
      CalendarContract.Calendars.ACCOUNT_TYPE
    )
    try {
      ctx.contentResolver.query(CalendarContract.Calendars.CONTENT_URI, cols, null, null, null)?.use { c ->
        while (c.moveToNext()) {
          val level = c.getInt(4)
          out.put(
            JSONObject()
              .put("id", c.getLong(0).toString())
              .put("name", c.getString(1) ?: "")
              .put("account", c.getString(2) ?: "")
              .put("color", String.format("#%06X", 0xFFFFFF and c.getInt(3)))
              .put("writable", level >= CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR)
              .put("primary", c.getInt(5) == 1)
              .put("google", (c.getString(6) ?: "") == "com.google")
          )
        }
      }
    } catch (e: Exception) {
    }
    return out.toString()
  }

  private fun exists(ctx: Context, id: Long): Boolean {
    return try {
      ctx.contentResolver.query(
        ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, id),
        arrayOf(CalendarContract.Events._ID, CalendarContract.Events.DELETED), null, null, null
      )?.use { c -> c.moveToFirst() && c.getInt(1) == 0 } ?: false
    } catch (e: Exception) {
      false
    }
  }

  /**
   * Creates or updates one event. json: {eventId?, calId, title, notes, start, end, allDay, rrule}
   * (times in ms; all-day events use UTC midnight). Returns the event id, or "" on failure.
   */
  fun upsertEvent(ctx: Context, json: String): String {
    if (!hasWrite(ctx)) return ""
    return try {
      val j = JSONObject(json)
      val allDay = j.optBoolean("allDay", false)
      val start = j.getDouble("start").toLong()
      val end = j.getDouble("end").toLong()
      val rrule = j.optString("rrule", "")
      val v = ContentValues().apply {
        put(CalendarContract.Events.CALENDAR_ID, j.getString("calId").toLong())
        put(CalendarContract.Events.TITLE, j.optString("title", ""))
        put(CalendarContract.Events.DESCRIPTION, j.optString("notes", ""))
        put(CalendarContract.Events.DTSTART, start)
        put(CalendarContract.Events.ALL_DAY, if (allDay) 1 else 0)
        put(CalendarContract.Events.EVENT_TIMEZONE, if (allDay) "UTC" else TimeZone.getDefault().id)
        put(CalendarContract.Events.HAS_ALARM, 0)
        put(CalendarContract.Events.AVAILABILITY, CalendarContract.Events.AVAILABILITY_FREE)
        if (rrule.isNotBlank()) {
          // a repeating event needs a duration instead of an end time
          putNull(CalendarContract.Events.DTEND)
          put(CalendarContract.Events.RRULE, rrule)
          val mins = ((end - start) / 60000L).coerceAtLeast(1L)
          put(CalendarContract.Events.DURATION, if (allDay) "P1D" else "PT${mins}M")
        } else {
          put(CalendarContract.Events.DTEND, end)
          putNull(CalendarContract.Events.RRULE)
          putNull(CalendarContract.Events.DURATION)
        }
      }
      val old = j.optString("eventId", "").toLongOrNull()
      if (old != null && exists(ctx, old)) {
        ctx.contentResolver.update(ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, old), v, null, null)
        old.toString()
      } else {
        val uri = ctx.contentResolver.insert(CalendarContract.Events.CONTENT_URI, v) ?: return ""
        ContentUris.parseId(uri).toString()
      }
    } catch (e: Exception) {
      ""
    }
  }

  fun deleteEvent(ctx: Context, id: String): Boolean {
    if (!hasWrite(ctx)) return false
    return try {
      val n = id.toLongOrNull() ?: return false
      ctx.contentResolver.delete(ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, n), null, null) > 0
    } catch (e: Exception) {
      false
    }
  }

  /** Event occurrences between two times in the given calendars (repeating events expanded), sorted by start. */
  fun eventsBetween(ctx: Context, calIds: List<String>, from: Double, to: Double): String {
    val out = JSONArray()
    if (!hasRead(ctx) || calIds.isEmpty()) return out.toString()
    val builder = CalendarContract.Instances.CONTENT_URI.buildUpon()
    ContentUris.appendId(builder, from.toLong())
    ContentUris.appendId(builder, to.toLong())
    val cols = arrayOf(
      CalendarContract.Instances.EVENT_ID,
      CalendarContract.Instances.TITLE,
      CalendarContract.Instances.BEGIN,
      CalendarContract.Instances.END,
      CalendarContract.Instances.ALL_DAY,
      CalendarContract.Instances.EVENT_LOCATION,
      CalendarContract.Instances.CALENDAR_ID,
      CalendarContract.Instances.DISPLAY_COLOR,
      CalendarContract.Instances.CALENDAR_DISPLAY_NAME
    )
    val ids = calIds.mapNotNull { it.toLongOrNull() }
    if (ids.isEmpty()) return out.toString()
    val sel = "${CalendarContract.Instances.CALENDAR_ID} IN (${ids.joinToString(",")})"
    try {
      ctx.contentResolver.query(builder.build(), cols, sel, null, "${CalendarContract.Instances.BEGIN} ASC")?.use { c ->
        while (c.moveToNext() && out.length() < 300) {
          out.put(
            JSONObject()
              .put("eventId", c.getLong(0).toString())
              .put("title", c.getString(1) ?: "")
              .put("start", c.getLong(2).toDouble())
              .put("end", c.getLong(3).toDouble())
              .put("allDay", c.getInt(4) == 1)
              .put("location", c.getString(5) ?: "")
              .put("calId", c.getLong(6).toString())
              .put("color", String.format("#%06X", 0xFFFFFF and c.getInt(7)))
              .put("calendar", c.getString(8) ?: "")
          )
        }
      }
    } catch (e: Exception) {
    }
    return out.toString()
  }

  /** Opens an event in the phone's calendar app (Google Calendar). */
  fun openEvent(ctx: Context, id: String, begin: Double, end: Double): Boolean {
    return try {
      val n = id.toLongOrNull() ?: return false
      val i = Intent(Intent.ACTION_VIEW, ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, n)).apply {
        putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, begin.toLong())
        putExtra(CalendarContract.EXTRA_EVENT_END_TIME, end.toLong())
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      ctx.startActivity(i)
      true
    } catch (e: Exception) {
      false
    }
  }
}

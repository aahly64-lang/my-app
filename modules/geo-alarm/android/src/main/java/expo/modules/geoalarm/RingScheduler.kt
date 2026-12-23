package expo.modules.geoalarm

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import org.json.JSONObject
import java.util.Calendar

/**
 * A "ring" is a scheduled full-screen alarm (timer, note reminder, alarm clock, snooze).
 * JSON fields: id, at (epoch ms), title, body, kind, sound (uri or ""), durationMs,
 * snoozeMin (0 = no snooze), snoozeLeft (-1 = unlimited), daysMask (bit0 = Sunday ... bit6 = Saturday,
 * 0 = not repeating), hour, minute, endAt (epoch ms, 0 = no end; repeating rings stop after it),
 * silent (true = ordinary notification instead of a full-screen ring), weekAnchor (every other week),
 * skipHolidays, challenge ("none" | "math" | "shake" to stop), speak (read the time and today's tasks after stopping).
 * Recurring task reminders (1.29.3) also carry taskId, taskDue (yyyy-MM-dd of this occurrence) and taskNextAt
 * (the next occurrence's reminder time, 0 = unknown) for the "✓ בוצע הפעם" button.
 */
object RingScheduler {
  private const val PREFS = "geo_alarm_rings_v1"
  private const val KEY = "rings"
  const val ACTION_RING = "expo.modules.geoalarm.RING"
  const val EXTRA_RING_ID = "ringId"

  private const val PREFS_BAK = "geo_alarm_rings_v1_bak"
  private const val META_PREFS = "geo_alarm_meta_v1"
  @Volatile private var migrated = false

  /**
   * 1.54.0: the rings, the log and "✓ בוצע הפעם" live in device-protected storage, which can be read right
   * after the phone restarts – before it is unlocked (direct boot). Until 1.53 they were in ordinary storage,
   * so after a night restart (a system update) nothing was registered until the phone was unlocked.
   * The old files are moved over once, the first time the phone is unlocked.
   */
  fun storage(ctx: Context): Context {
    if (android.os.Build.VERSION.SDK_INT < 24) return ctx
    val de = ctx.createDeviceProtectedStorageContext()
    if (!migrated) {
      try {
        val um = ctx.getSystemService(android.os.UserManager::class.java)
        if (um == null || um.isUserUnlocked) {
          val meta = de.getSharedPreferences(META_PREFS, Context.MODE_PRIVATE)
          if (!meta.getBoolean("moved", false)) {
            for (name in listOf(PREFS, LOG_PREFS, DONE_PREFS)) {
              try { de.moveSharedPreferencesFrom(ctx, name) } catch (e: Exception) {}
            }
            meta.edit().putBoolean("moved", true).commit()
          }
          migrated = true
        }
      } catch (e: Exception) {
      }
    }
    return de
  }

  private fun prefs(ctx: Context, name: String) = storage(ctx).getSharedPreferences(name, Context.MODE_PRIVATE)

  /** All rings. A damaged file falls back to the copy kept next to it (1.54.0) instead of losing every ring. */
  @Synchronized
  private fun load(ctx: Context): JSONObject {
    val raw = prefs(ctx, PREFS).getString(KEY, null)
    if (raw != null) {
      try { return JSONObject(raw) } catch (e: Exception) { log(ctx, "⚠️ קובץ השעונים נפגם – שוחזר מהעותק") }
    }
    val bak = prefs(ctx, PREFS_BAK).getString(KEY, null) ?: return JSONObject()
    return try { JSONObject(bak) } catch (e: Exception) { JSONObject() }
  }

  /** Written at once (commit), twice: the rings and a spare copy. */
  @Synchronized
  private fun store(ctx: Context, all: JSONObject) {
    val text = all.toString()
    val ok = prefs(ctx, PREFS).edit().putString(KEY, text).commit()
    prefs(ctx, PREFS_BAK).edit().putString(KEY, text).commit()
    if (!ok) log(ctx, "⚠️ שמירת השעונים נכשלה (אולי הזיכרון מלא)")
  }

  @Synchronized
  fun get(ctx: Context, id: String): JSONObject? {
    val all = load(ctx)
    return if (all.has(id)) all.getJSONObject(id) else null
  }

  @Synchronized
  fun ids(ctx: Context): List<String> {
    val all = load(ctx)
    val out = ArrayList<String>()
    val it = all.keys()
    while (it.hasNext()) out.add(it.next())
    return out
  }

  private fun firePendingIntent(ctx: Context, id: String): PendingIntent {
    val intent = Intent(ctx, RingReceiver::class.java).apply {
      action = ACTION_RING
      putExtra(EXTRA_RING_ID, id)
      data = android.net.Uri.parse("geoalarm://ring/" + android.net.Uri.encode(id))
    }
    return PendingIntent.getBroadcast(
      ctx, id.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }

  private fun setAlarm(ctx: Context, id: String, at: Long) {
    val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    val fire = firePendingIntent(ctx, id)
    val launch = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: Intent()
    val show = PendingIntent.getActivity(
      ctx, 7, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    try {
      am.setAlarmClock(AlarmManager.AlarmClockInfo(at, show), fire)
    } catch (e: SecurityException) {
      log(ctx, "⚠️ אין הרשאה לשעון מדויק – נרשם בלי דיוק")
      am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, fire)
    }
  }

  /** Next time matching hour:minute on an allowed day, strictly after [from]. */
  fun computeNext(hour: Int, minute: Int, daysMask: Int, from: Long): Long =
    computeNext(hour, minute, daysMask, 0L, false, from)

  /**
   * Next ring time strictly after [from]. weekAnchor (epoch-day of a Sunday, 0 = every week) makes it ring
   * every other week; skipHolidays skips Israeli holidays.
   */
  fun computeNext(hour: Int, minute: Int, daysMask: Int, weekAnchor: Long, skipHolidays: Boolean, from: Long): Long =
    computeNext(hour, minute, daysMask, weekAnchor, skipHolidays, emptySet(), emptySet(), from)

  /** offDays: extra days (yyyy-MM-dd) without ringing; onDays: holidays the user un-marked (rings anyway). */
  fun computeNext(
    hour: Int, minute: Int, daysMask: Int, weekAnchor: Long, skipHolidays: Boolean,
    offDays: Set<String>, onDays: Set<String>, from: Long
  ): Long {
    val base = Calendar.getInstance().apply {
      timeInMillis = from
      set(Calendar.HOUR_OF_DAY, hour)
      set(Calendar.MINUTE, minute)
      set(Calendar.SECOND, 0)
      set(Calendar.MILLISECOND, 0)
    }
    val biweekly = weekAnchor > 0 && daysMask != 0
    for (d in 0..400) {
      val c = base.clone() as Calendar
      c.add(Calendar.DAY_OF_YEAR, d)
      if (c.timeInMillis <= from) continue
      val bit = c.get(Calendar.DAY_OF_WEEK) - 1 // Sunday = 0
      if (daysMask != 0 && (daysMask and (1 shl bit)) == 0) continue
      if (biweekly && Math.floorMod(Math.floorDiv(epochDay(c) - weekAnchor, 7L), 2L) != 0L) continue
      if (daysMask != 0 && (offDays.isNotEmpty() || skipHolidays)) {
        val ymd = ymd(c)
        if (offDays.contains(ymd)) continue
        if (skipHolidays && !onDays.contains(ymd) && Holidays.nameAt(c.timeInMillis).isNotEmpty()) continue
      }
      return c.timeInMillis
    }
    return base.timeInMillis + 24L * 60 * 60 * 1000
  }

  /** Local calendar date as days since 1970-01-01. */
  private fun epochDay(c: Calendar): Long {
    val u = Calendar.getInstance(java.util.TimeZone.getTimeZone("UTC")).apply {
      clear()
      set(c.get(Calendar.YEAR), c.get(Calendar.MONTH), c.get(Calendar.DAY_OF_MONTH))
    }
    return Math.floorDiv(u.timeInMillis, 86_400_000L)
  }

  private fun ymd(c: Calendar): String =
    String.format(java.util.Locale.US, "%04d-%02d-%02d", c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH))

  private fun stringSet(ring: JSONObject, key: String): Set<String> {
    val arr = ring.optJSONArray(key) ?: return emptySet()
    val out = HashSet<String>()
    for (i in 0 until arr.length()) out.add(arr.optString(i))
    return out
  }

  fun computeNext(ring: JSONObject, from: Long): Long =
    computeNext(
      ring.optInt("hour"), ring.optInt("minute"), ring.optInt("daysMask", 0),
      ring.optLong("weekAnchor", 0L), ring.optBoolean("skipHolidays", false),
      stringSet(ring, "offDays"), stringSet(ring, "onDays"), from
    )

  @Synchronized
  fun schedule(ctx: Context, ring: JSONObject) {
    AppKills.check(ctx, "set")
    val id = ring.getString("id")
    val all = load(ctx)
    val before = all.optJSONObject(id)
    val src = ring.optString("src", "")
    ring.remove("src")
    // 1.54.0: every new / changed alarm-clock time is written to the log, with who set it
    if (isAlarmId(id) && before?.optLong("at", 0L) != ring.optLong("at", 0L)) {
      log(ctx, "📝 נקבע: " + label(ring) + " → " + timeText(ring.optLong("at", 0L)) + srcText(src))
    }
    all.put(id, ring)
    store(ctx, all)
    setAlarm(ctx, id, ring.getLong("at"))
    if (TimerRing.isTimer(ring)) TimerRing.syncWarn(ctx, ring)
    if (isAlarmId(id)) Canary.sync(ctx) // 🐤 1.67.0
  }

  /** Cancels a ring (and a timer's minute-before warning with it). */
  @Synchronized
  fun cancel(ctx: Context, id: String, src: String = "") {
    cancelOnly(ctx, id, src)
    if (!id.endsWith(":warn") && get(ctx, "$id:warn") != null) cancelOnly(ctx, "$id:warn")
  }

  @Synchronized
  fun cancelOnly(ctx: Context, id: String, src: String = "") {
    val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    am.cancel(firePendingIntent(ctx, id))
    val all = load(ctx)
    val was = all.optJSONObject(id)
    all.remove(id)
    store(ctx, all)
    if (isAlarmId(id)) Canary.sync(ctx) // 🐤 1.67.0
    if (was != null && isAlarmId(id)) log(ctx, "🗑 בוטל: " + label(was) + " (" + timeText(was.optLong("at", 0L)) + ")" + srcText(src))
  }

  /** An alarm clock's ring (or its snooze) – these are logged when set / cancelled. Timers and tasks are not. */
  fun isAlarmId(id: String) = id.startsWith("alarm:") && !id.endsWith(":warn")

  private fun srcText(src: String) = if (src.isNotEmpty()) " · $src" else ""

  /**
   * Called when an alarm fires. The next occurrence is registered BEFORE the ring is shown (1.49.2), so a
   * failure while showing can't end a repeating alarm.
   */
  fun fire(ctx: Context, id: String) {
    val shown = fireUpdate(ctx, id)
    if (isAlarmId(id)) Canary.sync(ctx) // 🐤 1.67.0: the next alarm clock gets its check
    if (shown == null) return
    try {
      when (shown.optString("kind")) {
        "timer" -> TimerRing.onFire(ctx, shown)
        "timerwarn" -> TimerRing.onWarn(ctx, shown)
        else -> AlarmNotifier.show(ctx, shown)
      }
    } catch (e: Exception) {
      log(ctx, "⚠️ שגיאה בהצגת הצלצול: " + (e.message ?: e.javaClass.simpleName))
      // 1.54.0: a safety net – an alarm clock rings in the simplest way rather than not at all
      if (shown.optString("kind") == "alarm") {
        try { AlarmNotifier.showWithSystemSound(ctx, shown) } catch (e2: Exception) {}
      }
    }
  }

  /**
   * The bookkeeping of a ring that fired; returns the ring to show (null = nothing to ring).
   * 1.54.0: when an alarm clock's details are missing (the phone woke the app but the ring isn't stored),
   * it rings anyway with a general title instead of staying silent.
   */
  @Synchronized
  private fun fireUpdate(ctx: Context, id: String): JSONObject? {
    val ring = get(ctx, id)
    if (ring == null) {
      if (!isAlarmId(id)) {
        log(ctx, "⚠️ התעורר בלי פרטי צלצול ($id)")
        return null
      }
      log(ctx, "⚠️ פרטי השעון חסרו – מצלצל בכל זאת")
      return JSONObject()
        .put("id", id)
        .put("kind", "alarm")
        .put("title", "⏰ שעון מעורר")
        .put("body", java.text.SimpleDateFormat("HH:mm", java.util.Locale.US).format(java.util.Date()))
        .put("durationMs", 10L * 60_000L)
        .put("snoozeMin", 5)
        .put("snoozeLeft", 3)
        .put("daysMask", 0)
        .put("at", System.currentTimeMillis())
    }
    val shown = JSONObject(ring.toString())
    log(ctx, "🔔 צלצל: " + label(ring))
    val daysMask = ring.optInt("daysMask", 0)
    if (daysMask != 0) {
      val next = computeNext(ring, System.currentTimeMillis() + 1000)
      val endAt = ring.optLong("endAt", 0L)
      if (endAt > 0 && next > endAt) {
        val all = load(ctx)
        all.remove(id)
        store(ctx, all)
      } else {
        ring.put("at", next)
        schedule(ctx, ring)
      }
    } else {
      val all = load(ctx)
      all.remove(id)
      store(ctx, all)
      // 1.50.1: a recurring task's reminder sets its next occurrence itself, checked off or not.
      if (!id.endsWith(":snooze")) nextTaskRing(ring, System.currentTimeMillis() + 1000)?.let { schedule(ctx, it) }
    }
    return shown
  }

  /**
   * The next occurrence of a recurring task's reminder after [after], from the list of following occurrences
   * the app gave it (taskQueue), or null when the list is used up / it isn't a recurring task.
   */
  fun nextTaskRing(ring: JSONObject, after: Long): JSONObject? {
    if (!isRepeatTask(ring)) return null
    val queue = ring.optJSONArray("taskQueue") ?: return null
    for (i in 0 until queue.length()) {
      val o = queue.optJSONObject(i) ?: continue
      val at = o.optLong("at", 0L)
      if (at <= after) continue
      val rest = org.json.JSONArray()
      for (j in i + 1 until queue.length()) rest.put(queue.get(j))
      return JSONObject(ring.toString()).apply {
        put("id", ring.optString("id").substringBefore(":snooze"))
        put("at", at)
        put("taskDue", o.optString("due"))
        put("taskNextAt", rest.optJSONObject(0)?.optLong("at", 0L) ?: 0L)
        put("taskQueue", rest)
      }
    }
    return null
  }

  private const val DONE_PREFS = "geo_alarm_task_done_v1"

  /** True when the ring is a recurring task's reminder (shows "✓ בוצע הפעם"). */
  fun isRepeatTask(ring: JSONObject): Boolean =
    ring.optString("taskId").isNotEmpty() && ring.optString("taskDue").isNotEmpty()

  /**
   * "✓ בוצע הפעם" from the notification / ring screen: remembered here until the app applies it
   * (takeDoneTasks), and the next occurrence's reminder is scheduled now, so it rings next time even
   * if the app isn't opened in between.
   */
  @Synchronized
  fun markTaskDone(ctx: Context, ring: JSONObject) {
    val taskId = ring.optString("taskId")
    val due = ring.optString("taskDue")
    if (taskId.isEmpty() || due.isEmpty()) return
    val prefs = prefs(ctx, DONE_PREFS)
    val arr = try { org.json.JSONArray(prefs.getString(KEY, "[]")) } catch (e: Exception) { org.json.JSONArray() }
    for (i in 0 until arr.length()) {
      val o = arr.optJSONObject(i) ?: continue
      if (o.optString("taskId") == taskId && o.optString("due") == due) return // pressed twice
    }
    arr.put(JSONObject().put("taskId", taskId).put("due", due).put("at", System.currentTimeMillis()))
    prefs.edit().putString(KEY, arr.toString()).commit()
    val baseId = ring.optString("id").substringBefore(":snooze")
    cancel(ctx, "$baseId:snooze")
    val nextAt = ring.optLong("taskNextAt", 0L)
    val already = get(ctx, baseId)
    if (already != null && already.optLong("at", 0L) > System.currentTimeMillis()) return // set when it rang (1.50.1)
    if (nextAt > System.currentTimeMillis()) {
      val c = Calendar.getInstance().apply { timeInMillis = nextAt }
      val next = JSONObject(ring.toString()).apply {
        put("id", baseId)
        put("at", nextAt)
        put("daysMask", 0)
        put("taskDue", ymd(c))
        put("taskNextAt", 0L)
      }
      schedule(ctx, next)
    }
  }

  /** Tasks marked "✓ בוצע הפעם" outside the app, as a JSON array; clears the list. */
  @Synchronized
  fun takeDoneTasks(ctx: Context): String {
    val prefs = prefs(ctx, DONE_PREFS)
    val raw = prefs.getString(KEY, "[]") ?: "[]"
    prefs.edit().remove(KEY).commit()
    return raw
  }

  /** Snooze the ring that is currently sounding. */
  @Synchronized
  fun snooze(ctx: Context, ring: JSONObject) {
    val snoozeMin = ring.optInt("snoozeMin", 0)
    if (snoozeMin <= 0) return
    val left = ring.optInt("snoozeLeft", -1)
    if (left == 0) return
    val baseId = ring.getString("id").substringBefore(":snooze")
    val snoozeRing = JSONObject(ring.toString()).apply {
      put("id", "$baseId:snooze")
      put("at", System.currentTimeMillis() + snoozeMin * 60_000L)
      put("daysMask", 0)
      put("snoozeLeft", if (left < 0) -1 else left - 1)
    }
    schedule(ctx, snoozeRing)
  }

  /**
   * After reboot / time change / app update – and since 1.49.2 on every app open: re-register everything.
   * A ring whose time passed more than a minute ago and is still stored never fired (the phone dropped it,
   * e.g. HONOR stopped the app): missed by under 10 minutes = ring shortly, otherwise a "⚠️ פספסת" notification
   * (one-time rings are removed, repeating ones move to their next time). Returns how many were missed.
   */
  @Synchronized
  fun rescheduleAll(ctx: Context, source: String = "boot"): Int {
    AppKills.check(ctx, source)
    val all = load(ctx)
    val now = System.currentTimeMillis()
    // 1.54.0: after a time / time-zone change a repeating ring keeps its hour on the clock (it kept the old
    // absolute time until the app was opened)
    val clockChanged = source == "android.intent.action.TIME_SET" || source == "android.intent.action.TIMEZONE_CHANGED"
    val it = all.keys()
    val toRemove = ArrayList<String>()
    val toSet = ArrayList<Pair<String, Long>>()
    val missed = ArrayList<JSONObject>()
    while (it.hasNext()) {
      val id = it.next()
      val ring = all.getJSONObject(id)
      var at = ring.getLong("at")
      val daysMask = ring.optInt("daysMask", 0)
      if (clockChanged && daysMask != 0 && at > now && !id.endsWith(":snooze")) {
        // same day on the calendar, the alarm's own hour (keeps a "skip once" the app worked out)
        val c = Calendar.getInstance().apply { timeInMillis = at }
        if (c.get(Calendar.HOUR_OF_DAY) != ring.optInt("hour") || c.get(Calendar.MINUTE) != ring.optInt("minute")) {
          c.set(Calendar.HOUR_OF_DAY, ring.optInt("hour"))
          c.set(Calendar.MINUTE, ring.optInt("minute"))
          c.set(Calendar.SECOND, 0)
          c.set(Calendar.MILLISECOND, 0)
          val fresh = if (c.timeInMillis > now) c.timeInMillis else computeNext(ring, now)
          log(ctx, "🌍 שינוי אזור זמן – " + label(ring) + " → " + timeText(fresh))
          at = fresh
          ring.put("at", at)
        }
      }
      if (at <= now && now - at < 60_000L && source == "app") {
        // Due right now – the system is about to deliver it; just make sure it is registered.
        toSet.add(Pair(id, at))
        continue
      }
      if (at <= now && ring.optString("kind") == "timerwarn") {
        toRemove.add(id) // a minute-before warning that passed – nothing to tell
        continue
      }
      if (at <= now) {
        if (now - at < 10 * 60_000L) {
          log(ctx, "⏰ הוחמץ ב-" + minutesAgo(now - at) + " – מצלצל עכשיו: " + label(ring))
          at = now + 5_000L
          ring.put("at", at)
        } else {
          missed.add(JSONObject(ring.toString()))
          log(ctx, "⚠️ הוחמץ: " + label(ring) + " (" + timeText(at) + ")")
          val nextTask = if (daysMask == 0) nextTaskRing(ring, now) else null
          if (nextTask != null) {
            all.put(id, nextTask)
            toSet.add(Pair(id, nextTask.getLong("at")))
            continue
          }
          if (daysMask != 0) {
            at = computeNext(ring, now)
            val endAt = ring.optLong("endAt", 0L)
            if (endAt > 0 && at > endAt) {
              toRemove.add(id)
              continue
            }
            ring.put("at", at)
          } else {
            toRemove.add(id)
            continue
          }
        }
      }
      toSet.add(Pair(id, at))
    }
    for (id in toRemove) all.remove(id)
    store(ctx, all)
    for ((id, at) in toSet) setAlarm(ctx, id, at)
    if (source != "android.intent.action.LOCKED_BOOT_COMPLETED") NightCheck.schedule(ctx) // 🌙 1.62.0
    Canary.sync(ctx) // 🐤 1.67.0
    if (source != "app") log(ctx, "🔄 נרשמו מחדש " + toSet.size + " (" + sourceText(source) + ")")
    for (ring in missed) {
      try { AlarmNotifier.showMissed(ctx, ring) } catch (e: Exception) {}
    }
    return missed.size
  }

  fun sourceText(source: String): String = when (source) {
    "android.intent.action.BOOT_COMPLETED", "android.intent.action.LOCKED_BOOT_COMPLETED" -> "הפעלת הטלפון"
    "android.intent.action.MY_PACKAGE_REPLACED" -> "עדכון האפליקציה"
    "android.intent.action.TIME_SET", "android.intent.action.TIMEZONE_CHANGED" -> "שינוי שעה"
    "app" -> "פתיחת האפליקציה"
    "set" -> "עדכון של שעון או תזכורת"
    "check" -> "בדיקה ברקע"
    "steps" -> "בדיקה ברקע – מד צעדים"
    "ride" -> "בדיקה ברקע – נסיעה"
    "ring" -> "בדיקה אחרי צלצול"
    "night" -> "בדיקת לילה"
    else -> source
  }

  // ---------- ring log (🔧 in settings) ----------

  private const val LOG_PREFS = "geo_alarm_ring_log_v1"
  private const val LOG_MAX = 120

  fun log(ctx: Context, text: String) {
    try {
      val prefs = prefs(ctx, LOG_PREFS)
      val arr = try { org.json.JSONArray(prefs.getString(KEY, "[]")) } catch (e: Exception) { org.json.JSONArray() }
      arr.put(timeText(System.currentTimeMillis()) + " · " + text)
      android.util.Log.i("RingLog", text) // 1.67.0: the automated tests read the log from logcat
      val out = org.json.JSONArray()
      for (i in maxOf(0, arr.length() - LOG_MAX) until arr.length()) out.put(arr.optString(i))
      prefs.edit().putString(KEY, out.toString()).apply()
    } catch (e: Exception) {
    }
  }

  fun readLog(ctx: Context): List<String> {
    val raw = try { prefs(ctx, LOG_PREFS).getString(KEY, "[]") ?: "[]" } catch (e: Exception) { "[]" }
    val arr = try { org.json.JSONArray(raw) } catch (e: Exception) { org.json.JSONArray() }
    val out = ArrayList<String>()
    for (i in arr.length() - 1 downTo 0) out.add(arr.optString(i))
    return out
  }

  fun label(ring: JSONObject): String {
    val t = ring.optString("title", "")
    val kind = ring.optString("kind", "")
    val name = if (t.isNotEmpty()) t else when (kind) { "alarm" -> "שעון מעורר"; "timer" -> "טיימר"; else -> "תזכורת" }
    return if (ring.optString("id").endsWith(":snooze")) "$name (נודניק)" else name
  }

  fun timeText(at: Long): String =
    java.text.SimpleDateFormat("dd/MM HH:mm", java.util.Locale.US).format(java.util.Date(at))

  private fun minutesAgo(ms: Long): String = "" + maxOf(1L, ms / 60_000L) + " דק'"

  /**
   * Future rings that Android doesn't know (id → time). A deleted ring has no PendingIntent any more;
   * and Android's own "next alarm" must be at or before our earliest ring – later or none means ours are gone.
   */
  private fun lost(ctx: Context, all: JSONObject, now: Long): List<Pair<String, Long>> {
    val out = ArrayList<Pair<String, Long>>()
    val future = ArrayList<Pair<String, Long>>()
    val it = all.keys()
    while (it.hasNext()) {
      val id = it.next()
      val at = all.getJSONObject(id).optLong("at", 0L)
      if (at <= now) continue
      future.add(Pair(id, at))
      val intent = Intent(ctx, RingReceiver::class.java).apply {
        action = ACTION_RING
        putExtra(EXTRA_RING_ID, id)
        data = android.net.Uri.parse("geoalarm://ring/" + android.net.Uri.encode(id))
      }
      val exists = PendingIntent.getBroadcast(
        ctx, id.hashCode(), intent, PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
      )
      if (exists == null) out.add(Pair(id, at))
    }
    if (future.isEmpty() || out.isNotEmpty() || !canExact(ctx)) return out
    val sysNext = try {
      (ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager).nextAlarmClock?.triggerTime ?: 0L
    } catch (e: Exception) { 0L }
    val earliest = future.minOf { it.second }
    return if (sysNext == 0L || sysNext > earliest + 1000L) future else out
  }

  /** 🧪 tests only (CiHook): Android "forgets" a ring the way a phone might – it stays stored. */
  @Synchronized
  fun forgetForTest(ctx: Context, id: String): Boolean {
    if (get(ctx, id) == null) return false
    val pi = firePendingIntent(ctx, id)
    (ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager).cancel(pi)
    pi.cancel()
    return true
  }

  /** 1.66.0: how many future rings Android doesn't know right now. Changes nothing. */
  @Synchronized

  fun unregistered(ctx: Context): Int = lost(ctx, load(ctx), System.currentTimeMillis()).size

  /**
   * 1.54.0: a quick check whenever the app wakes in the background (steps every ~15 min, a ring, a ride):
   * every future ring must still be registered with Android. One that isn't (the phone dropped it) is set
   * again and logged; a ring whose time passed without ringing goes through rescheduleAll (missed notice).
   */
  @Synchronized
  fun ensureRegistered(ctx: Context, source: String): Int {
    return try {
      AppKills.check(ctx, source, true)
      val all = load(ctx)
      val now = System.currentTimeMillis()
      val it = all.keys()
      while (it.hasNext()) {
        val at = all.getJSONObject(it.next()).optLong("at", 0L)
        if (at in 1L until now - 90_000L) {
          rescheduleAll(ctx, "check")
          return -1
        }
      }
      val lost = lost(ctx, all, now)
      for ((id, at) in lost) setAlarm(ctx, id, at)
      if (lost.isNotEmpty()) log(ctx, "🩹 " + lost.size + " צלצולים לא היו רשומים – נרשמו מחדש (" + sourceText(source) + ")")
      lost.size
    } catch (e: Exception) {
      0
    }
  }

  /** 🌙 The next alarm clock ring (not a timer / task / test) before [until], or null. */
  @Synchronized
  fun nextAlarmClock(ctx: Context, until: Long): JSONObject? {
    val all = load(ctx)
    val now = System.currentTimeMillis()
    var best: JSONObject? = null
    val it = all.keys()
    while (it.hasNext()) {
      val id = it.next()
      if (!isAlarmId(id) || id.contains("__test")) continue
      val r = all.getJSONObject(id)
      val at = r.optLong("at", 0L)
      if (at <= now || at > until) continue
      if (best == null || at < best.optLong("at")) best = r
    }
    return best
  }

  /** Can the app set exact alarms (Android 12+ "alarms & reminders")? */
  fun canExact(ctx: Context): Boolean {
    if (android.os.Build.VERSION.SDK_INT < 31) return true
    val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    return am.canScheduleExactAlarms()
  }

  /** For the 🔧 screen: exact-alarm permission, how many rings are registered, the next one, the log. */
  fun status(ctx: Context): JSONObject {
    val all = load(ctx)
    var nextAt = 0L
    var nextLabel = ""
    val it = all.keys()
    while (it.hasNext()) {
      val ring = all.getJSONObject(it.next())
      val at = ring.optLong("at", 0L)
      if (at > 0 && (nextAt == 0L || at < nextAt)) {
        nextAt = at
        nextLabel = label(ring)
      }
    }
    val sysNext = try {
      (ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager).nextAlarmClock?.triggerTime ?: 0L
    } catch (e: Exception) { 0L }
    val log = org.json.JSONArray()
    for (l in readLog(ctx)) log.put(l)
    return JSONObject()
      .put("exact", canExact(ctx))
      .put("count", all.length())
      .put("nextAt", nextAt)
      .put("nextLabel", nextLabel)
      .put("systemNextAt", sysNext)
      .put("log", log)
  }
}

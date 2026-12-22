package expo.modules.geoalarm

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject

object AlarmNotifier {
  const val NOTIFICATION_ID = 46021
  const val EXTRA_RING = "geo_alarm_ring_json"
  const val ACTION_STOP = "expo.modules.geoalarm.STOP"
  const val ACTION_SNOOZE = "expo.modules.geoalarm.SNOOZE"
  const val ACTION_TASK_DONE = "expo.modules.geoalarm.TASK_DONE"
  const val DEFAULT_DURATION_MS = 3L * 60L * 1000L

  fun defaultSoundUri(): Uri {
    return RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
      ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
      ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
  }

  fun soundUri(ring: JSONObject): Uri {
    val s = ring.optString("sound", "")
    return if (s.isNotBlank()) Uri.parse(s) else defaultSoundUri()
  }

  /** A notification channel's sound cannot change, so there is one channel per sound. */
  private fun ensureChannel(context: Context, sound: Uri): String {
    // ring3_ (1.36.1): no vibration on the channel – the app vibrates itself (see startVibration)
    val id = "ring3_" + Integer.toHexString(sound.toString().hashCode())
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return id
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (manager.getNotificationChannel(id) != null) return id
    removeOldChannels(context)
    val channel = NotificationChannel(id, "צלצולים", NotificationManager.IMPORTANCE_HIGH)
    channel.setShowBadge(false)
    channel.description = "שעון מעורר, טיימר, תזכורות והתראות מיקום"
    val attrs = AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_ALARM)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .build()
    channel.setSound(sound, attrs)
    channel.enableVibration(false)
    channel.vibrationPattern = null
    channel.setBypassDnd(true)
    channel.lockscreenVisibility = NotificationCompat.VISIBILITY_PUBLIC
    manager.createNotificationChannel(channel)
    return id
  }

  fun maxAlarmVolume(context: Context) {
    try {
      val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
      val max = audio.getStreamMaxVolume(AudioManager.STREAM_ALARM)
      audio.setStreamVolume(AudioManager.STREAM_ALARM, max, 0)
    } catch (e: Exception) {
      // Some devices block volume changes (e.g. Do Not Disturb). The alarm still rings.
    }
  }

  private fun pendingFlags(): Int = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

  fun canSnooze(ring: JSONObject): Boolean {
    val min = ring.optInt("snoozeMin", 0)
    val left = ring.optInt("snoozeLeft", -1)
    return min > 0 && left != 0
  }

  fun showSimple(context: Context, title: String, body: String, kind: String, sound: String?, durationMs: Long) {
    val ring = JSONObject().apply {
      put("id", "instant")
      put("title", title)
      put("body", body)
      put("kind", kind)
      put("sound", sound ?: "")
      put("durationMs", durationMs)
      put("snoozeMin", 0)
    }
    show(context, ring)
  }

  private const val SILENT_CHANNEL = "reminders_silent_v2"

  /** Channels from before 1.10.3 showed a number on the app icon; a channel's badge setting can't change, so they are replaced. */
  fun removeOldChannels(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    try {
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      for (ch in manager.notificationChannels) {
        val id = ch.id
        if (id.startsWith("ring_") || id.startsWith("ring2_") || id == "timer_beep_v1" ||
          id == "reminders_silent_v1" || id == "morning" ||
          id.endsWith(":avi-precise-location-task")) {
          try {
            manager.deleteNotificationChannel(id)
          } catch (e: Exception) {
            // e.g. still used by a running foreground service – removed on a later start
          }
        }
      }
    } catch (e: Exception) {
    }
  }

  /**
   * The background-location service (expo-location) must show a notification. Its channel id is
   * "<package>:<task>"; creating it first as IMPORTANCE_MIN without a badge keeps it out of the
   * status bar and off the app icon (only a collapsed line at the bottom of the shade).
   */
  fun quietTrackingChannel(context: Context, taskName: String) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    try {
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val id = context.packageName + ":" + taskName
      val ch = NotificationChannel(id, "מעקב מיקום ברקע", NotificationManager.IMPORTANCE_MIN)
      ch.description = "התראה שקטה שאנדרואיד מחייב בזמן מעקב מיקום מדויק"
      ch.setShowBadge(false)
      ch.setSound(null, null)
      ch.enableVibration(false)
      // For an existing channel this can only lower the importance, which is what we want.
      manager.createNotificationChannel(ch)
    } catch (e: Exception) {
    }
  }
  private const val SILENT_BASE_ID = 47000

  private fun silentId(ring: JSONObject) = SILENT_BASE_ID + (ring.optString("id").substringBefore(":snooze").hashCode() and 0xFFF)

  fun cancelSilent(context: Context, ring: JSONObject) {
    NotificationManagerCompat.from(context).cancel(silentId(ring))
  }

  /** "✓ בוצע הפעם" on a recurring task's reminder (1.29.3). */
  private fun taskDonePi(context: Context, json: String): PendingIntent {
    val i = Intent(context, AlarmStopReceiver::class.java).apply {
      action = ACTION_TASK_DONE
      putExtra(EXTRA_RING, json)
    }
    return PendingIntent.getBroadcast(context, 5000 + (json.hashCode() and 0xFFF), i, pendingFlags())
  }

  /** Ordinary (non-ringing) reminder notification. */
  private fun showSilent(context: Context, ring: JSONObject) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (manager.getNotificationChannel(SILENT_CHANNEL) == null) {
        manager.createNotificationChannel(
          NotificationChannel(SILENT_CHANNEL, "תזכורות", NotificationManager.IMPORTANCE_DEFAULT).apply {
            setShowBadge(false)
          }
        )
      }
    }
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: Intent()
    val pi = PendingIntent.getActivity(context, 9, launch, pendingFlags())
    val b = NotificationCompat.Builder(context, SILENT_CHANNEL)
      .setSmallIcon(context.applicationInfo.icon)
      .setContentTitle(ring.optString("title", "תזכורת"))
      .setContentText(ring.optString("body", ""))
      .setStyle(NotificationCompat.BigTextStyle().bigText(ring.optString("body", "")))
      .setContentIntent(pi)
      .setAutoCancel(true)
    if (RingScheduler.isRepeatTask(ring)) b.addAction(0, "✓ בוצע הפעם", taskDonePi(context, ring.toString()))
    val notification = b.build()
    try {
      NotificationManagerCompat.from(context).notify(silentId(ring), notification)
    } catch (e: SecurityException) {
    }
  }

  private const val MISSED_CHANNEL = "missed_rings_v1"
  private const val MISSED_BASE_ID = 48000

  /** "⚠️ פספסת שעון" – a ring that the phone dropped and never fired (1.49.2). */
  fun showMissed(context: Context, ring: JSONObject, unanswered: Boolean = false) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (manager.getNotificationChannel(MISSED_CHANNEL) == null) {
        manager.createNotificationChannel(
          NotificationChannel(MISSED_CHANNEL, "צלצולים שהוחמצו", NotificationManager.IMPORTANCE_HIGH).apply {
            setShowBadge(false)
          }
        )
      }
    }
    val kind = ring.optString("kind", "")
    val at = ring.optLong("at", 0L)
    val what: String
    val text: String
    if (unanswered) {
      // 1.54.0: it rang, nobody stopped it
      what = if (kind == "alarm") "לא עצרת את השעון" else "לא ענית לתזכורת"
      text = RingScheduler.label(ring) + " – צלצל ב-" + RingScheduler.timeText(at) + " ולא נעצר."
    } else {
      what = when (kind) { "alarm" -> "שעון מעורר לא צלצל"; "timer" -> "טיימר לא צלצל"; else -> "תזכורת לא צלצלה" }
      text = RingScheduler.label(ring) + " – היה אמור לצלצל ב-" + RingScheduler.timeText(at) +
        ". כנראה הטלפון עצר את האפליקציה. כדאי לבדוק בהגדרות ⚙️ את \"ניהול הפעלת אפליקציות\"."
    }
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: Intent()
    val pi = PendingIntent.getActivity(context, 10, launch, pendingFlags())
    val nb = NotificationCompat.Builder(context, MISSED_CHANNEL)
      .setSmallIcon(context.applicationInfo.icon)
      .setContentTitle((if (unanswered) "⏰ " else "⚠️ ") + what)
      .setContentText(text)
      .setStyle(NotificationCompat.BigTextStyle().bigText(text))
      .setContentIntent(pi)
      .setAutoCancel(true)
    if (unanswered && RingScheduler.isRepeatTask(ring)) nb.addAction(0, "✓ בוצע הפעם", taskDonePi(context, ring.toString()))
    val n = nb.build()
    try {
      NotificationManagerCompat.from(context)
        .notify(MISSED_BASE_ID + (ring.optString("id").substringBefore(":snooze").hashCode() and 0xFFF), n)
    } catch (e: SecurityException) {
    }
  }

  fun cancelMissed(context: Context, ring: JSONObject) {
    try {
      NotificationManagerCompat.from(context)
        .cancel(MISSED_BASE_ID + (ring.optString("id").substringBefore(":snooze").hashCode() and 0xFFF))
    } catch (e: Exception) {}
  }

  private const val TIMER_CHANNEL = "timer_beep_v2"
  const val TIMER_BEEP_MS = 60L * 1000L

  /**
   * Countdown timer finished (1.27.0): a timer beep, not the alarm screen. A heads-up notification
   * with "עצור" whose own sound (a short beep loop, res/raw/timer_beep) repeats (FLAG_INSISTENT) for
   * up to a minute. The system plays it, so it keeps beeping even if the app's process is gone.
   */
  fun showLegacy(context: Context, ring: JSONObject) {
    val resId = context.resources.getIdentifier("timer_beep", "raw", context.packageName)
    val sound = if (resId != 0) Uri.parse("android.resource://" + context.packageName + "/" + resId)
      else (RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION) ?: defaultSoundUri())
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (manager.getNotificationChannel(TIMER_CHANNEL) == null) {
        val ch = NotificationChannel(TIMER_CHANNEL, "טיימר", NotificationManager.IMPORTANCE_HIGH)
        ch.setShowBadge(false)
        ch.description = "צפצוף כשהספירה לאחור מסתיימת"
        ch.setSound(sound, AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_ALARM)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
          .build())
        ch.enableVibration(false)
        ch.vibrationPattern = null
        ch.setBypassDnd(true)
        ch.lockscreenVisibility = NotificationCompat.VISIBILITY_PUBLIC
        manager.createNotificationChannel(ch)
      }
    }
    // audible but not startling: at least half of the alarm volume
    try {
      val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
      val max = audio.getStreamMaxVolume(AudioManager.STREAM_ALARM)
      audio.setStreamVolume(AudioManager.STREAM_ALARM, max, 0)
    } catch (e: Exception) {
    }
    val json = ring.toString()
    val stopIntent = Intent(context, AlarmStopReceiver::class.java).apply {
      action = ACTION_STOP
      putExtra(EXTRA_RING, json)
    }
    val stopPi = PendingIntent.getBroadcast(context, 2, stopIntent, pendingFlags())
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: Intent()
    val openPi = PendingIntent.getActivity(context, 9, launch, pendingFlags())
    val builder = NotificationCompat.Builder(context, TIMER_CHANNEL)
      .setSmallIcon(context.applicationInfo.icon)
      .setContentTitle("⏱️ " + ring.optString("title", "הטיימר הסתיים"))
      .setContentText(ring.optString("body", ""))
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setContentIntent(openPi)
      .setDeleteIntent(stopPi)
      .setOngoing(true)
      .setAutoCancel(false)
      .setTimeoutAfter(TIMER_BEEP_MS)
      .setSound(sound, AudioManager.STREAM_ALARM)
      .setVibrate(null)
      .addAction(0, "עצור", stopPi)
    val notification = builder.build()
    notification.flags = notification.flags or Notification.FLAG_INSISTENT
    try {
      NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, notification)
      startVibration(context, longArrayOf(300, 200, 300, 700), TIMER_BEEP_MS)
    } catch (e: SecurityException) {
    }
  }

  fun show(context: Context, ring: JSONObject) {
    if (ring.optBoolean("silent", false)) {
      showSilent(context, ring)
      return
    }
    if (ring.optString("kind") == "timer") {
      // 1.53.0: the app plays the timer's sound itself (TimerRing); showLegacy is only the fallback
      TimerRing.onFire(context, ring)
      return
    }
    val durationMs = ring.optLong("durationMs", DEFAULT_DURATION_MS).let { if (it <= 0) DEFAULT_DURATION_MS else it }
    ring.put("durationMs", durationMs)
    maxAlarmVolume(context)
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) {
      RingScheduler.log(context, "⚠️ ההתראות של האפליקציה כבויות – מצלצל בלי מסך: " + RingScheduler.label(ring))
    }
    // 1.54.0: the app plays the sound itself (AlarmRingService), like the timer since 1.53.0 and like
    // Google's clock – it doesn't depend on the notification's sound, which the phone can mute.
    if (AlarmRing.start(context, ring)) return
    showWithSystemSound(context, ring)
  }

  /** Notification id of one ring – each ring has its own (1.54.0), so two rings don't replace each other. */
  fun ringNotifId(ring: JSONObject): Int = 46100 + (AlarmRing.key(ring).hashCode() and 0x3FF)

  private const val QUIET_RING_CHANNEL = "ring_quiet_v1"

  /** The ring's notification when the app plays the sound: high importance (full screen), no sound of its own. */
  fun quietRingChannel(context: Context): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return QUIET_RING_CHANNEL
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (manager.getNotificationChannel(QUIET_RING_CHANNEL) == null) {
      val ch = NotificationChannel(QUIET_RING_CHANNEL, "שעון מעורר ותזכורות (מסך)", NotificationManager.IMPORTANCE_HIGH)
      ch.setShowBadge(false)
      ch.description = "המסך של שעון מעורר ותזכורת. הצליל מושמע על ידי האפליקציה."
      ch.setSound(null, null)
      ch.enableVibration(false)
      ch.vibrationPattern = null
      ch.lockscreenVisibility = NotificationCompat.VISIBILITY_PUBLIC
      manager.createNotificationChannel(ch)
    }
    return QUIET_RING_CHANNEL
  }

  /**
   * 1.64.0: while the phone is unlocked and in use Android shows a full-screen alarm only as a notification
   * at the top. With "display over other apps" the app may open the alarm screen itself – alarm clocks only.
   */
  fun openScreenIfInUse(context: Context, ring: JSONObject) {
    try {
      if (ring.optString("kind") != "alarm" && ring.optString("kind") != "transit") return
      if (Build.VERSION.SDK_INT >= 23 && !android.provider.Settings.canDrawOverlays(context)) return
      val pm = context.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager
      val km = context.getSystemService(Context.KEYGUARD_SERVICE) as android.app.KeyguardManager
      if (!pm.isInteractive || km.isKeyguardLocked) return // locked / screen off: the full-screen notice opens it
      context.startActivity(Intent(context, AlarmActivity::class.java).apply {
        putExtra(EXTRA_RING, ring.toString())
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION)
      })
    } catch (e: Exception) {
      RingScheduler.log(context, "⚠️ לא הצלחתי לפתוח את המסך הגדול (" + e.javaClass.simpleName + ")")
    }
  }

  /**
   * The ring's notification: full screen, stop / snooze / "✓ בוצע הפעם". Every ring has its own id and
   * request codes, so the buttons of one ring never act on another.
   */
  fun buildRingNotification(context: Context, ring: JSONObject, channelId: String, sound: Uri?): Notification {
    val title = ring.optString("title", "שעון מעורר")
    val body = ring.optString("body", "")
    val json = ring.toString()
    val base = ringNotifId(ring) * 8

    val activityIntent = Intent(context, AlarmActivity::class.java).apply {
      putExtra(EXTRA_RING, json)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION)
    }
    val fullScreenPi = PendingIntent.getActivity(context, base + 1, activityIntent, pendingFlags())

    val stopIntent = Intent(context, AlarmStopReceiver::class.java).apply {
      action = ACTION_STOP
      putExtra(EXTRA_RING, json)
    }
    val stopPi = PendingIntent.getBroadcast(context, base + 2, stopIntent, pendingFlags())

    val builder = NotificationCompat.Builder(context, channelId)
      .setSmallIcon(context.applicationInfo.icon)
      .setContentTitle(title)
      .setContentText(body)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setFullScreenIntent(fullScreenPi, true)
      .setContentIntent(fullScreenPi)
      .setOngoing(true)
      .setAutoCancel(false)
      .setVibrate(null)
    if (sound != null) {
      builder.setSound(sound, AudioManager.STREAM_ALARM).setTimeoutAfter(ring.optLong("durationMs", DEFAULT_DURATION_MS))
    } else {
      builder.setSilent(true)
    }

    // An alarm with a wake-up challenge is stopped only on its screen (tapping the notification opens it).
    val challenge = ring.optString("kind") == "alarm" && ring.optString("challenge", "none") != "none"
    if (challenge) builder.addAction(0, "פתח כדי לעצור", fullScreenPi) else builder.addAction(0, "עצור", stopPi)
    if (RingScheduler.isRepeatTask(ring)) builder.addAction(0, "✓ בוצע הפעם", taskDonePi(context, json))

    if (canSnooze(ring)) {
      val snoozeIntent = Intent(context, AlarmStopReceiver::class.java).apply {
        action = ACTION_SNOOZE
        putExtra(EXTRA_RING, json)
      }
      val snoozePi = PendingIntent.getBroadcast(context, base + 4, snoozeIntent, pendingFlags())
      builder.addAction(0, "נודניק " + ring.optInt("snoozeMin") + " דק'", snoozePi)
    }
    val notification = builder.build()
    if (sound != null) notification.flags = notification.flags or Notification.FLAG_INSISTENT
    return notification
  }

  /**
   * The way rings worked until 1.53: the notification's own sound, played by the system. Now only a fallback
   * for when the app's ring service can't start.
   */
  fun showWithSystemSound(context: Context, ring: JSONObject) {
    val sound = soundUri(ring)
    val channelId = ensureChannel(context, sound)
    val durationMs = ring.optLong("durationMs", DEFAULT_DURATION_MS).let { if (it <= 0) DEFAULT_DURATION_MS else it }
    ring.put("durationMs", durationMs)
    val notification = buildRingNotification(context, ring, channelId, sound)
    try {
      NotificationManagerCompat.from(context).notify(ringNotifId(ring), notification)
      startVibration(context, longArrayOf(800, 600), durationMs)
    } catch (e: SecurityException) {
      RingScheduler.log(context, "⚠️ ההתראות כבויות – הצלצול לא הוצג: " + RingScheduler.label(ring))
    }
  }

  /** Stops everything that rings: every alarm / reminder and the timer. */
  fun stop(context: Context) {
    TimerRing.stop(context)
    AlarmRingService.stopAll()
    NotificationManagerCompat.from(context).cancel(NOTIFICATION_ID)
    stopVibration(context)
    // Once more a moment later, in case the system was mid-pattern when the notification was removed.
    val app = context.applicationContext
    android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ stopVibration(app) }, 600L)
  }

  /** The timer's ring only (alarms / reminders ringing at the same time go on). */
  fun stopTimer(context: Context) {
    TimerRing.stop(context)
    NotificationManagerCompat.from(context).cancel(NOTIFICATION_ID)
    if (!AlarmRingService.isRinging()) stopVibration(context)
  }

  /** 1.54.0: stops one ring only (its notification's / screen's "עצור"); others go on ringing. */
  fun stopOne(context: Context, ring: JSONObject?) {
    if (ring == null) {
      stop(context)
      return
    }
    if (ring.optString("kind") == "timer") {
      stopTimer(context)
      return
    }
    val key = AlarmRing.key(ring)
    AlarmRingService.stopRing(key)
    NotificationManagerCompat.from(context).cancel(ringNotifId(ring))
    if (!AlarmRingService.isRinging()) {
      NotificationManagerCompat.from(context).cancel(NOTIFICATION_ID)
      stopVibration(context)
      val app = context.applicationContext
      android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({
        if (!AlarmRingService.isRinging()) stopVibration(app)
      }, 600L)
    }
  }

  /**
   * The ringing vibration (1.36.1). Until 1.36.0 it came from the notification channel, so the system
   * played it and on some phones it went on after the notification was removed – even after a force
   * stop, since an app can't cancel the system's vibration (the 1.20.5 cancel didn't help).
   * Now the channels don't vibrate and the app vibrates itself:
   *  - one Vibrator instance (application context) both starts and cancels it – Android only lets
   *    the same caller cancel a vibration;
   *  - the pattern is finite (the ring's length), so it ends by itself even if stop is never called;
   *  - it belongs to the app's process, so a force stop ends it too.
   * [on, off] is repeated until [totalMs].
   */
  @Volatile private var vibrator: android.os.Vibrator? = null

  private fun appVibrator(context: Context): android.os.Vibrator? {
    vibrator?.let { return it }
    val app = context.applicationContext
    val v = try {
      if (Build.VERSION.SDK_INT >= 31) {
        (app.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? android.os.VibratorManager)?.defaultVibrator
      } else {
        @Suppress("DEPRECATION")
        app.getSystemService(Context.VIBRATOR_SERVICE) as? android.os.Vibrator
      }
    } catch (e: Exception) {
      null
    }
    vibrator = v
    return v
  }

  fun startVibration(context: Context, onOff: LongArray, totalMs: Long) {
    try {
      val v = appVibrator(context) ?: return
      if (!v.hasVibrator()) return
      v.cancel()
      val parts = ArrayList<Long>()
      parts.add(0L)
      var t = 0L
      val cycle = onOff[0] + onOff[1]
      while (t + cycle <= totalMs) {
        parts.add(onOff[0]); parts.add(onOff[1])
        t += cycle
      }
      if (parts.size < 3) return
      val pattern = parts.toLongArray()
      if (Build.VERSION.SDK_INT >= 33) {
        v.vibrate(
          android.os.VibrationEffect.createWaveform(pattern, -1),
          android.os.VibrationAttributes.Builder().setUsage(android.os.VibrationAttributes.USAGE_ALARM).build()
        )
      } else if (Build.VERSION.SDK_INT >= 26) {
        @Suppress("DEPRECATION")
        v.vibrate(
          android.os.VibrationEffect.createWaveform(pattern, -1),
          AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build()
        )
      } else {
        @Suppress("DEPRECATION")
        v.vibrate(pattern, -1)
      }
    } catch (e: Exception) {
    }
  }

  fun stopVibration(context: Context) {
    try {
      appVibrator(context)?.cancel()
    } catch (e: Exception) {
    }
  }

  fun canUseFullScreenIntent(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < 34) return true
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    return manager.canUseFullScreenIntent()
  }
}

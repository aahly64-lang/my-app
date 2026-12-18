package expo.modules.geoalarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Re-registers every ring after a restart, an app update or a time change.
 * 1.54.0: direct-boot aware – LOCKED_BOOT_COMPLETED arrives right after a restart, before the phone is
 * unlocked (a night-time system update), and the rings are in device-protected storage, so the morning
 * alarm is registered again without waiting for the first unlock.
 */
class BootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val action = intent.action ?: "boot"
    try {
      RingScheduler.rescheduleAll(context, action)
    } catch (e: Exception) {
      // Never crash on boot.
    }
    if (action == Intent.ACTION_LOCKED_BOOT_COMPLETED) return // the rest needs the phone unlocked
    try {
      StepCounter.onBoot(context)
    } catch (e: Exception) {
    }
  }
}

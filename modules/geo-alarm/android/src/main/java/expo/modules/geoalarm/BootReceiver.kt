package expo.modules.geoalarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class BootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    try {
      RingScheduler.rescheduleAll(context, intent.action ?: "boot")
    } catch (e: Exception) {
      // Never crash on boot.
    }
    try {
      StepCounter.onBoot(context)
    } catch (e: Exception) {
    }
  }
}

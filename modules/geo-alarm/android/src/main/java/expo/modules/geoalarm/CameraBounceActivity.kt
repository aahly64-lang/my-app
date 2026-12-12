package expo.modules.geoalarm

import android.app.Activity
import android.os.Bundle
import android.os.Handler
import android.os.Looper

/**
 * 1.44.5: the AI coach camera started only after Avi left the app and came back.
 * This blank screen does that "leave and come back" for him once: it opens over the app
 * (so the app is paused and stopped, as when going home) and closes itself half a second later.
 */
class CameraBounceActivity : Activity() {
  private val main = Handler(Looper.getMainLooper())
  private val done = Runnable {
    finish()
    @Suppress("DEPRECATION")
    overridePendingTransition(0, 0)
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    @Suppress("DEPRECATION")
    overridePendingTransition(0, 0)
  }

  override fun onResume() {
    super.onResume()
    main.removeCallbacks(done)
    main.postDelayed(done, 500)
  }

  override fun onDestroy() {
    main.removeCallbacks(done)
    super.onDestroy()
  }
}

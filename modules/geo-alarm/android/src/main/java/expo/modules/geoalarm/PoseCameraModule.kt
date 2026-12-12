package expo.modules.geoalarm

import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * AI coach (1.44.0): live camera + on-device body pose (MediaPipe Pose Landmarker).
 * Everything runs on the phone: no frames or landmarks leave the device, nothing is recorded.
 */
class PoseCameraModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PoseCamera")

    // prepare the model and the camera in the background when the coach tab opens (1.44.1)
    Function("warmup") {
      appContext.reactContext?.let { PoseEngine.warmup(it) }
      Unit
    }
    Function("release") {
      PoseEngine.release()
      Unit
    }

    // 1.45.0: analyse a video from the gallery (runs on its own thread; progress 0..1 as events)
    Events("onVideoProgress")
    AsyncFunction("analyzeVideo") { uri: String, fps: Double, maxSec: Double, promise: Promise ->
      val ctx = appContext.reactContext
      if (ctx == null) {
        promise.reject("ERR_VIDEO", "no context", null)
        return@AsyncFunction
      }
      Thread {
        try {
          val json = VideoPose.analyze(ctx, uri, fps, maxSec) { p -> sendEvent("onVideoProgress", mapOf("p" to p)) }
          promise.resolve(json)
        } catch (e: Throwable) {
          promise.reject("ERR_VIDEO", e.message ?: "video", e)
        }
      }.start()
    }
    Function("cancelVideo") {
      VideoPose.cancel = true
      Unit
    }

    View(PoseCameraView::class) {
      Events("onPose", "onStatus")
      // camera + model run only while active (the screen is open and not paused by the app)
      Prop("active") { view: PoseCameraView, on: Boolean -> view.setActive(on) }
      // front camera (default) = the user sees the screen while exercising
      Prop("front") { view: PoseCameraView, on: Boolean -> view.setFront(on) }
      // skeleton color (theme accent) and the color of joints with a problem
      Prop("color") { view: PoseCameraView, hex: String -> view.overlay.setColor(hex) }
      // [{"i":13,"t":"92°","bad":false}, …] – text drawn next to a landmark
      Prop("labels") { view: PoseCameraView, json: String -> view.overlay.setLabels(json) }
      // landmark indices to draw in the warning color
      Prop("bad") { view: PoseCameraView, list: List<Int> -> view.overlay.setBad(list) }
    }
  }
}

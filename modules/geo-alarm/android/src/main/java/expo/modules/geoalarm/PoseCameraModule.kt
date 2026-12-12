package expo.modules.geoalarm

import expo.modules.kotlin.modules.Module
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

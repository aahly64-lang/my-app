package expo.modules.geoalarm

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Matrix
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.core.Delegate
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarker
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * AI coach (1.45.0): body landmarks of a video from the gallery, frame by frame, on the phone.
 * The frames are read with MediaMetadataRetriever (no decoding pipeline of our own) and analysed by the
 * same MediaPipe model in VIDEO mode on the CPU. Nothing is copied or uploaded.
 * Returns JSON: {w, h, rot, durMs, t:[ms…], lm:[33×4 per frame, empty frame = []]}.
 */
object VideoPose {
  @Volatile var cancel = false

  fun analyze(ctx: Context, uri: String, fps: Double, maxSec: Double, progress: (Double) -> Unit): String {
    cancel = false
    val r = MediaMetadataRetriever()
    var lm: PoseLandmarker? = null
    try {
      r.setDataSource(ctx, Uri.parse(uri))
      val durMs = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
      val rot = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
      val vw = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
      val vh = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
      if (durMs <= 0) throw IllegalStateException("not a video")
      val endMs = minOf(durMs, (maxSec * 1000).toLong())
      val step = maxOf(40L, (1000.0 / fps).toLong())

      val bytes = ctx.assets.open("pose_landmarker_full.task").use { it.readBytes() }
      val buf = ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder())
      buf.put(bytes)
      buf.rewind()
      val opts = PoseLandmarker.PoseLandmarkerOptions.builder()
        .setBaseOptions(BaseOptions.builder().setModelAssetBuffer(buf).setDelegate(Delegate.CPU).build())
        .setRunningMode(RunningMode.VIDEO)
        .setNumPoses(1)
        .setMinPoseDetectionConfidence(0.5f)
        .setMinPosePresenceConfidence(0.5f)
        .setMinTrackingConfidence(0.5f)
        .build()
      val landmarker = PoseLandmarker.createFromOptions(ctx, opts)
      lm = landmarker

      val out = StringBuilder()
      val times = StringBuilder()
      var w = 0
      var h = 0
      var t = 0L
      var n = 0
      out.append('[')
      times.append('[')
      while (t <= endMs && !cancel) {
        var bmp: Bitmap? = try {
          if (Build.VERSION.SDK_INT >= 27) r.getScaledFrameAtTime(t * 1000, MediaMetadataRetriever.OPTION_CLOSEST, 640, 640)
          else r.getFrameAtTime(t * 1000, MediaMetadataRetriever.OPTION_CLOSEST)
        } catch (e: Exception) {
          null
        }
        if (bmp != null) {
          // some phones return frames not turned by the video's rotation: turn them here
          if (rot % 180 != 0 && vw > 0 && vh > 0 && (bmp.width > bmp.height) == (vw > vh)) {
            val m = Matrix()
            m.postRotate(rot.toFloat())
            bmp = Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, m, true)
          }
          if (bmp!!.config != Bitmap.Config.ARGB_8888) bmp = bmp.copy(Bitmap.Config.ARGB_8888, false)
          val b = bmp!!
          w = b.width
          h = b.height
          val res = landmarker.detectForVideo(BitmapImageBuilder(b).build(), t)
          if (n > 0) {
            out.append(',')
            times.append(',')
          }
          times.append(t)
          val pose = res.landmarks().firstOrNull()
          out.append('[')
          if (pose != null && pose.size >= 33) {
            for (i in 0 until 33) {
              val p = pose[i]
              if (i > 0) out.append(',')
              out.append(Math.round(p.x() * w * 10) / 10.0).append(',')
              out.append(Math.round(p.y() * h * 10) / 10.0).append(',')
              out.append(Math.round(p.z() * w * 10) / 10.0).append(',')
              out.append(Math.round((p.visibility().orElse(0f)) * 100) / 100.0)
            }
          }
          out.append(']')
          n++
        }
        if (n % 8 == 0) progress(t.toDouble() / endMs)
        t += step
      }
      out.append(']')
      times.append(']')
      return "{\"w\":$w,\"h\":$h,\"rot\":$rot,\"durMs\":$endMs,\"cancelled\":$cancel,\"t\":$times,\"lm\":$out}"
    } finally {
      try {
        r.release()
      } catch (e: Exception) {
      }
      try {
        lm?.close()
      } catch (e: Exception) {
      }
    }
  }
}

package expo.modules.geoalarm

import android.content.Context
import android.os.SystemClock
import androidx.camera.lifecycle.ProcessCameraProvider
import com.google.mediapipe.framework.image.MPImage
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.core.Delegate
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarker
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarkerResult
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Executors

/**
 * The body-pose model, shared by the camera screens (1.44.1).
 * It is prepared in the background when the coach tab opens (warmup), so the live camera
 * doesn't wait for the 9 MB model and the GPU setup, and it stays ready between sets.
 */
object PoseEngine {
  private const val PREFS = "geo_alarm_pose_v1"
  private val worker = Executors.newSingleThreadExecutor()
  private val lock = Any()
  private val buffers = HashMap<String, ByteBuffer>()

  @Volatile var lm: PoseLandmarker? = null
    private set
  @Volatile var model = ""
    private set
  @Volatile var delegate = "GPU"
    private set
  @Volatile var loadMs = 0L // reading the model file
    private set
  @Volatile var createMs = 0L // building the model (GPU setup)
    private set

  /** Where results go: the open camera screen (null = none). */
  @Volatile var sink: ((PoseLandmarkerResult, MPImage) -> Unit)? = null
  @Volatile var errSink: (() -> Unit)? = null

  fun warmup(ctx: Context) {
    val app = ctx.applicationContext
    try {
      ProcessCameraProvider.getInstance(app) // starts CameraX's own setup
    } catch (e: Exception) {
    }
    worker.execute { ensure(app) }
  }

  /** Free the memory when the coach tab is left (not while a camera screen uses it). */
  fun release() {
    worker.execute {
      synchronized(lock) {
        if (sink != null) return@synchronized
        try {
          lm?.close()
        } catch (e: Exception) {
        }
        lm = null
      }
    }
  }

  fun ensure(ctx: Context): PoseLandmarker? = synchronized(lock) {
    lm ?: create(ctx.applicationContext).also { lm = it }
  }

  /** A slow phone: use the light model from now on (also remembered for next time). */
  fun switchToLite(ctx: Context): PoseLandmarker? = synchronized(lock) {
    try {
      lm?.close()
    } catch (e: Exception) {
    }
    lm = null
    ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("model", "lite").apply()
    lm = create(ctx.applicationContext)
    lm
  }

  private fun modelBuffer(ctx: Context, name: String): ByteBuffer {
    buffers[name]?.let {
      it.rewind()
      return it
    }
    val t0 = SystemClock.uptimeMillis()
    val bytes = ctx.assets.open("pose_landmarker_$name.task").use { it.readBytes() }
    val buf = ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder())
    buf.put(bytes)
    buf.rewind()
    buffers.clear() // keep only one model in memory
    buffers[name] = buf
    loadMs = SystemClock.uptimeMillis() - t0
    return buf
  }

  private fun create(ctx: Context): PoseLandmarker? {
    val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    model = prefs.getString("model", "full") ?: "full"
    // GPU first (faster while exercising), the CPU when it failed or crashed before (1.44.3).
    // A GPU that crashes natively can't be caught: remember the attempt and use the CPU next time.
    val gpuBroken = prefs.getBoolean("gpu2_trying", false) && !prefs.getBoolean("gpu2_ok", false)
    val tries = if (gpuBroken || prefs.getBoolean("gpu2_failed", false)) listOf("CPU") else listOf("GPU", "CPU")
    loadMs = 0
    for (d in tries) {
      try {
        if (d == "GPU") prefs.edit().putBoolean("gpu2_trying", true).commit()
        val buf = modelBuffer(ctx, model)
        val t0 = SystemClock.uptimeMillis()
        val base = BaseOptions.builder()
          .setModelAssetBuffer(buf)
          .setDelegate(if (d == "GPU") Delegate.GPU else Delegate.CPU)
          .build()
        val opts = PoseLandmarker.PoseLandmarkerOptions.builder()
          .setBaseOptions(base)
          .setRunningMode(RunningMode.LIVE_STREAM)
          .setNumPoses(1)
          .setMinPoseDetectionConfidence(0.5f)
          .setMinPosePresenceConfidence(0.5f)
          .setMinTrackingConfidence(0.5f)
          .setResultListener { res: PoseLandmarkerResult, img: MPImage -> sink?.invoke(res, img) }
          .setErrorListener { _: RuntimeException -> errSink?.invoke() }
          .build()
        val l = PoseLandmarker.createFromOptions(ctx, opts)
        createMs = SystemClock.uptimeMillis() - t0
        delegate = d
        // a GPU that needs very long to get ready: the CPU next time (ready in about a second)
        if (d == "GPU" && createMs > 10000) prefs.edit().putBoolean("gpu2_failed", true).apply()
        return l
      } catch (e: Throwable) {
        if (d == "GPU") prefs.edit().putBoolean("gpu2_failed", true).putBoolean("gpu2_trying", false).apply()
      }
    }
    return null
  }

  /** The first GPU frames went through: the GPU works on this phone. */
  fun gpuWorked(ctx: Context) {
    val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    if (!prefs.getBoolean("gpu2_ok", false)) prefs.edit().putBoolean("gpu2_ok", true).putBoolean("gpu2_trying", false).apply()
  }
}

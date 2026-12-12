package expo.modules.geoalarm

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Matrix
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Size
import android.view.OrientationEventListener
import android.widget.FrameLayout
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.framework.image.MPImage
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.core.Delegate
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarker
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarkerResult
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Camera preview + skeleton overlay + MediaPipe pose landmarks (33 points).
 * Frames are analysed in memory and dropped: no picture or video is saved.
 * Landmarks go to JS as pixel coordinates of the upright (and, for the front camera, mirrored) frame,
 * so they match what the user sees.
 */
class PoseCameraView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true

  private val onPose by EventDispatcher()
  private val onStatus by EventDispatcher()

  private val frame = FrameLayout(context)
  private val preview = PreviewView(context).apply {
    implementationMode = PreviewView.ImplementationMode.COMPATIBLE // a TextureView: the overlay stays on top
    scaleType = PreviewView.ScaleType.FILL_CENTER
  }
  val overlay = PoseOverlay(context)

  private val main = Handler(Looper.getMainLooper())

  /** One camera run: its analysis thread and the model that lives on it. */
  private class Run(val exec: ExecutorService) {
    @Volatile var lm: PoseLandmarker? = null
    val busy = AtomicBoolean(false)
    @Volatile var closed = false
  }
  private var run: Run? = null
  private var provider: ProcessCameraProvider? = null
  private var useCases: Array<androidx.camera.core.UseCase> = emptyArray()

  private var active = false
  private var front = true
  private var bound = false

  @Volatile private var lastTs = 0L
  @Volatile private var model = "full"
  @Volatile private var delegate = "GPU"
  @Volatile private var lastLum = 128.0
  private var frames = 0
  private var fpsSince = 0L
  @Volatile private var fps = 0.0
  @Volatile private var lastEventAt = 0L
  @Volatile private var startedAt = 0L
  @Volatile private var hot = false
  @Volatile private var lastFrameAt = 0L
  // how the phone is held (0 / 90 / 180 / 270); the UI stays portrait
  @Volatile private var devRot = 0
  private val orient = object : OrientationEventListener(context) {
    override fun onOrientationChanged(o: Int) {
      if (o == OrientationEventListener.ORIENTATION_UNKNOWN) return // lying flat: keep the last one
      val snapped = when {
        o >= 315 || o < 45 -> 0
        o in 50..130 -> 90
        o in 140..220 -> 180
        o in 230..310 -> 270
        else -> return
      }
      if (snapped != devRot) {
        devRot = snapped
        main.post { applyMirrorFix() }
      }
    }
  }

  /**
   * The front preview is mirrored left↔right on the screen. With the phone on its side that would
   * flip the picture upside down, so the preview is also turned 180° (a mirror along the other axis).
   */
  private fun applyMirrorFix() {
    preview.rotation = if (front && (devRot == 90 || devRot == 270)) 180f else 0f
    overlay.clear()
  }

  init {
    orientation = VERTICAL
    frame.addView(preview, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
    frame.addView(overlay, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
    addView(frame, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }

  fun setActive(on: Boolean) {
    if (on == active) return
    active = on
    keepScreenOn = on
    if (on) {
      if (orient.canDetectOrientation()) orient.enable()
      start()
    } else {
      orient.disable()
      stop()
    }
  }

  fun setFront(on: Boolean) {
    if (on == front) return
    front = on
    applyMirrorFix()
    if (active) {
      stop()
      start()
    }
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    active = false
    keepScreenOn = false
    orient.disable()
    stop()
  }

  // ------------------------------------------------------------------ camera

  private fun start() {
    val owner = appContext.currentActivity as? LifecycleOwner
    if (owner == null) {
      status("error", "המצלמה לא זמינה כרגע")
      return
    }
    if (run == null) run = Run(Executors.newSingleThreadExecutor())
    val future = ProcessCameraProvider.getInstance(context)
    future.addListener({
      try {
        if (!active) return@addListener
        val p = future.get()
        provider = p
        bind(p, owner)
      } catch (e: Exception) {
        status("error", "לא ניתן לפתוח את המצלמה")
      }
    }, ContextCompat.getMainExecutor(context))
  }

  private fun bind(p: ProcessCameraProvider, owner: LifecycleOwner) {
    val selector = ResolutionSelector.Builder()
      .setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY)
      .setResolutionStrategy(ResolutionStrategy(Size(640, 480), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER))
      .build()
    val pv = Preview.Builder().setResolutionSelector(
      ResolutionSelector.Builder().setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY).build()
    ).build()
    pv.setSurfaceProvider(preview.surfaceProvider)
    val analysis = ImageAnalysis.Builder()
      .setResolutionSelector(selector)
      .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
      .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
      .build()
    val r = run ?: return
    analysis.setAnalyzer(r.exec) { proxy -> analyze(proxy, r) }
    val cam = if (front) CameraSelector.DEFAULT_FRONT_CAMERA else CameraSelector.DEFAULT_BACK_CAMERA
    try {
      p.unbindAll()
      p.bindToLifecycle(owner, cam, pv, analysis)
      useCases = arrayOf(pv, analysis)
      bound = true
      startedAt = SystemClock.uptimeMillis()
      fpsSince = startedAt
      frames = 0
      status("camera", "")
    } catch (e: Exception) {
      // no front camera (or it is busy): try the other one once
      if (front) {
        front = false
        applyMirrorFix()
        try {
          p.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, pv, analysis)
          useCases = arrayOf(pv, analysis)
          bound = true
          startedAt = SystemClock.uptimeMillis()
          status("camera", "back")
          return
        } catch (e2: Exception) {
        }
      }
      status("error", "לא ניתן לפתוח את המצלמה")
    }
  }

  private fun stop() {
    val p = provider
    if (bound && p != null) {
      try {
        p.unbind(*useCases)
      } catch (e: Exception) {
      }
    }
    bound = false
    useCases = emptyArray()
    val r = run
    run = null
    if (r != null) {
      r.closed = true
      // close the model on its own thread, after the last frame
      r.exec.execute {
        try {
          r.lm?.close()
        } catch (e: Exception) {
        }
        r.lm = null
      }
      r.exec.shutdown()
    }
    main.post { overlay.clear() }
  }

  // ------------------------------------------------------------------ model

  private fun createLandmarker(r: Run): PoseLandmarker? {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    // A GPU that crashes natively can't be caught: remember the attempt and use the CPU next time.
    val gpuBroken = prefs.getBoolean("gpu_trying", false) && !prefs.getBoolean("gpu_ok", false)
    val tries = if (gpuBroken || prefs.getBoolean("gpu_failed", false)) listOf("CPU") else listOf("GPU", "CPU")
    for (d in tries) {
      try {
        if (d == "GPU") prefs.edit().putBoolean("gpu_trying", true).commit()
        val buf = modelBuffer(context, model)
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
          .setResultListener { res: PoseLandmarkerResult, img: MPImage -> onResult(r, res, img) }
          .setErrorListener { _: RuntimeException -> r.busy.set(false) }
          .build()
        val lm = PoseLandmarker.createFromOptions(context, opts)
        delegate = d
        return lm
      } catch (e: Throwable) {
        if (d == "GPU") prefs.edit().putBoolean("gpu_failed", true).putBoolean("gpu_trying", false).apply()
      }
    }
    return null
  }

  private fun analyze(proxy: ImageProxy, r: Run) {
    try {
      if (!active || r.closed) return
      val now = SystemClock.uptimeMillis()
      // a hot phone: fewer frames (≈8 a second)
      if (hot && now - lastFrameAt < 120) return
      if (r.busy.get()) return
      if (r.lm == null) {
        r.lm = createLandmarker(r)
        if (r.lm == null) {
          status("error", "זיהוי הגוף לא נתמך בטלפון הזה")
          return
        }
        status("model", "")
      }
      // a slow phone: switch once to the light model
      if (model == "full" && now - startedAt > 5000 && fps in 0.1..8.5) {
        model = "lite"
        try {
          r.lm?.close()
        } catch (e: Exception) {
        }
        r.lm = createLandmarker(r)
        startedAt = now
        fpsSince = now
        frames = 0
        status("model", "")
        if (r.lm == null) return
      }
      val src = proxy.toBitmap()
      val m = Matrix()
      m.postRotate(proxy.imageInfo.rotationDegrees.toFloat())
      if (front) {
        m.postScale(-1f, 1f)
        if (devRot == 90 || devRot == 270) m.postRotate(180f) // same as applyMirrorFix
      }
      val bmp = Bitmap.createBitmap(src, 0, 0, src.width, src.height, m, true)
      if (bmp !== src) src.recycle()
      lastLum = luminance(bmp)
      var ts = now
      if (ts <= lastTs) ts = lastTs + 1
      lastTs = ts
      lastFrameAt = now
      r.busy.set(true)
      r.lm?.detectAsync(BitmapImageBuilder(bmp).build(), ts)
    } catch (e: Throwable) {
      r.busy.set(false)
    } finally {
      proxy.close()
    }
  }

  private fun onResult(run: Run, r: PoseLandmarkerResult, img: MPImage) {
    run.busy.set(false)
    if (run.closed) return
    val w = img.width
    val h = img.height
    val now = SystemClock.uptimeMillis()
    frames++
    if (now - fpsSince >= 1000) {
      fps = frames * 1000.0 / (now - fpsSince)
      frames = 0
      fpsSince = now
      hot = isHot()
      status("fps", "")
    }
    // the first GPU frames went through: the GPU works on this phone
    if (delegate == "GPU" && frames == 1) {
      val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      if (!prefs.getBoolean("gpu_ok", false)) prefs.edit().putBoolean("gpu_ok", true).putBoolean("gpu_trying", false).apply()
    }
    val list = r.landmarks()
    val pts = FloatArray(33 * 4)
    val found = list.isNotEmpty() && list[0].size >= 33
    if (found) {
      val p = list[0]
      for (i in 0 until 33) {
        val l = p[i]
        pts[i * 4] = l.x() * w
        pts[i * 4 + 1] = l.y() * h
        pts[i * 4 + 2] = l.z() * w
        pts[i * 4 + 3] = l.visibility().orElse(0f)
      }
    }
    main.post {
      if (!active) return@post
      overlay.update(if (found) pts else null, w, h)
    }
    // JS gets at most ~25 updates a second
    if (now - lastEventAt < 38) return
    lastEventAt = now
    val out = ArrayList<Double>(if (found) 33 * 4 else 0)
    if (found) for (v in pts) out.add(Math.round(v * 100.0) / 100.0)
    val lum = lastLum
    val rot = devRot
    main.post {
      if (!active) return@post
      onPose(mapOf("lm" to out, "w" to w, "h" to h, "t" to now.toDouble(), "lum" to lum, "rot" to rot))
    }
  }

  private fun status(state: String, msg: String) {
    val payload = mapOf(
      "state" to state,
      "msg" to msg,
      "delegate" to delegate,
      "model" to model,
      "fps" to Math.round(fps * 10.0) / 10.0,
      "hot" to hot,
      "front" to front
    )
    main.post { onStatus(payload) }
  }

  private fun isHot(): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
    return try {
      val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      pm.currentThermalStatus >= PowerManager.THERMAL_STATUS_SEVERE
    } catch (e: Exception) {
      false
    }
  }

  /** Average brightness 0..255 from a sparse grid of pixels. */
  private fun luminance(b: Bitmap): Double {
    val sx = maxOf(1, b.width / 24)
    val sy = maxOf(1, b.height / 32)
    var sum = 0.0
    var n = 0
    var y = sy / 2
    while (y < b.height) {
      var x = sx / 2
      while (x < b.width) {
        val c = b.getPixel(x, y)
        sum += 0.299 * ((c shr 16) and 0xff) + 0.587 * ((c shr 8) and 0xff) + 0.114 * (c and 0xff)
        n++
        x += sx
      }
      y += sy
    }
    return if (n == 0) 128.0 else sum / n
  }

  companion object {
    private const val PREFS = "geo_alarm_pose_v1"
    private val cache = HashMap<String, ByteBuffer>()

    @Synchronized
    fun modelBuffer(ctx: Context, model: String): ByteBuffer {
      cache[model]?.let {
        it.rewind()
        return it
      }
      val bytes = ctx.assets.open("pose_landmarker_$model.task").use { it.readBytes() }
      val buf = ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder())
      buf.put(bytes)
      buf.rewind()
      cache[model] = buf
      return buf
    }
  }
}

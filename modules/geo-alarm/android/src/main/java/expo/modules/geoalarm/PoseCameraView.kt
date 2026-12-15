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
import android.view.Choreographer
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
import androidx.camera.core.AspectRatio
import androidx.camera.core.MirrorMode
import androidx.camera.video.FallbackStrategy
import androidx.camera.video.FileOutputOptions
import androidx.camera.video.Quality
import androidx.camera.video.QualitySelector
import androidx.camera.video.Recorder
import androidx.camera.video.Recording
import androidx.camera.video.VideoCapture
import androidx.camera.video.VideoRecordEvent
import android.media.MediaMetadataRetriever
import java.io.File
import org.json.JSONObject
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.framework.image.MPImage
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarkerResult
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Camera preview + skeleton overlay + MediaPipe pose landmarks (33 points).
 * Frames are analysed in memory and dropped. 1.48.0: when the user turned "save video" on, the set
 * is also recorded (no sound) to a file on the phone, with a small .json beside it for the timing.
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
    val busy = AtomicBoolean(false)
    @Volatile var closed = false
  }
  private var run: Run? = null
  private var provider: ProcessCameraProvider? = null
  private var useCases: Array<androidx.camera.core.UseCase> = emptyArray()

  private var active = false
  private var front = true
  private var bound = false

  // 🎥 video of the set (1.48.0)
  private var videoWanted = false
  private var videoCap: VideoCapture<Recorder>? = null
  private var recording: Recording? = null
  private var recordPath = ""
  private val usedPaths = HashSet<String>()

  @Volatile private var lastTs = 0L
  // timings shown on the screen (ms from opening): camera's first frame, model ready, first body found
  @Volatile private var openedAt = 0L
  @Volatile private var camMs = -1L
  @Volatile private var modelMs = -1L
  @Volatile private var firstMs = -1L
  @Volatile private var warm = false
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

  /**
   * React Native doesn't lay out native child views by itself. The camera's TextureView was left at
   * size 0 until the app was paused and resumed, so CameraX had no surface and sent no frames
   * (Avi: "leave the app and come back – it works at once"). While the camera is on, the children
   * are measured and laid out on every frame (cheap: two views).
   */
  private val layoutLoop = object : Choreographer.FrameCallback {
    override fun doFrame(frameTimeNanos: Long) {
      layoutChildren()
      if (active) Choreographer.getInstance().postFrameCallback(this)
    }
  }

  private fun layoutChildren() {
    val w = width
    val h = height
    if (w <= 0 || h <= 0) return
    frame.measure(MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY))
    frame.layout(0, 0, w, h)
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    layoutChildren()
  }

  private var rebinds = 0

  /** No camera frame 2 s after binding: lay out again and bind once more (at most twice). */
  private val watchdog = Runnable {
    if (!active || camMs >= 0 || rebinds >= 2) return@Runnable
    rebinds++
    layoutChildren()
    val owner = appContext.currentActivity as? LifecycleOwner
    val p = provider
    if (owner != null && p != null) bind(p, owner)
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
      Choreographer.getInstance().removeFrameCallback(layoutLoop)
      Choreographer.getInstance().postFrameCallback(layoutLoop)
      start()
    } else {
      orient.disable()
      Choreographer.getInstance().removeFrameCallback(layoutLoop)
      main.removeCallbacks(watchdog)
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
    Choreographer.getInstance().removeFrameCallback(layoutLoop)
    main.removeCallbacks(watchdog)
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
    openedAt = SystemClock.uptimeMillis()
    camMs = -1
    modelMs = -1
    firstMs = -1
    warm = PoseEngine.lm != null
    val r0 = run!!
    PoseEngine.sink = { res, img -> onResult(r0, res, img) }
    PoseEngine.errSink = { r0.busy.set(false) }
    PoseEngine.warmup(context) // no-op when it is ready already
    val future = ProcessCameraProvider.getInstance(context)
    future.addListener({
      try {
        if (!active) return@addListener
        val p = future.get()
        provider = p
        rebinds = 0
        bindWhenSized(p, owner, 0)
      } catch (e: Exception) {
        status("error", "לא ניתן לפתוח את המצלמה")
      }
    }, ContextCompat.getMainExecutor(context))
  }

  /** Bind only once the view has its real size (up to ~2 s of waiting, then bind anyway). */
  private fun bindWhenSized(p: ProcessCameraProvider, owner: LifecycleOwner, tries: Int) {
    if (!active) return
    if ((width <= 0 || height <= 0) && tries < 40) {
      main.postDelayed({ bindWhenSized(p, owner, tries + 1) }, 50)
      return
    }
    layoutChildren()
    bind(p, owner)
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
      videoCap = null
      var withVideo = false
      if (videoWanted) {
        // some phones can't show, analyse and record at once: then skeleton only
        try {
          val vc = makeVideoCapture()
          p.bindToLifecycle(owner, cam, pv, analysis, vc)
          useCases = arrayOf(pv, analysis, vc)
          videoCap = vc
          withVideo = true
        } catch (e: Exception) {
          try {
            p.unbindAll()
          } catch (e2: Exception) {
          }
          status("novideo", "")
        }
      }
      if (!withVideo) {
        p.bindToLifecycle(owner, cam, pv, analysis)
        useCases = arrayOf(pv, analysis)
      }
      bound = true
      if (recordPath.isNotEmpty()) startRecording()
      startedAt = SystemClock.uptimeMillis()
      fpsSince = startedAt
      frames = 0
      status("camera", "")
      main.removeCallbacks(watchdog)
      main.postDelayed(watchdog, 2000)
    } catch (e: Exception) {
      // no front camera (or it is busy): try the other one once
      if (front) {
        front = false
        applyMirrorFix()
        try {
          p.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, pv, analysis)
          useCases = arrayOf(pv, analysis)
          videoCap = null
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

  // ------------------------------------------------------------------ video (1.48.0)

  fun setVideo(on: Boolean) {
    if (on == videoWanted) return
    videoWanted = on
    if (active && bound) {
      val owner = appContext.currentActivity as? LifecycleOwner
      val p = provider
      if (owner != null && p != null) bind(p, owner)
    }
  }

  /** "" = stop; a file path = record the set into it (once per path). */
  fun setRecordTo(path: String) {
    if (path == recordPath) return
    recordPath = path
    if (path.isEmpty()) stopRecording() else if (bound) startRecording()
  }

  private fun makeVideoCapture(): VideoCapture<Recorder> {
    val recorder = Recorder.Builder()
      .setQualitySelector(QualitySelector.fromOrderedList(listOf(Quality.HD, Quality.SD), FallbackStrategy.lowerQualityOrHigherThan(Quality.SD)))
      .setAspectRatio(AspectRatio.RATIO_4_3)
      .setTargetVideoEncodingBitRate(4_000_000)
      .build()
    return VideoCapture.Builder(recorder).setMirrorMode(MirrorMode.MIRROR_MODE_ON_FRONT_ONLY).build()
  }

  private fun startRecording() {
    val vc = videoCap ?: return
    val path = recordPath
    if (path.isEmpty() || recording != null || path in usedPaths) return
    usedPaths.add(path)
    val file = File(path)
    try {
      file.parentFile?.mkdirs()
      var startUp = Long.MAX_VALUE
      var told = false
      val wasFront = front
      recording = vc.output.prepareRecording(context, FileOutputOptions.Builder(file).build())
        .start(ContextCompat.getMainExecutor(context)) { ev ->
          when (ev) {
            is VideoRecordEvent.Status -> {
              val d = ev.recordingStats.recordedDurationNanos / 1_000_000
              if (d > 0) {
                startUp = minOf(startUp, SystemClock.uptimeMillis() - d)
                if (!told) {
                  told = true
                  status("recording", path)
                }
              }
            }
            is VideoRecordEvent.Finalize -> {
              Thread { writeMeta(file, if (startUp == Long.MAX_VALUE) -1L else startUp, wasFront, ev.hasError(), ev.error) }.start()
            }
            else -> {}
          }
        }
    } catch (e: Exception) {
      recording = null
      status("novideo", e.message ?: "")
    }
  }

  private fun stopRecording() {
    val r = recording ?: return
    recording = null
    try {
      r.stop()
    } catch (e: Exception) {
    }
  }

  /** Beside the video: when it started (uptime, the clock of the pose events), its upright size, length. */
  private fun writeMeta(file: File, startUp: Long, wasFront: Boolean, err: Boolean, code: Int) {
    val o = JSONObject()
    o.put("start", startUp)
    o.put("front", wasFront)
    var ok = file.exists() && file.length() > 0
    if (ok) {
      val mr = MediaMetadataRetriever()
      try {
        mr.setDataSource(file.absolutePath)
        val w = mr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
        val h = mr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
        val rot = mr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
        val dur = mr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
        val turned = rot == 90 || rot == 270
        o.put("w", if (turned) h else w)
        o.put("h", if (turned) w else h)
        o.put("durMs", dur)
        ok = w > 0 && dur > 300
      } catch (e: Exception) {
        ok = false
      } finally {
        try {
          mr.release()
        } catch (e: Exception) {
        }
      }
    }
    o.put("ok", ok)
    o.put("err", if (err) code else 0)
    try {
      File(file.absolutePath + ".json").writeText(o.toString())
    } catch (e: Exception) {
    }
    if (!ok) file.delete()
  }

  private fun stop() {
    stopRecording()
    val p = provider
    if (bound && p != null) {
      try {
        p.unbind(*useCases)
      } catch (e: Exception) {
      }
    }
    bound = false
    useCases = emptyArray()
    videoCap = null
    val r = run
    run = null
    if (r != null) {
      r.closed = true
      PoseEngine.sink = null // the model itself stays ready for the next set
      PoseEngine.errSink = null
      r.exec.shutdown()
    }
    main.post { overlay.clear() }
  }

  // ------------------------------------------------------------------ model

  private fun analyze(proxy: ImageProxy, r: Run) {
    try {
      if (!active || r.closed) return
      val now = SystemClock.uptimeMillis()
      // a hot phone: fewer frames (≈8 a second)
      if (hot && now - lastFrameAt < 120) return
      if (camMs < 0) {
        camMs = now - openedAt
        status("timing", "")
      }
      if (r.busy.get()) return
      val lm = PoseEngine.ensure(context)
      if (lm == null) {
        status("error", "זיהוי הגוף לא נתמך בטלפון הזה")
        return
      }
      if (modelMs < 0) {
        modelMs = SystemClock.uptimeMillis() - openedAt
        status("timing", "")
      }
      // a slow phone: switch once to the light model
      var use = lm
      if (PoseEngine.model == "full" && firstMs >= 0 && now - startedAt > 5000 && fps in 0.1..8.5) {
        use = PoseEngine.switchToLite(context) ?: return
        startedAt = now
        fpsSince = now
        frames = 0
        status("model", "")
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
      use.detectAsync(BitmapImageBuilder(bmp).build(), ts)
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
    if (PoseEngine.delegate == "GPU" && frames == 1) PoseEngine.gpuWorked(context)
    if (firstMs < 0 && r.landmarks().isNotEmpty()) {
      firstMs = now - openedAt
      startedAt = now // the speed check starts from here
      status("timing", "")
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
      "delegate" to PoseEngine.delegate,
      "model" to (PoseEngine.model.ifEmpty { "full" }),
      "camMs" to camMs.toDouble(),
      "modelMs" to modelMs.toDouble(),
      "firstMs" to firstMs.toDouble(),
      "loadMs" to PoseEngine.loadMs.toDouble(),
      "createMs" to PoseEngine.createMs.toDouble(),
      "warm" to warm,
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

}

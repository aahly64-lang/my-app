package expo.modules.geoalarm

import android.app.AppOpsManager
import android.app.usage.StorageStatsManager
import android.app.usage.UsageStatsManager
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.graphics.Bitmap
import android.graphics.Canvas
import android.media.ExifInterface
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.StatFs
import android.os.storage.StorageManager
import android.provider.Settings
import android.widget.RemoteViews
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.FaceDetection
import com.google.mlkit.vision.face.FaceDetectorOptions
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream

/**
 * 🧹 Cleaner part 3 (1.60.0): apps (size / last used / uninstall), temp files and leftovers, compressing photos,
 * motion photos → still photos, faces in bursts (eyes open + smile), text in photos (receipts, greetings),
 * and the home-screen "free space" widget. Video compress / trim is in CleanVideo.kt.
 */
object CleanMore {
  // ---------------------------------------------------------------- 18 + 19: apps

  fun hasUsageAccess(ctx: Context): Boolean {
    return try {
      val ops = ctx.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
      @Suppress("DEPRECATION")
      val mode = if (Build.VERSION.SDK_INT >= 29)
        ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.packageName)
      else ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.packageName)
      mode == AppOpsManager.MODE_ALLOWED
    } catch (e: Throwable) {
      false
    }
  }

  fun openUsageAccess(ctx: Context) {
    try {
      ctx.startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (e: Throwable) {
      // nothing
    }
  }

  fun uninstall(ctx: Context, pkg: String): Boolean {
    return try {
      ctx.startActivity(Intent(Intent.ACTION_DELETE, Uri.parse("package:$pkg")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      true
    } catch (e: Throwable) {
      false
    }
  }

  private fun iconFile(ctx: Context, pkg: String, ai: ApplicationInfo): String? {
    return try {
      val dir = File(ctx.cacheDir, "app-icons").apply { mkdirs() }
      val f = File(dir, "$pkg.png")
      if (f.exists()) return Uri.fromFile(f).toString()
      val d = ai.loadIcon(ctx.packageManager)
      val bmp = Bitmap.createBitmap(96, 96, Bitmap.Config.ARGB_8888)
      val c = Canvas(bmp)
      d.setBounds(0, 0, 96, 96)
      d.draw(c)
      FileOutputStream(f).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
      bmp.recycle()
      Uri.fromFile(f).toString()
    } catch (e: Throwable) {
      null
    }
  }

  /** Apps the user installed: [{p, n, s (bytes, 0 = unknown), u (last used ms, 0 = unknown), t (installed ms), ic}] */
  fun apps(ctx: Context): String {
    val pm = ctx.packageManager
    val launch = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
    @Suppress("DEPRECATION")
    val pkgs = pm.queryIntentActivities(launch, 0).map { it.activityInfo.packageName }.distinct().filter { it != ctx.packageName }
    val usage = HashMap<String, Long>()
    val access = hasUsageAccess(ctx)
    if (access) {
      try {
        val usm = ctx.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
        val now = System.currentTimeMillis()
        usm.queryAndAggregateUsageStats(now - 365L * 86_400_000, now).forEach { (p, st) -> usage[p] = st.lastTimeUsed }
      } catch (e: Throwable) {
        // no usage data
      }
    }
    val ssm = if (access && Build.VERSION.SDK_INT >= 26) ctx.getSystemService(Context.STORAGE_STATS_SERVICE) as? StorageStatsManager else null
    val out = JSONArray()
    for (p in pkgs) {
      try {
        val info = pm.getPackageInfo(p, 0)
        val ai = info.applicationInfo ?: continue
        val system = (ai.flags and ApplicationInfo.FLAG_SYSTEM) != 0 && (ai.flags and ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) == 0
        if (system) continue
        var size = 0L
        if (ssm != null && Build.VERSION.SDK_INT >= 26) {
          try {
            val st = ssm.queryStatsForPackage(StorageManager.UUID_DEFAULT, p, Process.myUserHandle())
            size = st.appBytes + st.dataBytes
          } catch (e: Throwable) {
            // unknown
          }
        }
        out.put(
          JSONObject()
            .put("p", p)
            .put("n", ai.loadLabel(pm).toString())
            .put("s", size)
            .put("u", usage[p] ?: 0L)
            .put("t", info.firstInstallTime)
            .put("ic", iconFile(ctx, p, ai) ?: "")
        )
      } catch (e: Throwable) {
        // skipped
      }
    }
    return out.toString()
  }

  // ---------------------------------------------------------------- 20: temp files and leftovers

  private fun dirSize(d: File): Long = try {
    d.walkTopDown().filter { it.isFile }.sumOf { it.length() }
  } catch (e: Throwable) {
    0L
  }

  /** [{f, n, s, m, k: "other", a: "junk"}] – thumbnail caches, leftovers of removed apps, temp/log files, empty folders. */
  fun junk(ctx: Context): String {
    val root = Environment.getExternalStorageDirectory()
    val out = JSONArray()
    fun add(f: File, label: String, size: Long) {
      out.put(JSONObject().put("f", f.path).put("n", label).put("s", size).put("m", f.lastModified()).put("k", "other").put("a", "junk"))
    }
    for (p in listOf("DCIM/.thumbnails", "Pictures/.thumbnails", "Movies/.thumbnails", "Music/.thumbnails")) {
      val d = File(root, p)
      if (d.isDirectory) {
        val s = dirSize(d)
        if (s > 0) add(d, "🖼️ תמונות ממוזערות ישנות (${p.substringBefore('/')})", s)
      }
    }
    // folders of apps that were removed (Android/media/<package>)
    val pm = ctx.packageManager
    File(root, "Android/media").listFiles()?.forEach { d ->
      if (!d.isDirectory || d.name == ctx.packageName) return@forEach
      val installed = try {
        pm.getPackageInfo(d.name, 0)
        true
      } catch (e: Throwable) {
        false
      }
      if (!installed) add(d, "📦 שאריות של אפליקציה שהוסרה: ${d.name}", dirSize(d))
    }
    // temp / log files and empty folders (not inside Android/)
    var count = 0
    root.walkTopDown().maxDepth(4).onEnter { it.name != "Android" && !(it.name.startsWith(".") && it != root) }.forEach { f ->
      if (count > 3000 || f == root) return@forEach
      if (f.isFile) {
        val e = f.extension.lowercase()
        if (e == "tmp" || e == "temp" || e == "log" || e == "crdownload" || e == "part") {
          add(f, "🗒️ קובץ זמני: ${f.name}", f.length())
          count++
        }
      } else if (f.isDirectory && f.parentFile != root && (f.list()?.isEmpty() == true)) {
        add(f, "📂 תיקייה ריקה: ${f.path.removePrefix(root.path + "/")}", 0)
        count++
      }
    }
    return out.toString()
  }

  // ---------------------------------------------------------------- 3: compress photos (same look, less space)

  private val EXIF_TAGS = listOf(
    "DateTime", "DateTimeOriginal", "DateTimeDigitized", "OffsetTime", "OffsetTimeOriginal", "SubSecTimeOriginal",
    "Orientation", "Make", "Model", "GPSLatitude", "GPSLatitudeRef", "GPSLongitude", "GPSLongitudeRef",
    "GPSAltitude", "GPSAltitudeRef", "GPSTimeStamp", "GPSDateStamp", "FocalLength", "FNumber", "ExposureTime", "ISOSpeedRatings",
  )

  /** Re-saves JPEG photos at quality 82 (keeps size, date, place, orientation). Only when it saves 25%+. Returns bytes saved. */
  fun compressPhotos(ctx: Context, uris: List<String>): Double {
    var saved = 0L
    val tmp = File(ctx.cacheDir, "clean-compress.jpg")
    for (u in uris) {
      try {
        val uri = Uri.parse(u)
        val bytes = ctx.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: continue
        if (bytes.size < 2 || bytes[0] != 0xFF.toByte() || bytes[1] != 0xD8.toByte()) continue
        if (motionVideoLength(bytes) > 0) continue // a motion photo: handled separately
        val bmp = android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: continue
        val out = ByteArrayOutputStream()
        bmp.compress(Bitmap.CompressFormat.JPEG, 82, out)
        bmp.recycle()
        if (out.size() > bytes.size * 0.75) continue
        tmp.writeBytes(out.toByteArray())
        try {
          val src = ExifInterface(ByteArrayInputStream(bytes))
          val dst = ExifInterface(tmp.absolutePath)
          for (t in EXIF_TAGS) src.getAttribute(t)?.let { dst.setAttribute(t, it) }
          dst.saveAttributes()
        } catch (e: Throwable) {
          // keep going without the extra details
        }
        val newBytes = tmp.readBytes()
        ctx.contentResolver.openOutputStream(uri, "wt")?.use { it.write(newBytes) } ?: continue
        saved += bytes.size - newBytes.size
      } catch (e: Throwable) {
        // skipped (no permission / not a photo)
      }
    }
    tmp.delete()
    return saved.toDouble()
  }

  // ---------------------------------------------------------------- 12: motion photos → still photos

  /** Length of the video inside a Google-style motion photo (0 = not one). */
  private fun motionVideoLength(bytes: ByteArray): Int {
    val head = String(bytes, 0, minOf(bytes.size, 256 * 1024), Charsets.ISO_8859_1)
    if (!head.contains("MotionPhoto") && !head.contains("MicroVideo")) return 0
    Regex("MicroVideoOffset=\"(\\d+)\"").find(head)?.let { return it.groupValues[1].toIntOrNull() ?: 0 }
    Regex("Item:Mime=\"video/mp4\"[^>]*?Item:Length=\"(\\d+)\"").find(head)?.let { return it.groupValues[1].toIntOrNull() ?: 0 }
    Regex("Item:Length=\"(\\d+)\"[^>]*?Item:Mime=\"video/mp4\"").find(head)?.let { return it.groupValues[1].toIntOrNull() ?: 0 }
    Regex("Item:Semantic=\"MotionPhoto\"[^>]*?Item:Length=\"(\\d+)\"").find(head)?.let { return it.groupValues[1].toIntOrNull() ?: 0 }
    return 0
  }

  /** Which photos carry a video: [{u, v: video bytes}]. Reads only the start of each file, then the size. */
  fun motionScan(ctx: Context, uris: List<String>): String {
    val out = JSONArray()
    for (u in uris) {
      try {
        val uri = Uri.parse(u)
        val head = ctx.contentResolver.openInputStream(uri)?.use { s ->
          val buf = ByteArray(256 * 1024)
          var n = 0
          while (n < buf.size) {
            val r = s.read(buf, n, buf.size - n)
            if (r <= 0) break
            n += r
          }
          buf.copyOf(n)
        } ?: continue
        val v = motionVideoLength(head)
        if (v > 0) out.put(JSONObject().put("u", u).put("v", v))
      } catch (e: Throwable) {
        // skipped
      }
    }
    return out.toString()
  }

  /** Cuts the video off the end and marks the photo as a normal one. Returns bytes saved. */
  fun motionStrip(ctx: Context, uris: List<String>): Double {
    var saved = 0L
    for (u in uris) {
      try {
        val uri = Uri.parse(u)
        val bytes = ctx.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: continue
        val v = motionVideoLength(bytes)
        if (v <= 0 || v >= bytes.size) continue
        val keep = bytes.copyOf(bytes.size - v)
        // same length replacements inside the XMP, so the gallery treats it as a normal photo
        val text = String(keep, 0, minOf(keep.size, 256 * 1024), Charsets.ISO_8859_1)
        val fixed = text
          .replace("MotionPhoto=\"1\"", "MotionPhoto=\"0\"")
          .replace("MicroVideo=\"1\"", "MicroVideo=\"0\"")
          .toByteArray(Charsets.ISO_8859_1)
        System.arraycopy(fixed, 0, keep, 0, fixed.size)
        ctx.contentResolver.openOutputStream(uri, "wt")?.use { it.write(keep) } ?: continue
        saved += v
      } catch (e: Throwable) {
        // skipped
      }
    }
    return saved.toDouble()
  }

  // ---------------------------------------------------------------- 1: faces – eyes open + smile

  /** {uri: score 0–2 (eyes open + smile, all faces averaged)}; photos with no face are left out. */
  fun faceScores(ctx: Context, uris: List<String>): Map<String, Double> {
    val out = HashMap<String, Double>()
    val det = FaceDetection.getClient(
      FaceDetectorOptions.Builder()
        .setClassificationMode(FaceDetectorOptions.CLASSIFICATION_MODE_ALL)
        .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_FAST)
        .build()
    )
    try {
      for (u in uris) {
        val bmp = PhoneClean.thumbFor(ctx, Uri.parse(u), 720) ?: continue
        try {
          val faces = Tasks.await(det.process(InputImage.fromBitmap(bmp, 0)))
          if (faces.isEmpty()) continue
          var sum = 0.0
          for (f in faces) {
            val eyes = ((f.leftEyeOpenProbability ?: 0.5f) + (f.rightEyeOpenProbability ?: 0.5f)) / 2.0
            sum += eyes + (f.smilingProbability ?: 0f)
          }
          out[u] = sum / faces.size
        } catch (e: Throwable) {
          // skipped
        } finally {
          bmp.recycle()
        }
      }
    } finally {
      det.close()
    }
    return out
  }

  // ---------------------------------------------------------------- 2 + 5: text in photos

  /** {uri: number of text lines} – a photo of a receipt / page has many, a greeting card a few. */
  fun textLines(ctx: Context, uris: List<String>): Map<String, Double> {
    val out = HashMap<String, Double>()
    val rec = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    try {
      for (u in uris) {
        val bmp = PhoneClean.thumbFor(ctx, Uri.parse(u), 1024) ?: continue
        try {
          val t = Tasks.await(rec.process(InputImage.fromBitmap(bmp, 0)))
          out[u] = t.textBlocks.sumOf { it.lines.size }.toDouble()
        } catch (e: Throwable) {
          out[u] = 0.0
        } finally {
          bmp.recycle()
        }
      }
    } finally {
      rec.close()
    }
    return out
  }

  // ---------------------------------------------------------------- 1.61.0: ✨ Claude / ChatGPT control

  /** A small JPEG of a photo / video (content uri or file path) as base64, for the AI (only when the user allowed it). */
  fun thumbB64(ctx: Context, src: String, px: Int): String? {
    return try {
      val f = (if (src.startsWith("/")) PhoneClean.fileThumb(ctx, src, px) else PhoneClean.thumbFile(ctx, src, px)) ?: return null
      val path = Uri.parse(f).path ?: return null
      android.util.Base64.encodeToString(File(path).readBytes(), android.util.Base64.NO_WRAP)
    } catch (e: Throwable) {
      null
    }
  }

  /**
   * Moves files (the app's own 30-day trash and back). Needs "all files access". A folder whose name starts
   * with "." gets a .nomedia file so the gallery doesn't show what's inside. The gallery is told about both paths.
   */
  fun moveFiles(ctx: Context, from: List<String>, to: List<String>): List<Boolean> {
    val out = ArrayList<Boolean>()
    val scan = ArrayList<String>()
    for (i in from.indices) {
      var ok = false
      try {
        val a = File(from[i])
        val b = File(to.getOrNull(i) ?: "")
        val dir = b.parentFile
        if (a.isFile && dir != null && !b.exists()) {
          dir.mkdirs()
          if (dir.name.startsWith(".")) File(dir, ".nomedia").let { if (!it.exists()) it.createNewFile() }
          ok = a.renameTo(b)
          if (!ok) {
            a.inputStream().use { input -> FileOutputStream(b).use { input.copyTo(it) } }
            ok = b.length() == a.length() && a.delete()
            if (!ok) b.delete()
          }
          if (ok) {
            scan.add(a.path)
            scan.add(b.path)
          }
        }
      } catch (e: Throwable) {
        ok = false
      }
      out.add(ok)
    }
    if (scan.isNotEmpty()) android.media.MediaScannerConnection.scanFile(ctx, scan.toTypedArray(), null, null)
    return out
  }

  // ---------------------------------------------------------------- 41: home-screen widget

  fun updateWidget(ctx: Context) {
    try {
      val mgr = AppWidgetManager.getInstance(ctx) ?: return
      val ids = mgr.getAppWidgetIds(ComponentName(ctx, CleanWidget::class.java))
      if (ids.isEmpty()) return
      val st = StatFs(Environment.getDataDirectory().path)
      val total = st.totalBytes.toDouble()
      val free = st.availableBytes.toDouble()
      val v = RemoteViews(ctx.packageName, R.layout.clean_widget)
      v.setTextViewText(R.id.clean_widget_free, String.format(java.util.Locale.US, "%.1fGB", free / (1024.0 * 1024 * 1024)))
      v.setProgressBar(R.id.clean_widget_bar, 100, if (total > 0) ((total - free) * 100 / total).toInt() else 0, false)
      ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)?.let { launch ->
        val i = Intent("com.avi.personalboard.DOC_SHORTCUT").apply {
          component = launch.component
          putExtra("docShortcut", "clean")
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        v.setOnClickPendingIntent(
          R.id.clean_widget_root,
          android.app.PendingIntent.getActivity(ctx, 47390, i, android.app.PendingIntent.FLAG_UPDATE_CURRENT or android.app.PendingIntent.FLAG_IMMUTABLE)
        )
      }
      for (id in ids) mgr.updateAppWidget(id, v)
    } catch (e: Throwable) {
      // nothing
    }
  }
}

/** 🧹 Home-screen widget: free space + a tap that opens the cleaner. */
class CleanWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, mgr: AppWidgetManager, ids: IntArray) {
    CleanMore.updateWidget(context)
  }
}

/**
 * 9 + 10: videos – smaller (720p) or only a part (trim). Media3 Transformer runs on the main thread's looper;
 * the result is written over the original (after Android's "allow to modify" window). done(saved bytes, or -1).
 */
@androidx.annotation.OptIn(markerClass = [androidx.media3.common.util.UnstableApi::class])
object CleanVideo {
  fun run(ctx: Context, uri: String, startMs: Long, endMs: Long, shrink: Boolean, done: (Double) -> Unit) {
    val out = File(ctx.cacheDir, "clean-video-${System.currentTimeMillis()}.mp4")
    val src = Uri.parse(uri)
    var w = 0
    var h = 0
    try {
      val r = MediaMetadataRetriever()
      r.setDataSource(ctx, src)
      w = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
      h = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
      val rot = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
      if (rot == 90 || rot == 270) {
        val t = w
        w = h
        h = t
      }
      r.release()
    } catch (e: Throwable) {
      // unknown size
    }
    val origSize = try {
      ctx.contentResolver.openFileDescriptor(src, "r")?.use { it.statSize } ?: 0L
    } catch (e: Throwable) {
      0L
    }
    Handler(Looper.getMainLooper()).post {
      try {
        val item = androidx.media3.common.MediaItem.Builder().setUri(src).apply {
          if (startMs > 0 || endMs > 0) {
            val clip = androidx.media3.common.MediaItem.ClippingConfiguration.Builder().setStartPositionMs(startMs)
            if (endMs > startMs) clip.setEndPositionMs(endMs)
            setClippingConfiguration(clip.build())
          }
        }.build()
        val effects = ArrayList<androidx.media3.common.Effect>()
        val short = minOf(w, h)
        if (shrink && short > 720 && w > 0 && h > 0) {
          val k = 720.0 / short
          val nw = ((w * k).toInt() / 2) * 2
          val nh = ((h * k).toInt() / 2) * 2
          effects.add(androidx.media3.effect.Presentation.createForWidthAndHeight(nw, nh, androidx.media3.effect.Presentation.LAYOUT_SCALE_TO_FIT))
        }
        val edited = androidx.media3.transformer.EditedMediaItem.Builder(item)
          .setEffects(androidx.media3.transformer.Effects(listOf(), effects))
          .build()
        val transformer = androidx.media3.transformer.Transformer.Builder(ctx)
          .setVideoMimeType(androidx.media3.common.MimeTypes.VIDEO_H264)
          .setAudioMimeType(androidx.media3.common.MimeTypes.AUDIO_AAC)
          .addListener(object : androidx.media3.transformer.Transformer.Listener {
            override fun onCompleted(composition: androidx.media3.transformer.Composition, exportResult: androidx.media3.transformer.ExportResult) {
              Thread {
                var res = -1.0
                try {
                  val newSize = out.length()
                  if (newSize > 0 && (!shrink || newSize < origSize)) {
                    ctx.contentResolver.openOutputStream(src, "wt")?.use { o -> out.inputStream().use { it.copyTo(o) } }
                    res = (origSize - newSize).toDouble()
                  } else res = 0.0
                } catch (e: Throwable) {
                  res = -1.0
                } finally {
                  out.delete()
                }
                done(res)
              }.start()
            }

            override fun onError(
              composition: androidx.media3.transformer.Composition,
              exportResult: androidx.media3.transformer.ExportResult,
              exportException: androidx.media3.transformer.ExportException
            ) {
              out.delete()
              done(-1.0)
            }
          })
          .build()
        transformer.start(edited, out.absolutePath)
      } catch (e: Throwable) {
        out.delete()
        done(-1.0)
      }
    }
  }
}

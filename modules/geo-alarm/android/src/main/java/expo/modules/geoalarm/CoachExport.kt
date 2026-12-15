package expo.modules.geoalarm

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.media.MediaMuxer
import android.os.Build
import org.json.JSONObject
import java.io.File

/**
 * AI coach (1.48.0): "share with the skeleton and the graph" – a new video file made from a saved set
 * video, with the skeleton, the rep number and the angle graph drawn into every picture.
 * Frames are read with MediaMetadataRetriever (in order, in small batches), drawn on a Canvas and
 * encoded to H.264 (≈15 pictures a second, at most 720 wide) through the encoder's input surface.
 * Everything happens on the phone.
 *
 * overlay JSON (all times = ms of the video, points = 0..1 of the upright video):
 * {title, color, f:{t:[], xy:[13×2 per frame, -1 = not seen], b:[0|1]}, g:{t:[], v:[]}, lo, hi,
 *  reps:[{s, e, n, ok}]}
 */
object CoachExport {
  @Volatile var cancel = false

  // bones between the 13 trace points: 0 nose, 1/2 shoulders, 3/4 elbows, 5/6 wrists, 7/8 hips, 9/10 knees, 11/12 ankles
  private val BONES = arrayOf(1 to 2, 1 to 3, 3 to 5, 2 to 4, 4 to 6, 1 to 7, 2 to 8, 7 to 8, 7 to 9, 9 to 11, 8 to 10, 10 to 12)
  private const val N = 13
  private const val OUT_FPS = 15

  private class Overlay(j: JSONObject) {
    val title = j.optString("title")
    val color = try { Color.parseColor(j.optString("color", "#FFD60A")) } catch (e: Exception) { Color.YELLOW }
    val ft: LongArray
    val xy: FloatArray
    val bad: BooleanArray
    val gt: LongArray
    val gv: FloatArray
    val lo = j.optDouble("lo", 0.0).toFloat()
    val hi = j.optDouble("hi", 180.0).toFloat()
    val reps = ArrayList<Rep>()

    class Rep(val s: Long, val e: Long, val n: Int, val ok: Boolean, val label: String)

    init {
      val f = j.optJSONObject("f") ?: JSONObject()
      val t = f.optJSONArray("t")
      val p = f.optJSONArray("xy")
      val b = f.optJSONArray("b")
      val n = t?.length() ?: 0
      ft = LongArray(n) { t!!.optLong(it) }
      xy = FloatArray(n * N * 2) { p?.optDouble(it, -1.0)?.toFloat() ?: -1f }
      bad = BooleanArray(n) { (b?.optInt(it) ?: 0) == 1 }
      val g = j.optJSONObject("g") ?: JSONObject()
      val a = g.optJSONArray("t")
      val v = g.optJSONArray("v")
      val m = a?.length() ?: 0
      gt = LongArray(m) { a!!.optLong(it) }
      gv = FloatArray(m) { v?.optDouble(it, Double.NaN)?.toFloat() ?: Float.NaN }
      val r = j.optJSONArray("reps")
      if (r != null) for (i in 0 until r.length()) {
        val o = r.getJSONObject(i)
        reps.add(Rep(o.optLong("s"), o.optLong("e"), o.optInt("n"), o.optBoolean("ok", true), o.optString("label", "")))
      }
    }

    fun frameAt(ms: Long): Int {
      if (ft.isEmpty()) return -1
      var lo = 0
      var hi = ft.size - 1
      while (lo < hi) {
        val m = (lo + hi + 1) / 2
        if (ft[m] <= ms) lo = m else hi = m - 1
      }
      // too far from any analysed frame: draw nothing
      return if (Math.abs(ft[lo] - ms) > 400) -1 else lo
    }
  }

  fun run(src: String, dst: String, json: String, progress: (Double) -> Unit): Boolean {
    cancel = false
    val ov = Overlay(JSONObject(json))
    val r = MediaMetadataRetriever()
    var codec: MediaCodec? = null
    var muxer: MediaMuxer? = null
    var surface: android.view.Surface? = null
    var ok = false
    try {
      r.setDataSource(src.removePrefix("file://"))
      val durMs = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
      val rot = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
      val vw = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
      val vh = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
      if (durMs <= 0 || vw <= 0 || vh <= 0) throw IllegalStateException("not a video")
      val upW = if (rot % 180 != 0) vh else vw
      val upH = if (rot % 180 != 0) vw else vh
      // output size: at most 720 wide, multiples of 16 (every encoder accepts it)
      val k = minOf(1f, 720f / upW)
      val outW = maxOf(160, ((upW * k).toInt() / 16) * 16)
      val outH = maxOf(160, ((upH * k * outW / (upW * k)).toInt() / 16) * 16)

      val fmt = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, outW, outH)
      fmt.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
      fmt.setInteger(MediaFormat.KEY_BIT_RATE, 3_000_000)
      fmt.setInteger(MediaFormat.KEY_FRAME_RATE, OUT_FPS)
      fmt.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
      val c = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
      codec = c
      c.configure(fmt, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
      val surf = c.createInputSurface()
      surface = surf
      c.start()
      val mx = MediaMuxer(dst, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
      muxer = mx

      val info = MediaCodec.BufferInfo()
      var track = -1
      var muxing = false
      val ptsQueue = ArrayDeque<Long>()
      var lastPts = -1L

      fun drain(end: Boolean) {
        var waits = 0
        while (true) {
          val i = c.dequeueOutputBuffer(info, if (end) 10_000 else 0)
          if (i == MediaCodec.INFO_TRY_AGAIN_LATER) {
            if (!end || ++waits > 300) return // ≈3 s without the end mark: stop waiting
            continue
          }
          if (i == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
            track = mx.addTrack(c.outputFormat)
            mx.start()
            muxing = true
            continue
          }
          if (i < 0) continue
          val buf = c.getOutputBuffer(i)
          val eos = (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0
          if ((info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) info.size = 0
          if (info.size > 0 && muxing && buf != null) {
            // our own times, in the order the pictures went in (the encoder keeps the order)
            var pts = ptsQueue.removeFirstOrNull() ?: (lastPts + 1_000_000L / OUT_FPS)
            if (pts <= lastPts) pts = lastPts + 1000
            lastPts = pts
            info.presentationTimeUs = pts
            buf.position(info.offset)
            buf.limit(info.offset + info.size)
            mx.writeSampleData(track, buf, info)
          }
          c.releaseOutputBuffer(i, false)
          if (eos) return
        }
      }

      val draw = Drawer(ov, outW, outH)
      val frameCount = if (Build.VERSION.SDK_INT >= 28)
        r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_FRAME_COUNT)?.toIntOrNull() ?: 0 else 0

      fun put(bmp0: Bitmap, ms: Long) {
        var bmp = bmp0
        // some phones return frames not turned by the video's rotation: turn them here
        if (rot % 180 != 0 && (bmp.width > bmp.height) == (vw > vh)) {
          val m = Matrix()
          m.postRotate(rot.toFloat())
          bmp = Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, m, true)
        }
        val cv = try {
          surf.lockHardwareCanvas()
        } catch (e: Exception) {
          surf.lockCanvas(null)
        }
        try {
          draw.draw(cv, bmp, ms)
        } finally {
          surf.unlockCanvasAndPost(cv)
        }
        if (bmp !== bmp0) bmp.recycle()
        bmp0.recycle()
        ptsQueue.addLast(ms * 1000)
        drain(false)
      }

      var done = 0L
      if (frameCount > 0) {
        // in order, a few pictures at a time (fast: no seeking back)
        val srcFps = frameCount * 1000.0 / durMs
        val every = maxOf(1, Math.round(srcFps / OUT_FPS).toInt())
        var i = 0
        while (i < frameCount && !cancel) {
          val n = minOf(10, frameCount - i)
          val list = try {
            if (Build.VERSION.SDK_INT >= 28) r.getFramesAtIndex(i, n) else emptyList()
          } catch (e: Exception) {
            emptyList<Bitmap>()
          }
          if (list.isEmpty()) break
          for ((j, b) in list.withIndex()) {
            val idx = i + j
            if (idx % every == 0 && !cancel) put(b, (idx * 1000.0 / srcFps).toLong()) else b.recycle()
          }
          i += n
          done = (i * 1000.0 / srcFps).toLong()
          progress(minOf(1.0, done.toDouble() / durMs))
        }
      } else {
        // older phones: one picture at a time (slower), 8 a second
        val step = 125L
        var t = 0L
        while (t < durMs && !cancel) {
          val b = try {
            r.getFrameAtTime(t * 1000, MediaMetadataRetriever.OPTION_CLOSEST)
          } catch (e: Exception) {
            null
          }
          if (b != null) put(b, t)
          t += step
          progress(minOf(1.0, t.toDouble() / durMs))
        }
      }
      c.signalEndOfInputStream()
      drain(true)
      ok = !cancel && muxing
    } finally {
      try { r.release() } catch (e: Exception) {}
      try { codec?.stop() } catch (e: Exception) {}
      try { codec?.release() } catch (e: Exception) {}
      try { surface?.release() } catch (e: Exception) {}
      try { muxer?.stop() } catch (e: Exception) { ok = false }
      try { muxer?.release() } catch (e: Exception) {}
      if (!ok) File(dst).delete()
    }
    return ok
  }

  /** Draws one picture: the video frame, the skeleton, the rep number, the angle graph. */
  private class Drawer(val ov: Overlay, val w: Int, val h: Int) {
    private val d = w / 400f // ≈ 1 "dp" on a 400 wide picture
    private val warn = Color.parseColor("#FF453A")
    private val dst = Rect(0, 0, w, h)
    private val bone = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND; strokeWidth = 5f * d }
    private val dot = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val panel = Paint().apply { color = Color.argb(150, 0, 0, 0) }
    private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textSize = 17f * d; typeface = Typeface.DEFAULT_BOLD }
    private val small = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(220, 255, 255, 255); textSize = 12f * d }
    private val graph = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 2.2f * d; strokeJoin = Paint.Join.ROUND }
    private val span = Paint()
    private val cursor = Paint().apply { color = Color.WHITE; strokeWidth = 2f * d }
    private val bmpPaint = Paint(Paint.FILTER_BITMAP_FLAG)
    private val rect = RectF()

    private val gTop = h - 92f * d
    private val gBot = h - 14f * d
    private val gL = 10f * d
    private val gR = w - 10f * d
    private val endMs = maxOf(1L, maxOf(ov.gt.lastOrNull() ?: 0L, ov.ft.lastOrNull() ?: 0L))

    // the graph line is the same in every picture: built once
    private val line = Path().also { p ->
      var first = true
      for (i in ov.gt.indices) {
        val v = ov.gv[i]
        if (v.isNaN()) { first = true; continue }
        val x = gx(ov.gt[i])
        val y = gy(v)
        if (first) p.moveTo(x, y) else p.lineTo(x, y)
        first = false
      }
    }

    private fun gx(ms: Long) = gL + (gR - gL) * ms / endMs
    private fun gy(v: Float): Float {
      val span = maxOf(1f, ov.hi - ov.lo)
      val k = ((v - ov.lo) / span).coerceIn(0f, 1f)
      return gBot - (gBot - gTop - 14f * d) * k
    }

    fun draw(c: Canvas, frame: Bitmap, ms: Long) {
      c.drawBitmap(frame, null, dst, bmpPaint)
      val fi = ov.frameAt(ms)
      val rep = ov.reps.firstOrNull { ms >= it.s && ms <= it.e }
      val bad = rep != null && !rep.ok
      val col = if (bad) warn else ov.color
      if (fi >= 0) {
        val base = fi * N * 2
        fun seen(j: Int) = ov.xy[base + j * 2] >= 0f
        fun px(j: Int) = ov.xy[base + j * 2] * w
        fun py(j: Int) = ov.xy[base + j * 2 + 1] * h
        bone.color = col
        for ((a, b) in BONES) if (seen(a) && seen(b)) c.drawLine(px(a), py(a), px(b), py(b), bone)
        for (j in 1 until N) {
          if (!seen(j)) continue
          dot.color = Color.WHITE
          c.drawCircle(px(j), py(j), 5f * d, dot)
        }
        if (seen(0)) {
          bone.color = col
          c.drawCircle(px(0), py(0), 12f * d, bone)
        }
      }
      // title + rep number (top)
      val top = if (rep != null) "${if (rep.label.isNotEmpty()) rep.label else "חזרה ${rep.n}"}${if (bad) " ⚠️" else ""}" else ""
      val t1 = ov.title
      rect.set(8f * d, 8f * d, w - 8f * d, 38f * d)
      c.drawRoundRect(rect, 10f * d, 10f * d, panel)
      text.textAlign = Paint.Align.RIGHT
      c.drawText(t1, w - 16f * d, 29f * d, text)
      text.textAlign = Paint.Align.LEFT
      text.color = if (bad) warn else Color.WHITE
      c.drawText(top, 16f * d, 29f * d, text)
      text.color = Color.WHITE
      // angle graph (bottom): reps as bands, red = a rep with a note
      if (ov.gt.isNotEmpty()) {
        rect.set(4f * d, gTop - 18f * d, w - 4f * d, h - 4f * d)
        c.drawRoundRect(rect, 12f * d, 12f * d, panel)
        for (r in ov.reps) {
          span.color = if (r.ok) Color.argb(60, 255, 255, 255) else Color.argb(110, 255, 69, 58)
          c.drawRect(gx(r.s), gTop, gx(r.e), gBot, span)
        }
        graph.color = ov.color
        c.drawPath(line, graph)
        val x = gx(ms)
        c.drawLine(x, gTop - 4f * d, x, gBot + 4f * d, cursor)
        small.textAlign = Paint.Align.RIGHT
        c.drawText("זווית לאורך הסט", gR, gTop - 4f * d, small)
      }
    }
  }
}

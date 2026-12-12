package expo.modules.geoalarm

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.view.View
import org.json.JSONArray

/** Skeleton + joint labels drawn over the camera preview (same FILL_CENTER crop as the preview). */
class PoseOverlay(context: Context) : View(context) {
  private var pts: FloatArray? = null
  private var imgW = 1
  private var imgH = 1
  private var color = Color.parseColor("#FFD60A")
  private val warn = Color.parseColor("#FF453A")
  private var labels: List<Triple<Int, String, Boolean>> = emptyList()
  private var bad: Set<Int> = emptySet()
  private val density = resources.displayMetrics.density

  private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeCap = Paint.Cap.ROUND
    strokeWidth = 5f * density
  }
  private val dot = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val tag = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(200, 0, 0, 0) }
  private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.WHITE
    textSize = 15f * density
    typeface = Typeface.DEFAULT_BOLD
    textAlign = Paint.Align.CENTER
  }
  private val rect = RectF()

  fun setColor(hex: String) {
    color = try {
      Color.parseColor(hex)
    } catch (e: Exception) {
      color
    }
    invalidate()
  }

  fun setLabels(json: String) {
    labels = try {
      val a = JSONArray(json)
      (0 until a.length()).map {
        val o = a.getJSONObject(it)
        Triple(o.optInt("i"), o.optString("t"), o.optBoolean("bad"))
      }
    } catch (e: Exception) {
      emptyList()
    }
    invalidate()
  }

  fun setBad(list: List<Int>) {
    bad = list.toSet()
    invalidate()
  }

  fun update(p: FloatArray?, w: Int, h: Int) {
    pts = p
    imgW = maxOf(1, w)
    imgH = maxOf(1, h)
    invalidate()
  }

  fun clear() {
    pts = null
    invalidate()
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val p = pts ?: return
    val s = maxOf(width.toFloat() / imgW, height.toFloat() / imgH)
    val dx = (width - imgW * s) / 2f
    val dy = (height - imgH * s) / 2f
    fun vx(i: Int) = dx + p[i * 4] * s
    fun vy(i: Int) = dy + p[i * 4 + 1] * s
    fun seen(i: Int) = p[i * 4 + 3] >= MIN_VIS

    for ((a, b) in BONES) {
      if (!seen(a) || !seen(b)) continue
      line.color = if (a in bad || b in bad) warn else color
      canvas.drawLine(vx(a), vy(a), vx(b), vy(b), line)
    }
    // head: a ring around the nose, sized by the ears / shoulders
    if (seen(0)) {
      val r = when {
        seen(7) && seen(8) -> Math.hypot((vx(7) - vx(8)).toDouble(), (vy(7) - vy(8)).toDouble()).toFloat() * 0.7f
        seen(11) && seen(12) -> Math.hypot((vx(11) - vx(12)).toDouble(), (vy(11) - vy(12)).toDouble()).toFloat() * 0.3f
        else -> 18f * density
      }.coerceIn(10f * density, 60f * density)
      line.color = color
      canvas.drawCircle(vx(0), vy(0), r, line)
    }
    for (i in JOINTS) {
      if (!seen(i)) continue
      dot.color = if (i in bad) warn else Color.WHITE
      canvas.drawCircle(vx(i), vy(i), 5.5f * density, dot)
    }
    for ((i, t, isBad) in labels) {
      if (i < 0 || i >= 33 || !seen(i) || t.isEmpty()) continue
      val tw = text.measureText(t)
      val cx = (vx(i) + 34f * density).coerceIn(tw / 2 + 12f * density, width - tw / 2 - 12f * density)
      val cy = vy(i) - 6f * density
      rect.set(cx - tw / 2 - 10f * density, cy - 17f * density, cx + tw / 2 + 10f * density, cy + 9f * density)
      tag.color = if (isBad) Color.argb(220, 200, 40, 30) else Color.argb(200, 0, 0, 0)
      canvas.drawRoundRect(rect, 9f * density, 9f * density, tag)
      canvas.drawText(t, cx, cy, text)
    }
  }

  companion object {
    const val MIN_VIS = 0.5f
    private val BONES = arrayOf(
      11 to 12, 11 to 13, 13 to 15, 12 to 14, 14 to 16,
      15 to 19, 16 to 20,
      11 to 23, 12 to 24, 23 to 24,
      23 to 25, 25 to 27, 24 to 26, 26 to 28,
      27 to 29, 29 to 31, 27 to 31, 28 to 30, 30 to 32, 28 to 32
    )
    private val JOINTS = intArrayOf(11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32)
  }
}

package expo.modules.geoalarm

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.text.Layout
import android.text.StaticLayout
import android.text.TextDirectionHeuristics
import android.text.TextPaint
import com.tom_roush.pdfbox.android.PDFBoxResourceLoader
import com.tom_roush.pdfbox.pdmodel.PDDocument
import java.io.File
import java.io.FileOutputStream

/**
 * Documents 1.51.0: page editing (delete / reorder / extract) and the "copy" watermark for sharing.
 * Nothing here leaves the phone.
 */
object DocsPages {
  private fun outDir(ctx: Context, name: String) = File(ctx.cacheDir, name).apply {
    mkdirs()
    listFiles()?.forEach { if (System.currentTimeMillis() - it.lastModified() > 3_600_000) it.delete() }
  }

  /**
   * A PDF with only these pages of src, in this order (0-based). dest = a document uri to write the result
   * into (the same file, after editing); null = a new file in the cache. Returns the result's uri, or null.
   */
  fun keepPages(ctx: Context, src: String, pages: List<Int>, dest: String?): String? {
    if (pages.isEmpty()) return null
    val tmp = File(outDir(ctx, "pages"), "src-${System.currentTimeMillis()}.pdf")
    return try {
      PDFBoxResourceLoader.init(ctx.applicationContext)
      ctx.contentResolver.openInputStream(Uri.parse(src))?.use { input -> FileOutputStream(tmp).use { input.copyTo(it) } } ?: return null
      val out = File(outDir(ctx, "pages"), "pages-${System.currentTimeMillis()}.pdf")
      PDDocument.load(tmp).use { doc ->
        if (doc.isEncrypted) return null
        val n = doc.numberOfPages
        if (pages.any { it < 0 || it >= n }) return null
        PDDocument().use { fresh ->
          for (i in pages) fresh.importPage(doc.getPage(i))
          fresh.save(out)
        }
      }
      if (dest == null) return Uri.fromFile(out).toString()
      val os = ctx.contentResolver.openOutputStream(Uri.parse(dest), "wt") ?: return null
      os.use { o -> out.inputStream().use { it.copyTo(o) } }
      out.delete()
      dest
    } catch (e: Throwable) {
      null
    } finally {
      tmp.delete()
    }
  }

  /**
   * A copy with a diagonal, see-through text repeated over every page ("העתק – לשימוש הבנק בלבד").
   * The text is burnt into the page pictures, so it can't be removed. PDFs → PDF, pictures → JPEG.
   * Returns {uri, mime} of the copy in the cache, or null.
   */
  fun watermark(ctx: Context, src: String, mime: String, text: String, name: String): Map<String, Any?>? {
    return try {
      val dir = outDir(ctx, "watermark")
      val base = name.replace(Regex("[\\\\/:*?\"<>|]"), "_").replace(Regex("\\.[^.]+$"), "").ifBlank { "document" } + " - העתק"
      if (mime.startsWith("image/")) {
        val bmp = ScanEnhancer.loadImage(ctx, Uri.parse(src), 2000) ?: return null
        val marked = if (bmp.isMutable) bmp else bmp.copy(Bitmap.Config.ARGB_8888, true).also { bmp.recycle() }
        stamp(marked, text)
        val out = File(dir, "$base.jpg")
        FileOutputStream(out).use { marked.compress(Bitmap.CompressFormat.JPEG, 82, it) }
        marked.recycle()
        return mapOf("uri" to Uri.fromFile(out).toString(), "mime" to "image/jpeg")
      }
      val tmp = File(dir, "src-${System.currentTimeMillis()}.pdf")
      ctx.contentResolver.openInputStream(Uri.parse(src))?.use { input -> FileOutputStream(tmp).use { input.copyTo(it) } } ?: return null
      val jpegs = ArrayList<Triple<ByteArray, Int, Int>>()
      try {
        val pfd = ParcelFileDescriptor.open(tmp, ParcelFileDescriptor.MODE_READ_ONLY)
        val renderer = PdfRenderer(pfd)
        val rotations = ScanEnhancer.pageRotations(tmp, renderer.pageCount) ?: IntArray(renderer.pageCount)
        try {
          for (i in 0 until renderer.pageCount) {
            val page = renderer.openPage(i)
            try {
              val scale = 1800f / maxOf(page.width, page.height)
              val w = (page.width * scale).toInt().coerceAtLeast(1)
              val h = (page.height * scale).toInt().coerceAtLeast(1)
              val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
              bmp.eraseColor(Color.WHITE)
              page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_PRINT)
              val deg = ((rotations[i] % 360) + 360) % 360
              val rot = if (deg == 0) bmp else Bitmap.createBitmap(bmp, 0, 0, w, h, Matrix().apply { postRotate(deg.toFloat()) }, true)
              if (rot !== bmp) bmp.recycle()
              stamp(rot, text)
              jpegs.add(Triple(ScanEnhancer.toJpeg(rot, 80), rot.width, rot.height))
              rot.recycle()
            } finally {
              page.close()
            }
          }
        } finally {
          renderer.close()
          pfd.close()
        }
      } finally {
        tmp.delete()
      }
      if (jpegs.isEmpty()) return null
      val out = File(dir, "$base.pdf")
      FileOutputStream(out).use { ScanEnhancer.writePdf(it, jpegs) }
      mapOf("uri" to Uri.fromFile(out).toString(), "mime" to "application/pdf")
    } catch (e: Throwable) {
      null
    }
  }

  /** Draws the text diagonally, in rows over the whole picture (right-to-left, so Hebrew and dates read well). */
  private fun stamp(bmp: Bitmap, text: String) {
    val canvas = Canvas(bmp)
    val w = bmp.width.toFloat()
    val h = bmp.height.toFloat()
    val paint = TextPaint(TextPaint.ANTI_ALIAS_FLAG).apply {
      color = Color.argb(95, 200, 30, 30)
      textSize = minOf(w, h) / 17f
      isFakeBoldText = true
    }
    val line = "$text     $text     $text"
    val width = paint.measureText(line).toInt().coerceAtLeast(1)
    val layout = StaticLayout.Builder.obtain(line, 0, line.length, paint, width)
      .setAlignment(Layout.Alignment.ALIGN_CENTER)
      .setTextDirection(TextDirectionHeuristics.RTL)
      .setIncludePad(false)
      .build()
    val diag = Math.hypot(w.toDouble(), h.toDouble()).toFloat()
    val step = paint.textSize * 4.2f
    canvas.save()
    canvas.rotate(-30f, w / 2, h / 2)
    var y = h / 2 - diag / 2
    var row = 0
    while (y < h / 2 + diag / 2) {
      canvas.save()
      // shift every other row, so the text covers the page evenly
      canvas.translate(w / 2 - width / 2f + (if (row % 2 == 0) 0f else paint.textSize * 3), y)
      layout.draw(canvas)
      canvas.restore()
      y += step
      row++
    }
    canvas.restore()
  }
}

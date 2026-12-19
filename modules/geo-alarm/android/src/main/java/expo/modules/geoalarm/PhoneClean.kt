package expo.modules.geoalarm

import android.content.ContentUris
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.StatFs
import android.provider.MediaStore
import android.util.Size
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest

/**
 * 🧹 Cleaning the phone (1.56.0): the gallery (photos / videos via MediaStore), a "fingerprint" of each photo
 * (similar photos), sharpness and brightness (blurry / dark), exact duplicates, and big files in Downloads /
 * WhatsApp / Telegram (needs "all files access"). Everything is computed on the phone.
 */
object PhoneClean {
  /** {total, free} bytes of the phone's storage. */
  fun storage(): Map<String, Double> {
    val st = StatFs(Environment.getDataDirectory().path)
    return mapOf("total" to st.totalBytes.toDouble(), "free" to st.availableBytes.toDouble())
  }

  /** All photos (kind = "image") or videos ("video") as a JSON array: u, n, s, t (taken ms), w, h, p (folder path), d (video ms). */
  fun media(ctx: Context, kind: String): String {
    val video = kind == "video"
    val base = if (video) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI
    val cols = mutableListOf(
      MediaStore.MediaColumns._ID,
      MediaStore.MediaColumns.DISPLAY_NAME,
      MediaStore.MediaColumns.SIZE,
      MediaStore.MediaColumns.DATE_MODIFIED,
      MediaStore.MediaColumns.WIDTH,
      MediaStore.MediaColumns.HEIGHT,
      if (Build.VERSION.SDK_INT >= 29) MediaStore.MediaColumns.RELATIVE_PATH else MediaStore.MediaColumns.DATA,
      "datetaken",
    )
    if (video) cols.add(MediaStore.Video.VideoColumns.DURATION)
    val out = JSONArray()
    ctx.contentResolver.query(base, cols.toTypedArray(), null, null, "${MediaStore.MediaColumns.DATE_MODIFIED} DESC")?.use { c ->
      val iId = c.getColumnIndex(cols[0])
      val iName = c.getColumnIndex(cols[1])
      val iSize = c.getColumnIndex(cols[2])
      val iMod = c.getColumnIndex(cols[3])
      val iW = c.getColumnIndex(cols[4])
      val iH = c.getColumnIndex(cols[5])
      val iPath = c.getColumnIndex(cols[6])
      val iTaken = c.getColumnIndex("datetaken")
      val iDur = if (video) c.getColumnIndex(MediaStore.Video.VideoColumns.DURATION) else -1
      while (c.moveToNext()) {
        val id = c.getLong(iId)
        val o = JSONObject()
        o.put("u", ContentUris.withAppendedId(base, id).toString())
        o.put("i", id)
        o.put("n", c.getString(iName) ?: "")
        o.put("s", c.getLong(iSize))
        val mod = c.getLong(iMod) * 1000
        val taken = if (iTaken >= 0) c.getLong(iTaken) else 0L
        o.put("t", if (taken > 0) taken else mod)
        o.put("m", mod)
        o.put("w", c.getInt(iW))
        o.put("h", c.getInt(iH))
        o.put("p", c.getString(iPath) ?: "")
        if (iDur >= 0) o.put("d", c.getLong(iDur))
        out.put(o)
      }
    }
    return out.toString()
  }

  fun thumbFor(ctx: Context, uri: Uri, px: Int): Bitmap? = thumb(ctx, uri, px)

  private fun thumb(ctx: Context, uri: Uri, px: Int): Bitmap? {
    return try {
      if (Build.VERSION.SDK_INT >= 29) ctx.contentResolver.loadThumbnail(uri, Size(px, px), null)
      else {
        val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        ctx.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) }
        var sample = 1
        while (maxOf(opts.outWidth, opts.outHeight) / (sample * 2) >= px) sample *= 2
        ctx.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample }) }
      }
    } catch (e: Throwable) {
      null
    }
  }

  private fun gray(p: Int): Int = ((p shr 16 and 0xff) * 299 + (p shr 8 and 0xff) * 587 + (p and 0xff) * 114) / 1000

  /**
   * For each photo: h = 64-bit difference hash (hex) – close hashes = similar photos; b = sharpness
   * (variance of the Laplacian on a 256px copy, low = blurry); l = mean brightness 0–255. JSON array.
   */
  fun analyze(ctx: Context, uris: List<String>): String {
    val out = JSONArray()
    for (u in uris) {
      val o = JSONObject().put("u", u)
      val bmp = thumb(ctx, Uri.parse(u), 256)
      if (bmp == null) {
        out.put(o.put("x", 1))
        continue
      }
      try {
        // difference hash: 9×8 grayscale, each pixel brighter than its right neighbour = 1
        val small = Bitmap.createScaledBitmap(bmp, 9, 8, true)
        var hash = 0L
        for (y in 0 until 8) for (x in 0 until 8) {
          val a = gray(small.getPixel(x, y))
          val b = gray(small.getPixel(x + 1, y))
          hash = (hash shl 1) or (if (a > b) 1L else 0L)
        }
        small.recycle()
        o.put("h", java.lang.Long.toHexString(hash).padStart(16, '0'))
        // sharpness + brightness on up to 256px
        val w = bmp.width
        val h = bmp.height
        val px = IntArray(w * h)
        bmp.getPixels(px, 0, w, 0, 0, w, h)
        val g = IntArray(px.size) { gray(px[it]) }
        var sum = 0L
        for (v in g) sum += v
        var n = 0
        var mean = 0.0
        var m2 = 0.0
        for (y in 1 until h - 1) for (x in 1 until w - 1) {
          val i = y * w + x
          val lap = (4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w]).toDouble()
          n++
          val d = lap - mean
          mean += d / n
          m2 += d * (lap - mean)
        }
        o.put("b", if (n > 1) m2 / (n - 1) else 0.0)
        o.put("l", if (g.isNotEmpty()) sum.toDouble() / g.size else 0.0)
      } catch (e: Throwable) {
        o.put("x", 1)
      } finally {
        bmp.recycle()
      }
      out.put(o)
    }
    return out.toString()
  }

  /** Content fingerprint for exact duplicates: size + MD5 of the first 512 KB and the last 64 KB. {uri: hex} */
  fun fingerprints(ctx: Context, uris: List<String>): Map<String, String> {
    val out = HashMap<String, String>()
    for (u in uris) {
      try {
        val md = MessageDigest.getInstance("MD5")
        if (u.startsWith("/")) {
          // 1.58.0: a file path (Downloads / WhatsApp)
          val f = File(u)
          if (!f.isFile) continue
          android.os.ParcelFileDescriptor.open(f, android.os.ParcelFileDescriptor.MODE_READ_ONLY).use { pfd -> FileInputStreamHelper.read(pfd.fileDescriptor, f.length(), md) }
          md.update(f.length().toString().toByteArray())
        } else ctx.contentResolver.openFileDescriptor(Uri.parse(u), "r")?.use { pfd ->
          val size = pfd.statSize
          FileInputStreamHelper.read(pfd.fileDescriptor, size, md)
          md.update(size.toString().toByteArray())
        } ?: continue
        out[u] = md.digest().joinToString("") { "%02x".format(it) }
      } catch (e: Throwable) {
        // skipped
      }
    }
    return out
  }

  private object FileInputStreamHelper {
    fun read(fd: java.io.FileDescriptor, size: Long, md: MessageDigest) {
      java.io.FileInputStream(fd).channel.use { ch ->
        val head = java.nio.ByteBuffer.allocate(minOf(size, 512L * 1024).toInt())
        ch.read(head, 0)
        md.update(head.array(), 0, head.position())
        if (size > 576L * 1024) {
          val tail = java.nio.ByteBuffer.allocate(64 * 1024)
          ch.read(tail, size - 64 * 1024)
          md.update(tail.array(), 0, tail.position())
        }
      }
    }
  }

  /** A small picture of a video (or photo) for the lists, as a cached JPEG file uri. */
  fun thumbFile(ctx: Context, uri: String, px: Int): String? {
    val dir = File(ctx.cacheDir, "clean-thumbs").apply { mkdirs() }
    val f = File(dir, "${uri.hashCode()}-$px.jpg")
    if (f.exists()) return Uri.fromFile(f).toString()
    val bmp = thumb(ctx, Uri.parse(uri), px) ?: return null
    return try {
      FileOutputStream(f).use { bmp.compress(Bitmap.CompressFormat.JPEG, 80, it) }
      Uri.fromFile(f).toString()
    } catch (e: Throwable) {
      null
    } finally {
      bmp.recycle()
    }
  }

  // ---------------------------------------------------------------- files (Downloads / WhatsApp / Telegram)

  fun hasAllFiles(): Boolean = Build.VERSION.SDK_INT < 30 || Environment.isExternalStorageManager()

  /**
   * Files in Downloads, WhatsApp and Telegram (not photos/videos of the gallery's own folders): JSON array of
   * {f: path, n, s, m, k: kind (apk / doc / voice / video / image / audio / other), a: area (downloads / whatsapp / telegram)}.
   */
  fun files(ctx: Context): String {
    val pm = ctx.packageManager
    val root = Environment.getExternalStorageDirectory()
    val areas = listOf(
      "downloads" to File(root, Environment.DIRECTORY_DOWNLOADS),
      "whatsapp" to File(root, "Android/media/com.whatsapp/WhatsApp/Media"),
      "whatsapp" to File(root, "WhatsApp/Media"),
      "telegram" to File(root, "Telegram"),
      "telegram" to File(root, "Android/media/org.telegram.messenger"),
      // 22 (1.60.0): call recordings that phones save as files
      "recordings" to File(root, "Recordings/Call"),
      "recordings" to File(root, "Call"),
      "recordings" to File(root, "Sounds/CallRecord"),
      "recordings" to File(root, "Music/Recordings/Call Recordings"),
      "recordings" to File(root, "MIUI/sound_recorder/call_rec"),
    )
    val out = JSONArray()
    var count = 0
    for ((area, dir) in areas) {
      if (!dir.isDirectory) continue
      dir.walkTopDown().maxDepth(6).onEnter { !it.name.startsWith(".") }.forEach { f ->
        if (count >= 20000 || !f.isFile || f.name.startsWith(".")) return@forEach
        val ext = f.extension.lowercase()
        val path = f.path.lowercase()
        val kind = when {
          ext == "apk" || ext == "xapk" -> "apk"
          path.contains("voice notes") || ext == "opus" -> "voice"
          ext in listOf("mp4", "3gp", "mkv", "mov", "webm") -> "video"
          ext in listOf("jpg", "jpeg", "png", "webp", "gif", "heic") -> "image"
          ext in listOf("mp3", "m4a", "aac", "ogg", "wav", "amr") -> "audio"
          ext in listOf("pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "zip", "rar", "7z", "csv") -> "doc"
          else -> "other"
        }
        val o = JSONObject().put("f", f.path).put("n", f.name).put("s", f.length()).put("m", f.lastModified()).put("k", kind).put("a", area)
        // 1.58.0: an installer of an app that is already installed (same version or newer)
        if (kind == "apk" && ext == "apk") {
          try {
            val info = pm.getPackageArchiveInfo(f.path, 0)
            if (info != null) {
              val have = pm.getPackageInfo(info.packageName, 0)
              @Suppress("DEPRECATION")
              val newer = if (Build.VERSION.SDK_INT >= 28) have.longVersionCode >= info.longVersionCode else have.versionCode >= info.versionCode
              if (newer) o.put("i", 1)
            }
          } catch (e: Throwable) {
            // not installed
          }
        }
        out.put(o)
        count++
      }
    }
    return out.toString()
  }

  /** Deletes files for good (they are outside the gallery, so there is no trash). Returns how many were deleted. */
  fun deleteFiles(ctx: Context, paths: List<String>): Int {
    var n = 0
    val gone = ArrayList<String>()
    for (p in paths) {
      try {
        val f = File(p)
        if (f.isDirectory && f.path.count { it == '/' } > 4 && f.deleteRecursively()) {
          // 1.60.0: leftovers / thumbnail caches / empty folders
          n++
        } else if (f.isFile && f.delete()) {
          n++
          gone.add(p)
        }
      } catch (e: Throwable) {
        // skipped
      }
    }
    if (gone.isNotEmpty()) MediaScannerConnection.scanFile(ctx, gone.toTypedArray(), null, null)
    return n
  }

  // ---------------------------------------------------------------- 1.57.0: thumbnails + opening files outside the gallery

  /** A small picture of an image / video file (by path) for the files list, as a cached JPEG file uri. */
  fun fileThumb(ctx: Context, path: String, px: Int): String? {
    val dir = File(ctx.cacheDir, "clean-thumbs").apply { mkdirs() }
    val src = File(path)
    val f = File(dir, "f${path.hashCode()}-${src.lastModified()}-$px.jpg")
    if (f.exists()) return Uri.fromFile(f).toString()
    val ext = src.extension.lowercase()
    val video = ext in listOf("mp4", "3gp", "mkv", "mov", "webm")
    val bmp: Bitmap? = try {
      if (Build.VERSION.SDK_INT >= 29) {
        if (video) android.media.ThumbnailUtils.createVideoThumbnail(src, Size(px, px), null)
        else android.media.ThumbnailUtils.createImageThumbnail(src, Size(px, px), null)
      } else if (video) {
        @Suppress("DEPRECATION")
        android.media.ThumbnailUtils.createVideoThumbnail(path, MediaStore.Images.Thumbnails.MINI_KIND)
      } else {
        val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(path, opts)
        var sample = 1
        while (maxOf(opts.outWidth, opts.outHeight) / (sample * 2) >= px) sample *= 2
        BitmapFactory.decodeFile(path, BitmapFactory.Options().apply { inSampleSize = sample })
      }
    } catch (e: Throwable) {
      null
    }
    bmp ?: return null
    return try {
      FileOutputStream(f).use { bmp.compress(Bitmap.CompressFormat.JPEG, 80, it) }
      Uri.fromFile(f).toString()
    } catch (e: Throwable) {
      null
    } finally {
      bmp.recycle()
    }
  }

  private fun mimeOf(path: String): String {
    val ext = File(path).extension.lowercase()
    return android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "*/*"
  }

  /** content:// uri of a file on the phone's storage, from the media index (null when it isn't indexed). */
  private fun contentUriOf(ctx: Context, path: String): Uri? {
    return try {
      val files = MediaStore.Files.getContentUri("external")
      ctx.contentResolver.query(
        files,
        arrayOf(MediaStore.Files.FileColumns._ID, MediaStore.Files.FileColumns.MEDIA_TYPE),
        "${MediaStore.MediaColumns.DATA}=?",
        arrayOf(path),
        null
      )?.use { c ->
        if (!c.moveToFirst()) return null
        val id = c.getLong(0)
        val base = when (c.getInt(1)) {
          MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI
          MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
          MediaStore.Files.FileColumns.MEDIA_TYPE_AUDIO -> MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
          else -> files
        }
        ContentUris.withAppendedId(base, id)
      }
    } catch (e: Throwable) {
      null
    }
  }

  /** Opens a file (by path) in an app of the user's choice. Indexes it first if needed. done(true) when opened. */
  fun openFile(ctx: Context, path: String, done: (Boolean) -> Unit) {
    val mime = mimeOf(path)
    val uri = contentUriOf(ctx, path)
    if (uri != null) {
      done(DocumentsHelper.open(ctx, uri.toString(), mime))
      return
    }
    MediaScannerConnection.scanFile(ctx, arrayOf(path), arrayOf(mime)) { _, scanned ->
      done(scanned != null && DocumentsHelper.open(ctx, scanned.toString(), mime))
    }
  }
}

package app.gork.android

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.MediaStore
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Photos and videos for a chat, shot with the phone's own camera app, so Gork needs no camera permission. */
object Camera {
    fun newFile(ctx: Context, video: Boolean): File {
        val dir = File(ctx.cacheDir, "camera").apply { mkdirs() }
        val at = SimpleDateFormat("yyyy-MM-dd HH.mm.ss", Locale.US).format(Date())
        return File(dir, if (video) "Video $at.mp4" else "Photo $at.jpg")
    }

    fun uri(ctx: Context, file: File): Uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.files", file)

    fun intent(ctx: Context, file: File, video: Boolean): Intent =
        Intent(if (video) MediaStore.ACTION_VIDEO_CAPTURE else MediaStore.ACTION_IMAGE_CAPTURE)
            .putExtra(MediaStore.EXTRA_OUTPUT, uri(ctx, file))
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            // shortcut: recording stops near the server's 20 MB file limit (seconds, not minutes), raise both for longer videos.
            .apply { if (video) putExtra(MediaStore.EXTRA_SIZE_LIMIT, 19L * 1024 * 1024) }

    /** Keeps a shot that couldn't be uploaded: the camera app saved it only for Gork. */
    suspend fun toGallery(ctx: Context, file: File): Boolean = withContext(Dispatchers.IO) {
        val video = file.extension == "mp4"
        val cr = ctx.contentResolver
        val to = runCatching {
            cr.insert(if (video) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI, ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, file.name)
                put(MediaStore.MediaColumns.MIME_TYPE, if (video) "video/mp4" else "image/jpeg")
            })
        }.getOrNull() ?: return@withContext false
        runCatching { cr.openOutputStream(to)!!.use { o -> file.inputStream().use { it.copyTo(o) } } }
            .onFailure { runCatching { cr.delete(to, null, null) } }.isSuccess
    }
}

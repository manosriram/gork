package app.gork.android

import android.content.Intent
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.net.URL

// Photos a bot found in Immich (the server serves them at /api/photos/:id): square thumbnails, three to a row.

private val thumbs = LruCache<String, ImageBitmap>(90)

@Composable
fun PhotoGrid(photos: List<FileRef>) {
    val ctx = LocalContext.current
    Column(Modifier.padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        for (row in photos.chunked(3)) Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            for (p in row) Thumb(p, Modifier.weight(1f).aspectRatio(1f)) {
                runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(Api.base + p.url + "?size=preview"))) }
            }
            repeat(3 - row.size) { Spacer(Modifier.weight(1f)) } // a short last row keeps the same tile size
        }
    }
}

@Composable
private fun Thumb(p: FileRef, modifier: Modifier, open: () -> Unit) {
    val url = Api.base + p.url
    val image by produceState(thumbs.get(url), url) {
        if (value == null) value = withContext(Dispatchers.IO) {
            runCatching { URL(url).openStream().use(BitmapFactory::decodeStream)?.asImageBitmap() }.getOrNull()
        }?.also { thumbs.put(url, it) }
    }
    Box(modifier.clip(RoundedCornerShape(10.dp)).background(MaterialTheme.colorScheme.surfaceVariant).clickable(onClickLabel = "Open ${p.name}", onClick = open)) {
        image?.let { Image(it, p.name, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
    }
}

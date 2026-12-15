package app.gork.android

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Keyboard
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.Tab
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.URL

/** One open tab of the bots' shared browser: one per chat that used it. */
data class BrowserTab(val conversation: Int, val url: String, val title: String)

/** The page's size in CSS pixels (gorkd's viewport): screenshots and taps map onto it. */
private const val PAGE_W = 1280f
private const val PAGE_H = 860f
/** What the hidden text field holds between keystrokes, so Backspace on "empty" still registers. */
private const val SENTINEL = "​​"

/**
 * The bots' browser, live and hands-on: tap to click, drag to scroll, pinch to zoom, the keyboard button to type.
 * For a login, a captcha or a popup a bot can't get past. [prefer] is this chat's conversation, if it has a tab.
 */
@Composable
fun BrowserPage(prefer: Int?, back: () -> Unit) {
    val scope = rememberCoroutineScope()
    var tabs by remember { mutableStateOf<List<BrowserTab>?>(null) } // null: not loaded yet
    var shown by remember { mutableStateOf<Int?>(null) }
    var image by remember { mutableStateOf<ImageBitmap?>(null) }
    var pickTab by remember { mutableStateOf(false) }
    val sending = remember { Mutex() } // inputs go one after another, in order
    val tab = tabs?.firstOrNull { it.conversation == shown }

    fun send(body: JSONObject) {
        val id = shown ?: return
        scope.launch { sending.withLock { runCatching { Api.obj("api/browser/$id/input", "POST", body) } } }
    }

    // The tab list now and every few seconds; the picture every 0.7 s, working or idle.
    LaunchedEffect(Unit) {
        var n = 0
        while (true) {
            if (n % 4 == 0) runCatching { Api.arr("api/browser") }.onSuccess { a ->
                val list = (0 until a.length()).map { a.getJSONObject(it).let { j -> BrowserTab(j.getInt("conversation_id"), j.optString("url"), j.optString("title")) } }
                tabs = list
                if (list.none { it.conversation == shown }) { shown = (list.firstOrNull { it.conversation == prefer } ?: list.firstOrNull())?.conversation; image = null }
            }
            shown?.let { id -> shot(id)?.let { if (shown == id) image = it } }
            n++
            delay(700)
        }
    }

    Column(Modifier.fillMaxSize().background(Color.Black)) {
        // Top bar: back, where it is, tabs, keyboard.
        val keyboardFocus = remember { FocusRequester() }
        val keyboard = LocalSoftwareKeyboardController.current
        Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(back) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back", tint = Color.White) }
            Column(Modifier.weight(1f).padding(horizontal = 4.dp)) {
                Text(tab?.title?.ifBlank { null } ?: "Browser", color = Color.White, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                tab?.url?.let { Text(it, color = Color.White.copy(alpha = 0.6f), style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            }
            if ((tabs?.size ?: 0) > 1) Box {
                IconButton({ pickTab = true }) { Icon(Icons.Outlined.Tab, "${tabs!!.size} tabs", tint = Color.White) }
                DropdownMenu(pickTab, { pickTab = false }) {
                    for (t in tabs!!) DropdownMenuItem({ Text(t.title.ifBlank { t.url }, maxLines = 1, overflow = TextOverflow.Ellipsis) }, { shown = t.conversation; image = null; pickTab = false })
                }
            }
            if (tab != null) IconButton({ keyboardFocus.requestFocus(); keyboard?.show() }) { Icon(Icons.Outlined.Keyboard, "Type", tint = Color.White) }
        }

        // The phone keyboard types through a hidden field: what's added is typed, what's removed is Backspace.
        var field by remember { mutableStateOf(TextFieldValue(SENTINEL, TextRange(SENTINEL.length))) }
        BasicTextField(
            field,
            { v ->
                val t = v.text
                when {
                    t.length < SENTINEL.length -> repeat(SENTINEL.length - t.length) { send(JSONObject().put("type", "key").put("key", "Backspace")) }
                    t.startsWith(SENTINEL) && t.length > SENTINEL.length -> send(JSONObject().put("type", "type").put("text", t.removePrefix(SENTINEL)))
                }
                field = TextFieldValue(SENTINEL, TextRange(SENTINEL.length))
            },
            singleLine = true,
            // Password-style: no suggestions composing words (they'd fight the field reset), and typed passwords aren't learned.
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Go, autoCorrectEnabled = false),
            keyboardActions = KeyboardActions(onGo = { send(JSONObject().put("type", "key").put("key", "Enter")) }),
            modifier = Modifier.size(1.dp).focusRequester(keyboardFocus).graphicsLayer { alpha = 0f },
        )

        Box(Modifier.weight(1f).fillMaxWidth().clipToBounds(), contentAlignment = Alignment.Center) {
            when {
                tabs == null -> CircularProgressIndicator(color = Color.White)
                tab == null -> Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(32.dp)) {
                    Icon(Icons.Outlined.Language, null, tint = Color.White.copy(alpha = 0.5f), modifier = Modifier.size(36.dp))
                    Text("The browser is closed", color = Color.White, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 10.dp))
                    Text("It opens when a bot needs it, and closes after 15 minutes unused.", color = Color.White.copy(alpha = 0.6f),
                        style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 4.dp))
                }
                image == null -> CircularProgressIndicator(color = Color.White)
                else -> LivePage(image!!, onTap = { x, y -> send(JSONObject().put("type", "click").put("x", x).put("y", y)) },
                    onScroll = { dy -> send(JSONObject().put("type", "scroll").put("dy", dy)) })
            }
        }
    }
}

/** The screenshot, fitted to the screen. Tap clicks there; one-finger drag scrolls the page; pinch zooms, then drag pans. */
@Composable
private fun LivePage(image: ImageBitmap, onTap: (Float, Float) -> Unit, onScroll: (Float) -> Unit) {
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    var pending by remember { mutableFloatStateOf(0f) }
    var tapped by remember { mutableStateOf<Offset?>(null) }
    val scope = rememberCoroutineScope()
    BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        val density = LocalDensity.current
        val boxW = with(density) { maxWidth.toPx() }
        val boxH = with(density) { maxHeight.toPx() }
        val w = minOf(boxW, boxH * PAGE_W / PAGE_H)
        val h = w * PAGE_H / PAGE_W
        val left = (boxW - w) / 2
        val top = (boxH - h) / 2
        // Screen point → 0–1 across the page, undoing the zoom (origin top-left of the box).
        fun toPage(p: Offset): Offset? {
            val q = (p - offset) / scale
            val x = (q.x - left) / w
            val y = (q.y - top) / h
            return if (x in 0f..1f && y in 0f..1f) Offset(x, y) else null
        }
        // The picture alone is zoomed; the gestures sit on the box around it, so they get plain screen points and
        // toPage() undoes the zoom exactly once.
        Image(
            image, "The bot's browser", contentScale = ContentScale.Fit,
            modifier = Modifier.fillMaxSize()
                .graphicsLayer { scaleX = scale; scaleY = scale; translationX = offset.x; translationY = offset.y; transformOrigin = TransformOrigin(0f, 0f) },
        )
        // Where the last tap landed, for a moment: you see exactly what was clicked.
        tapped?.let { p ->
            val d = with(density) { 22.dp.toPx() }
            Box(Modifier.align(Alignment.TopStart).graphicsLayer { translationX = p.x - d / 2; translationY = p.y - d / 2 }
                .size(22.dp).border(2.dp, Color(0xFF4DA3FF), CircleShape).background(Color(0x334DA3FF), CircleShape))
        }
        Box(
            Modifier.fillMaxSize()
                .pointerInput(boxW, boxH) {
                    detectTapGestures(
                        onTap = { p ->
                            toPage(p)?.let {
                                onTap(it.x, it.y)
                                tapped = p
                                scope.launch { delay(600); if (tapped == p) tapped = null }
                            }
                        },
                        onDoubleTap = { scale = 1f; offset = Offset.Zero },
                    )
                }
                .pointerInput(boxW, boxH) {
                    detectTransformGestures { centroid, pan, zoom, _ ->
                        if (zoom != 1f || scale > 1f) {
                            val s = (scale * zoom).coerceIn(1f, 4f)
                            // Keep the pinch point under the fingers, and the picture on screen.
                            val o = centroid - (centroid - offset) * (s / scale) + pan
                            scale = s
                            offset = if (s == 1f) Offset.Zero else Offset(o.x.coerceIn(boxW * (1 - s), 0f), o.y.coerceIn(boxH * (1 - s), 0f))
                        } else {
                            // Not zoomed: the drag scrolls the page, in its own pixels, sent in small batches.
                            pending += -pan.y * PAGE_W / w
                            if (kotlin.math.abs(pending) > 40f) { val dy = pending; pending = 0f; scope.launch { onScroll(dy) } }
                        }
                    }
                },
        )
    }
}

/** A fresh screenshot of a chat's tab, decoded small enough for a phone. */
private suspend fun shot(conversation: Int): ImageBitmap? = withContext(Dispatchers.IO) {
    runCatching {
        URL("${Api.base}/api/browser/$conversation?fresh=1").openStream().use { s ->
            // 2x screenshots are 2560 wide; a phone shows ~1080-1440: half size is sharp and a quarter of the memory.
            BitmapFactory.decodeStream(s, null, BitmapFactory.Options().apply { inSampleSize = 2; inPreferredConfig = Bitmap.Config.ARGB_8888 })?.asImageBitmap()
        }
    }.getOrNull()
}

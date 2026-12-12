package app.gork.android

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.size
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.sin

// Port of the Mac app's AvatarArt (ui/Sources/Gork/Avatar.swift): same 50×50 art, faces on a 40×40 grid.
// ponytail: soft presets + antenna/cat/bear/bunny only; the older character sets draw as plain bodies.

fun hex(s: String): Color = runCatching { Color(android.graphics.Color.parseColor(if (s.startsWith("#")) s else "#$s")) }.getOrDefault(Color(0xFF888888))

private val ink = Color(0xFF1C1C1C)
private val shade = Color.Black.copy(alpha = 0.16f)
private val pink = Color(0xFFFF8FA3)
private val soft = setOf("sprout", "tuft", "bow", "halo", "none")
private const val HOP = 1.8f

@Composable
fun Avatar(bot: Bot, size: Dp = 40.dp, working: Boolean = false, modifier: Modifier = Modifier) {
    val t = if (working) {
        rememberInfiniteTransition(label = "hop").animateFloat(0f, 3 * HOP, infiniteRepeatable(tween((3 * HOP * 1000).toInt(), easing = LinearEasing), RepeatMode.Restart), label = "t").value
    } else null
    Canvas(modifier.size(size)) { drawAvatar(hex(bot.tone), bot.shape, bot.mood, bot.character, t) }
}

/** The avatar as a bitmap, for home-screen widgets (they can't run Compose drawing). */
fun avatarBitmap(bot: Bot, px: Int): android.graphics.Bitmap {
    val img = androidx.compose.ui.graphics.ImageBitmap(px, px)
    androidx.compose.ui.graphics.drawscope.CanvasDrawScope().draw(
        androidx.compose.ui.unit.Density(1f), androidx.compose.ui.unit.LayoutDirection.Ltr,
        androidx.compose.ui.graphics.Canvas(img), Size(px.toFloat(), px.toFloat()),
    ) { drawAvatar(hex(bot.tone), bot.shape, bot.mood, bot.character, null) }
    return img.asAndroidBitmap()
}

/** Squash-and-stretch hop, as on the Mac: up, land with a wobble, rest. */
private fun hop(t: Float): Triple<Float, Float, Float> {
    val p = (t % HOP) / HOP
    val (lift, sy) = when {
        p < 0.45f -> { val v = p / 0.45f * 2 - 1; (1 - v * v) to (1 + 0.1f * v * v) }
        p < 0.85f -> { val q = (p - 0.45f) / 0.4f; 0f to (1 - 0.25f * exp(-4 * q) * cos(3 * PI.toFloat() * q)) }
        else -> 0f to 1f
    }
    return Triple(lift, 1 + (1 - sy) * 0.8f, sy)
}

private fun DrawScope.drawAvatar(tone: Color, shape: String, mood: String, ch: String, t: Float?) {
    val k = size.width / 50f
    val (lift, sx, sy) = t?.let(::hop) ?: Triple(0f, 1f, 1f)
    translate(top = -size.width * 0.14f * lift) {
        scale(sx, sy, pivot = Offset(size.width / 2, size.height)) {
            scale(k, k, pivot = Offset.Zero) {
                val has = ch != "none"
                val head = if (has) Rect(4.5f, 9f, 45.5f, 50f) else Rect(0f, 0f, 50f, 50f)
                val wiggle = t?.let { 5f * sin(it * 2 * PI.toFloat() / HOP) } ?: 0f
                rotate(wiggle, pivot = Offset(25f, 45f)) { back(ch, tone) }
                val (path, center, width) = body(head, if (ch in soft) shape else "circle")
                drawPath(path, tone)
                val f = mapOf("sunny" to "cool")[ch] ?: mood
                val p = if (f == "blush") 0.72f else 0.7f
                val ph = (t ?: 0f) % 3 / 3
                val blink = if (t != null && ph > 0.88f && ph < 0.98f) maxOf(0.1f, abs(ph - 0.93f) / 0.05f) else 1f
                val fk = width * p / 40f
                translate(center.x - 20f, center.y - 20f) {
                    scale(fk, fk * blink, pivot = Offset(20f, 20f)) { face(f) }
                }
                front(ch)
            }
        }
    }
}

private fun rr(r: Rect, radius: Float) = Path().apply { addRoundRect(RoundRect(r, CornerRadius(radius))) }
private fun oval(r: Rect) = Path().apply { addOval(r) }

private fun body(r: Rect, shape: String): Triple<Path, Offset, Float> {
    val (x, y, w, h) = listOf(r.left, r.top, r.width, r.height)
    return when (shape) {
        "pebble" -> Rect(x, y + h * 0.12f, x + w, y + h).let { Triple(oval(it), Offset(it.center.x, it.center.y + h * 0.02f), w * 0.98f) }
        "bean" -> Rect(x, y + h * 0.16f, x + w, y + h * 0.96f).let { Triple(rr(it, it.height * 0.46f), it.center, w * 0.98f) }
        "egg" -> {
            val cx = r.center.x
            val p = Path().apply {
                moveTo(cx, y)
                cubicTo(cx + w * 0.3f, y, x + w * 0.91f, y + h * 0.3f, x + w * 0.91f, y + h * 0.6f)
                cubicTo(x + w * 0.91f, y + h * 0.86f, cx + w * 0.25f, y + h, cx, y + h)
                cubicTo(cx - w * 0.25f, y + h, x + w * 0.09f, y + h * 0.86f, x + w * 0.09f, y + h * 0.6f)
                cubicTo(x + w * 0.09f, y + h * 0.3f, cx - w * 0.3f, y, cx, y)
                close()
            }
            Triple(p, Offset(cx, y + h * 0.6f), w * 0.84f)
        }
        "dome" -> {
            val b = Rect(x, y + h * 0.04f, x + w, y + h)
            val p = Path().apply {
                addRoundRect(RoundRect(b, CornerRadius(w * 0.5f), CornerRadius(w * 0.5f), CornerRadius(w * 0.2f), CornerRadius(w * 0.2f)))
            }
            Triple(p, Offset(b.center.x, y + h * 0.6f), w * 0.96f)
        }
        "cloud" -> {
            val p = rr(Rect(x, y + h * 0.4f, x + w, y + h * 0.98f), h * 0.26f).apply {
                addOval(Rect(Offset(x + w * 0.04f, y + h * 0.22f), Size(w * 0.5f, h * 0.5f)))
                addOval(Rect(Offset(x + w * 0.32f, y + h * 0.06f), Size(w * 0.6f, h * 0.6f)))
            }
            Triple(p, Offset(r.center.x, y + h * 0.64f), w * 0.9f)
        }
        "tall" -> Rect(x + w * 0.13f, y, x + w * 0.87f, y + h).let { Triple(rr(it, it.width * 0.46f), Offset(it.center.x, y + h * 0.46f), w * 0.9f) }
        "squircle" -> Triple(rr(r, w * 0.32f), r.center, w)
        "blob", "flower" -> Triple(rr(r, w * 0.44f), r.center, w)
        else -> Triple(oval(r), r.center, w)
    }
}

// ---- drawing helpers, same names as the Mac version ----
private fun svg(d: String) = PathParser().parsePathString(d).toPath()
private fun DrawScope.fill(p: Path, c: Color) = drawPath(p, c)
private fun DrawScope.stroke(p: Path, c: Color, w: Float) = drawPath(p, c, style = Stroke(w, cap = StrokeCap.Round, join = StrokeJoin.Round))
private fun DrawScope.dot(x: Float, y: Float, r: Float, c: Color) = drawCircle(c, r, Offset(x, y))
private fun DrawScope.ell(x: Float, y: Float, rx: Float, ry: Float, c: Color, deg: Float = 0f, w: Float? = null) =
    rotate(deg, pivot = Offset(x, y)) {
        if (w == null) drawOval(c, Offset(x - rx, y - ry), Size(rx * 2, ry * 2))
        else drawOval(c, Offset(x - rx, y - ry), Size(rx * 2, ry * 2), style = Stroke(w))
    }

private fun DrawScope.face(f: String) {
    when (f) {
        "dots" -> { dot(14f, 17f, 3.2f, ink); dot(26f, 17f, 3.2f, ink); stroke(svg("M16 26 Q20 29 24 26"), ink, 2.6f) }
        "wink" -> { dot(14f, 17f, 3.2f, ink); stroke(svg("M23 17 L29 17"), ink, 2.6f); stroke(svg("M14 25 Q20 31 26 25"), ink, 2.6f) }
        "cool" -> {
            drawRoundRect(ink, Offset(9f, 14f), Size(9f, 6f), CornerRadius(2.5f)); drawRoundRect(ink, Offset(22f, 14f), Size(9f, 6f), CornerRadius(2.5f))
            stroke(svg("M18 17 L22 17"), ink, 2f); stroke(svg("M15 26 L25 26"), ink, 2.6f)
        }
        "blush" -> {
            dot(14f, 18f, 2.9f, ink); dot(26f, 18f, 2.9f, ink); dot(14.8f, 17f, 0.9f, Color.White); dot(26.8f, 17f, 0.9f, Color.White)
            ell(9.5f, 24f, 3f, 1.8f, pink.copy(alpha = 0.8f)); ell(30.5f, 24f, 3f, 1.8f, pink.copy(alpha = 0.8f))
            stroke(svg("M16 24 Q18 27 20 24 Q22 27 24 24"), ink, 2f)
        }
        "sleepy" -> { stroke(svg("M10 18 Q14 22 18 18"), ink, 2.4f); stroke(svg("M22 18 Q26 22 30 18"), ink, 2.4f); drawCircle(ink, 2.2f, Offset(20f, 27f), style = Stroke(2f)) }
        "smile" -> {
            dot(14f, 16f, 3.2f, ink); dot(26f, 16f, 3.2f, ink)
            fill(svg("M13 22.5 Q20 22 27 22.5 Q26.5 31 20 31 Q13.5 31 13 22.5 Z"), ink); ell(20f, 28.4f, 3.6f, 1.9f, pink)
        }
        "starry" -> {
            dot(13.5f, 17.5f, 4.6f, ink); dot(26.5f, 17.5f, 4.6f, ink); dot(15f, 15.8f, 1.6f, Color.White); dot(28f, 15.8f, 1.6f, Color.White)
            dot(12.2f, 19.4f, 0.8f, Color.White); dot(25.2f, 19.4f, 0.8f, Color.White); stroke(svg("M17 25.5 Q20 28.5 23 25.5"), ink, 2.4f)
            ell(7.5f, 24f, 3f, 1.8f, pink.copy(alpha = 0.75f)); ell(32.5f, 24f, 3f, 1.8f, pink.copy(alpha = 0.75f))
        }
        "content" -> { stroke(svg("M10.5 17.5 L17.5 17.5"), ink, 2.6f); stroke(svg("M22.5 17.5 L29.5 17.5"), ink, 2.6f); stroke(svg("M15 24 Q20 29 25 24"), ink, 2.6f) }
        "shy" -> {
            stroke(svg("M11 18 Q14 14 17 18"), ink, 2.6f); stroke(svg("M23 18 Q26 14 29 18"), ink, 2.6f); stroke(svg("M17.5 24.5 Q20 27 22.5 24.5"), ink, 2.4f)
            ell(9f, 23f, 3.4f, 2f, pink.copy(alpha = 0.8f)); ell(31f, 23f, 3.4f, 2f, pink.copy(alpha = 0.8f))
        }
        "surprised" -> { dot(14f, 16.5f, 3.2f, ink); dot(26f, 16.5f, 3.2f, ink); ell(20f, 26.5f, 2.8f, 3.2f, ink) }
        else -> { stroke(svg("M11 18 Q14 14 17 18"), ink, 2.6f); stroke(svg("M23 18 Q26 14 29 18"), ink, 2.6f); stroke(svg("M14 25 Q20 31 26 25"), ink, 2.6f) }
    }
}

private fun DrawScope.back(ch: String, tone: Color) {
    when (ch) {
        "sprout" -> { stroke(svg("M25 12 Q25 8 25.5 5.5"), hex("#2F9E44"), 2.2f); ell(20.6f, 5f, 5f, 2.8f, hex("#51CF66"), -28f); ell(30.4f, 4.6f, 5f, 2.8f, hex("#69DB7C"), 24f) }
        "tuft" -> for ((x, y, r) in listOf(Triple(18.5f, 12.5f, 5.6f), Triple(25f, 9f, 6.6f), Triple(31.5f, 12.5f, 5.6f))) { dot(x, y, r, tone); dot(x, y, r, Color.Black.copy(alpha = 0.09f)) }
        "halo" -> ell(25f, 4.8f, 11.5f, 3.2f, hex("#FCC419"), w = 2.8f)
        "cat" -> { fill(svg("M7 26 L9 3 L24 13 Z"), tone); fill(svg("M43 26 L41 3 L26 13 Z"), tone); fill(svg("M11 18 L12 9 L18 13 Z"), shade); fill(svg("M39 18 L38 9 L32 13 Z"), shade) }
        "bear" -> { dot(11f, 12f, 7.5f, tone); dot(39f, 12f, 7.5f, tone); dot(11f, 12f, 3.8f, shade); dot(39f, 12f, 3.8f, shade) }
        "bunny" -> { ell(17f, 9f, 5f, 10f, tone, -12f); ell(33f, 9f, 5f, 10f, tone, 12f); ell(17f, 9f, 2.2f, 6.5f, shade, -12f); ell(33f, 9f, 2.2f, 6.5f, shade, 12f) }
        "antenna" -> {
            stroke(svg("M25 10 L25 3"), ink, 2f); dot(25f, 3f, 3f, hex("#FF6B6B"))
            drawRoundRect(ink, Offset(0.5f, 25f), Size(5f, 10f), CornerRadius(2f)); drawRoundRect(ink, Offset(44.5f, 25f), Size(5f, 10f), CornerRadius(2f))
        }
    }
}

private fun DrawScope.front(ch: String) {
    if (ch == "bow") {
        val bow = hex("#FF6B9A")
        ell(33.2f, 10f, 5.4f, 3.9f, bow, -18f); ell(43.8f, 10f, 5.4f, 3.9f, bow, 18f); dot(38.5f, 10.6f, 2.8f, hex("#E8457A"))
    }
}

/** Peekaboo logo: a bot peeking up from the bottom edge of a teal tile. */
@Composable
fun Logo(size: Dp = 26.dp) {
    Canvas(Modifier.size(size)) {
        val s = this.size.width
        drawRoundRect(hex("#12B8A6"), size = this.size, cornerRadius = CornerRadius(s * 0.26f))
        val head = Rect(s * 0.2f, s * 0.42f, s * 0.8f, s * 1.02f)
        drawLine(Color(0xFFFFF4E0), Offset(s / 2, head.top), Offset(s / 2, s * 0.26f), s * 0.05f, StrokeCap.Round)
        drawCircle(hex("#FF8A3D"), s * 0.07f, Offset(s / 2, s * 0.24f))
        drawRoundRect(Color(0xFFFFF4E0), head.topLeft, head.size, CornerRadius(s * 0.24f))
        drawCircle(ink, s * 0.055f, Offset(s * 0.4f, s * 0.62f)); drawCircle(ink, s * 0.055f, Offset(s * 0.6f, s * 0.62f))
    }
}

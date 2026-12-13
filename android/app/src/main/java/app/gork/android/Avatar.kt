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
import androidx.compose.ui.graphics.drawscope.clipPath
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
// Snack doodles (the current style) are the same data as AvatarArt.snacks on the Mac; keep the two in step.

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
    val dark = androidx.compose.foundation.isSystemInDarkTheme()
    Canvas(modifier.size(size)) { drawAvatar(hex(bot.tone), bot.shape, bot.mood, bot.character, t, dark) }
}

/** The avatar as a bitmap, for home-screen widgets (they can't run Compose drawing). */
fun avatarBitmap(bot: Bot, px: Int, dark: Boolean = false): android.graphics.Bitmap {
    val img = androidx.compose.ui.graphics.ImageBitmap(px, px)
    androidx.compose.ui.graphics.drawscope.CanvasDrawScope().draw(
        androidx.compose.ui.unit.Density(1f), androidx.compose.ui.unit.LayoutDirection.Ltr,
        androidx.compose.ui.graphics.Canvas(img), Size(px.toFloat(), px.toFloat()),
    ) { drawAvatar(hex(bot.tone), bot.shape, bot.mood, bot.character, null, dark) }
    return img.asAndroidBitmap()
}

/** Squash-and-stretch hop, same curve as the Mac: crouch, up, land with a wobble. Every phase starts and ends at rest shape, so nothing jumps. */
private fun hop(t: Float): Triple<Float, Float, Float> {
    val p = (t % HOP) / HOP
    val pi = PI.toFloat()
    val (lift, sy) = when {
        p < 0.12f -> { val s = sin(pi * p / 0.12f); 0f to (1 - 0.1f * s * s) }
        p < 0.57f -> { val q = (p - 0.12f) / 0.45f; val v = 1 - 2 * q; (4 * q * (1 - q)) to (1 + 0.12f * v * v * sin(pi * q)) }
        else -> { val q = (p - 0.57f) / 0.43f; 0f to (1 - 0.22f * exp(-4 * q) * sin(3 * pi * q)) }
    }
    return Triple(lift, 1 + (1 - sy) * 0.8f, sy)
}

private fun DrawScope.drawAvatar(tone: Color, shape: String, mood: String, ch: String, t: Float?, dark: Boolean = false) {
    val k = size.width / 50f
    val (lift, sx, sy) = t?.let(::hop) ?: Triple(0f, 1f, 1f)
    translate(top = -size.width * 0.14f * lift) {
        scale(sx, sy, pivot = Offset(size.width / 2, size.height)) {
            scale(k, k, pivot = Offset.Zero) {
                snackById[ch]?.let { return@scale snack(it, mood, t, if (dark) Color(0xFFF2EFEA) else ink) }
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

// ---- Snack doodles: a wobbly ink line over an off-register fill, on a 100×100 grid ----
private class Face(val x: Float, val y: Float, val gap: Float)
private class Snack(
    val id: String, val label: String, val tone: String, val parts: List<Pair<String, String?>>, val face: Face,
    val dots: List<Triple<Float, Float, Float>> = emptyList(), val lines: List<String> = emptyList(), val marks: List<Pair<String, String>> = emptyList(),
)
private val snacks = listOf(
    Snack("orange", "Orange", "#FFB27A", listOf("M50 24 C69 23 83 37 82 56 C81 75 68 87 49 86 C31 86 18 74 18 56 C18 37 32 24 50 24Z" to "#FFB27A", "M50 24 C51 15 59 10 68 12 C65 20 58 25 50 24Z" to "#9FE08A"), Face(50f, 56f, 13f)),
    Snack("onigiri", "Onigiri", "#E9E4DA", listOf("M50 16 C57 15 86 64 85 75 C84 85 17 86 15 75 C14 65 43 16 50 16Z" to "#E9E4DA", "M37 63 H63 V85 H37 Z" to "#4A6B57"), Face(50f, 43f, 13f)),
    Snack("avocado", "Avocado", "#7CC45A", listOf("M50 13 C64 13 70 29 76 46 C84 70 72 89 50 89 C28 89 16 70 24 46 C30 29 36 13 50 13Z" to "#7CC45A", "M50 22 C59 22 63 33 68 48 C74 67 66 80 50 80 C34 80 26 67 32 48 C37 33 41 22 50 22Z" to "#DDF3B4", "M50 57 C57 57 61 62 61 68 C61 74 56 78 50 78 C44 78 39 74 39 68 C39 62 43 57 50 57Z" to "#C99064"), Face(50f, 40f, 9f)),
    Snack("strawberry", "Strawberry", "#FF98AB", listOf("M50 87 C30 81 17 60 21 43 C25 29 40 27 50 33 C60 27 75 29 79 43 C83 60 70 81 50 87Z" to "#FF98AB", "M34 31 L42 21 L50 29 L58 21 L66 31 L56 35 L50 31 L44 35 Z" to "#9FE08A"), Face(50f, 53f, 12f),
          dots = listOf(Triple(32f, 49f, 1.3f), Triple(68f, 49f, 1.3f), Triple(40f, 74f, 1.3f), Triple(60f, 74f, 1.3f), Triple(30f, 62f, 1.3f), Triple(70f, 62f, 1.3f), Triple(50f, 81f, 1.3f))),
    Snack("boba", "Boba", "#C9B8FF", listOf("M56 24 L62 7" to null, "M29 35 H71 L66 86 C66 89 63 90 60 90 H40 C37 90 34 89 34 86 Z" to "#E3DAFF", "M25 29 C25 25 28 23 31 23 H69 C72 23 75 25 75 29 V35 H25 Z" to "#C9B8FF"), Face(50f, 51f, 11f),
          dots = listOf(Triple(42f, 80f, 3.2f), Triple(50f, 82f, 3.2f), Triple(58f, 80f, 3.2f), Triple(46f, 73f, 3.2f), Triple(55f, 73f, 3.2f))),
    Snack("toast", "Toast", "#F2BE7E", listOf("M24 44 C14 40 16 22 32 20 C40 14 60 14 68 20 C84 22 86 40 76 44 V82 C76 86 73 88 69 88 H31 C27 88 24 86 24 82 Z" to "#F2BE7E", "M31 47 C24 44 25 30 36 28 C42 23 58 23 64 28 C75 30 76 44 69 47 V79 H31 Z" to "#FFE9C2"), Face(50f, 54f, 12f)),
    Snack("donut", "Donut", "#FFC7DE", listOf("M50 18 C70 18 86 34 86 54 C86 74 70 88 50 88 C30 88 14 74 14 54 C14 34 30 18 50 18Z" to "#E9B27C", "M50 22 C68 22 82 34 82 50 C82 60 76 62 72 58 C68 64 62 60 58 64 C52 68 46 62 42 66 C36 68 32 62 28 64 C22 64 18 58 18 50 C18 34 32 22 50 22Z" to "#FFC7DE"), Face(50f, 42f, 11f),
          marks = listOf("M30 34 L34 31 M64 30 L68 33 M72 44 L73 48 M26 46 L28 42" to "#7FA8FF", "M40 28 L44 29 M58 52 L61 55" to "#FFD166")),
    Snack("egg", "Fried egg", "#FFD166", listOf("M22 52 C14 38 26 20 44 22 C56 12 78 18 80 36 C92 46 86 70 70 74 C62 88 38 88 30 76 C18 72 16 62 22 52Z" to "#FFFFFF", "M50 34 C62 34 70 42 70 54 C70 66 62 74 50 74 C38 74 30 66 30 54 C30 42 38 34 50 34Z" to "#FFD166"), Face(50f, 52f, 8f)),
    Snack("bao", "Bao", "#FFF0DC", listOf("M14 70 C14 44 30 28 50 28 C70 28 86 44 86 70 C86 80 78 84 50 84 C22 84 14 80 14 70Z" to "#FFF0DC"), Face(50f, 62f, 12f),
          lines = listOf("M50 28 C46 34 44 40 44 44 M50 28 C54 34 56 40 56 44 M50 28 C40 30 34 36 32 42 M50 28 C60 30 66 36 68 42")),
    Snack("cupcake", "Cupcake", "#FFC7DE", listOf("M26 56 H74 L68 86 C68 88 66 90 64 90 H36 C34 90 32 88 32 86 Z" to "#A8D8FF", "M20 56 C14 48 22 36 32 38 C32 26 46 22 52 30 C58 22 74 26 70 38 C80 36 86 48 80 56 Z" to "#FFC7DE", "M54 22 C54 16 60 14 63 18 C66 22 62 27 58 26 C56 26 54 24 54 22Z" to "#FF8787"), Face(50f, 43f, 10f),
          lines = listOf("M40 60 L42 86 M50 60 V88 M60 60 L58 86")),
    )
private val snackById = snacks.associateBy { it.id }

/** The avatars the bot editor offers: each snack with its own mood, like the Mac editor. (id, label, tone, mood) */
val snackPresets: List<List<String>> = listOf("happy", "smile", "dots", "shy", "starry", "content", "blush", "sleepy", "wink", "surprised")
    .zip(snacks) { mood, s -> listOf(s.id, s.label, s.tone, mood) }

private fun DrawScope.snack(s: Snack, mood: String, t: Float?, line: Color) = scale(0.5f, 0.5f, pivot = Offset.Zero) {
    for ((d, fill) in s.parts) {
        val p = svg(d)
        if (fill != null) translate(3.5f, 3.5f) { drawPath(p, hex(fill)) }
        stroke(p, line, 2.6f)
    }
    for ((x, y, r) in s.dots) dot(x, y, r, ink)
    for (d in s.lines) stroke(svg(d), line, 2.6f)
    for ((d, c) in s.marks) stroke(svg(d), hex(c), 2.6f)
    // The mood's face (40×40 grid, eyes 6 either side of x 20 at y 17), blinking while working.
    val ph = (t ?: 0f) % 3 / 3
    val blink = if (t != null && ph > 0.88f && ph < 0.98f) maxOf(0.1f, abs(ph - 0.93f) / 0.05f) else 1f
    val k = s.face.gap / 10 // the design's eye size, as on the Mac
    translate(s.face.x - 20f, s.face.y - 17f) { scale(k, k * blink, pivot = Offset(20f, 17f)) { face(mood) } }
}

/** Peekaboo orange logo: Gork, the orange snack doodle, rising from the bottom of a teal tile (as on the Mac). */
@Composable
fun Logo(size: Dp = 26.dp) {
    Canvas(Modifier.size(size)) {
        val k = this.size.width / 100f
        scale(k, k, pivot = Offset.Zero) {
            val tile = Path().apply { addRoundRect(RoundRect(Rect(0f, 0f, 100f, 100f), CornerRadius(23f))) }
            drawPath(tile, hex("#12B8A6"))
            clipPath(tile) {
                translate(-12.5f, 20f) {
                    scale(1.25f, 1.25f, pivot = Offset.Zero) {
                        for ((d, fill) in listOf(LOGO_ORANGE to "#FFB27A", LOGO_LEAF to "#9FE08A")) {
                            val p = svg(d)
                            translate(3.5f, 3.5f) { drawPath(p, hex(fill)) }
                            stroke(p, ink, 2.8f)
                        }
                        for (x in listOf(37f, 63f)) {
                            ell(if (x < 50) 32f else 68f, 63f, 4.5f, 2.6f, hex("#FF7A9A").copy(alpha = 0.45f))
                            dot(x, 56f, 4.2f, ink); dot(x + 1.4f, 54.5f, 1.5f, Color.White)
                        }
                        stroke(svg("M46 62 Q50 66 54 62"), ink, 2.4f)
                    }
                }
            }
        }
    }
}
private const val LOGO_ORANGE = "M50 24 C69 23 83 37 82 56 C81 75 68 87 49 86 C31 86 18 74 18 56 C18 37 32 24 50 24Z"
private const val LOGO_LEAF = "M50 24 C51 15 59 10 68 12 C65 20 58 25 50 24Z"

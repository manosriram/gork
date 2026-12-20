package app.gork.android

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.DrawStyle
import androidx.compose.ui.graphics.drawscope.Fill
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.unit.Dp
import kotlinx.coroutines.delay
import kotlin.math.PI
import kotlin.math.max
import kotlin.math.min
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/** Clay avatars: a soft gradient body (one of seven shapes) with its face cut out of it.
 *  Units: a 224×224 box centred on 0. Same spec as the Mac's ClayAvatar.swift; keep the two in step. */
object Clay {
    class Tone(val name: String, val stops: List<String>) { val hex get() = stops[2] }
    /** Four glossy pastels, three shiny brights, then two flat mattes. A bot's tone is one of these hexes. Sky is Gork's alone (see `gork`).
     *  stops: highlight, light, base, rim. The shine is a near-white highlight; a matte's highlight sits close to its base. */
    val pastels = listOf(
        Tone("Mint", listOf("#E2F7EC", "#B3EAD0", "#8FDDB9", "#4F9A78")),
        Tone("Lilac", listOf("#EEE8FD", "#D2C4FB", "#B9A5F7", "#7A68B8")),
        Tone("Peach", listOf("#FDEEE2", "#FBD3B4", "#F7BB8F", "#B8794D")),
        Tone("Blush", listOf("#FDE8F1", "#F9C4DA", "#F3A6C5", "#B06486")),
    )
    val brights = listOf(
        Tone("Coral", listOf("#FFE1DA", "#FF8C78", "#FF5E4D", "#B8322A")),
        Tone("Lemon", listOf("#FFF8D2", "#FFE45C", "#FFD21F", "#B88A00")),
        Tone("Emerald", listOf("#D4FAE4", "#52E092", "#1FC96B", "#0B7F41")),
    )
    val mattes = listOf(
        Tone("Navy", listOf("#4A5A7A", "#3A4A6A", "#33425F", "#24304A")),
        Tone("Graphite", listOf("#5A5A60", "#47474D", "#3D3D42", "#2A2A2E")),
    )
    val tones = pastels + brights + mattes
    /** Gork's own colour, light blue, which no other bot can pick: gorkd refuses its hex, and other bots' tones snap to the rest. */
    val gork = Tone("Sky", listOf("#E4F1FD", "#B8D9FA", "#98C6F5", "#5F8CC0"))
    /** The shapes the editor offers: each is a pair of brackets on the face (BracketFace's brackets). */
    val shapes = listOf("circle" to "Square", "pebble" to "Round", "squircle" to "Curly", "capsule" to "Pointy")
    /** The faces a bot can pick, by the mood ids gorkd accepts. None has a mouth: a bot that wore one shows Calm. Gork wears "attentive", which no other bot can. */
    val faces = listOf("dots" to "Calm", "happy" to "Happy", "wink" to "Wink", "content" to "Content", "cool" to "Cool",
        "starry" to "Starry", "shy" to "Shy", "blush" to "Blush", "sleepy" to "Sleepy")

    /** The bot's tone, or the nearest of the nine for one saved before clay. Gork is always light blue. */
    fun tone(hex: String, master: Boolean = false): Tone {
        if (master) return gork
        tones.firstOrNull { it.hex.equals(hex, ignoreCase = true) }?.let { return it }
        val v = rgb(hex)
        return tones.minBy { t -> rgb(t.hex).zip(v).sumOf { (a, b) -> (a - b) * (a - b) } }
    }
    /** The shape a bot wears: one of the four, with older shapes folded onto the nearest brackets. */
    fun shape(s: String) = if (shapes.any { it.first == s }) s else mapOf("cloud" to "pebble", "bean" to "pebble", "blob" to "pebble", "egg" to "pebble",
        "droplet" to "squircle", "flower" to "squircle", "tall" to "capsule", "dome" to "capsule")[s] ?: "circle"
    fun mood(m: String) = if (faces.any { it.first == m }) m else "dots"
    private fun rgb(h: String): List<Int> { val v = h.trimStart('#').toLongOrNull(16) ?: 0; return listOf((v shr 16 and 255).toInt(), (v shr 8 and 255).toInt(), (v and 255).toInt()) }

    sealed class Mark {
        /** A pill cut out at (x, y), w×h, turned rot degrees. Eyes blink and look around; the rest (mouths, sparkles) stay put. */
        class Pill(val x: Float, val y: Float, val w: Float, val h: Float, val rot: Float = 0f, val eye: Boolean = true) : Mark()
        /** A stroked curve cut out, from (x0, y0) through control (cx, cy) to (x1, y1): closed or smiling eyes, mouths. */
        class Arc(val x0: Float, val y0: Float, val cx: Float, val cy: Float, val x1: Float, val y1: Float) : Mark()
        /** A pink cheek painted on top. */
        class Blush(val x: Float, val y: Float) : Mark()
    }
    private fun p(x: Number, y: Number, w: Number, h: Number, rot: Number = 0, eye: Boolean = true) = Mark.Pill(x.toFloat(), y.toFloat(), w.toFloat(), h.toFloat(), rot.toFloat(), eye)
    private fun a(vararg v: Number) = v.map { it.toFloat() }.let { Mark.Arc(it[0], it[1], it[2], it[3], it[4], it[5]) }
    fun face(mood: String): List<Mark> {
        val calm = listOf(p(-28, -8, 20, 40), p(28, -8, 20, 40))
        return when (mood) {
            "attentive" -> listOf(p(-17, -9, 21, 44, -6), p(37, -13, 21, 44, -5))
            "happy" -> listOf(a(-46, 0, -30, -22, -14, 0), a(14, 0, 30, -22, 46, 0))
            "wink" -> listOf(p(-28, -8, 20, 40), a(14, -4, 30, -20, 46, -4))
            "content" -> listOf(a(-46, -8, -30, 10, -14, -8), a(14, -8, 30, 10, 46, -8))
            "cool" -> listOf(p(-30, -4, 34, 14, 4), p(30, -4, 34, 14, -4))
            "starry" -> listOf(-30, 30).flatMap { x -> listOf(p(x, -8, 9, 34, 0, false), p(x, -8, 9, 34, 90, false)) }
            "shy" -> listOf(p(-30, 6, 16, 26, 8), p(22, 10, 16, 26, 8), Mark.Blush(-52f, 38f), Mark.Blush(44f, 42f))
            "blush" -> calm + listOf(Mark.Blush(-50f, 30f), Mark.Blush(50f, 30f))
            "sleepy" -> listOf(p(-30, 4, 32, 10, 0, false), p(30, 4, 32, 10, 0, false))
            else -> calm
        }
    }

    private val squircle = Path().apply {
        // A superellipse (n = 4): flatter sides than a circle, rounder corners than a square.
        for (i in 0 until 64) {
            val a = i / 64.0 * 2 * PI; val c = cos(a); val s = sin(a)
            val x = (98 * Math.copySign(sqrt(abs(c)), c)).toFloat(); val y = (98 * Math.copySign(sqrt(abs(s)), s)).toFloat()
            if (i == 0) moveTo(x, y) else lineTo(x, y)
        }
        close()
    }
    private val hexagon = Path().apply {
        for (i in 0 until 6) {
            val a = PI / 6 + i * PI / 3; val x = (88 * cos(a)).toFloat(); val y = (88 * sin(a)).toFloat()
            if (i == 0) moveTo(x, y) else lineTo(x, y)
        }
        close()
    }
    private val droplet = Path().apply {
        moveTo(0f, -110f)
        cubicTo(30f, -70f, 82f, -34f, 82f, 26f)
        cubicTo(82f, 71.3f, 45.3f, 108f, 0f, 108f)
        cubicTo(-45.3f, 108f, -82f, 71.3f, -82f, 26f)
        cubicTo(-82f, -34f, -30f, -70f, 0f, -110f)
        close()
    }

    /** pad > 0 grows the body by that many units all round (stroking every part of it), for a ring that hugs the shape. */
    private fun DrawScope.body(shape: String, brush: Brush, pad: Float = 0f) {
        fun both(draw: (DrawStyle) -> Unit) { draw(Fill); if (pad > 0) draw(Stroke(pad * 2, join = StrokeJoin.Round)) }
        when (shape) {
            "pebble" -> rotate(-8f, Offset.Zero) { both { drawOval(brush, Offset(-108f, -90f), Size(216f, 180f), style = it) } }
            "squircle" -> both { drawPath(squircle, brush, style = it) }
            "capsule" -> both { drawRoundRect(brush, Offset(-82f, -106f), Size(164f, 212f), CornerRadius(82f), style = it) }
            "cloud" -> for ((x, y, r) in listOf(Triple(-58f, 22f, 52f), Triple(58f, 22f, 52f), Triple(-22f, -22f, 62f), Triple(30f, -30f, 56f), Triple(0f, 34f, 62f)))
                both { drawCircle(brush, r, Offset(x, y), style = it) }
            // Rounded by stroking the outline with a wide round join over the fill.
            "hexagon" -> { drawPath(hexagon, brush); drawPath(hexagon, brush, style = Stroke(34f + pad * 2, join = StrokeJoin.Round)) }
            "droplet" -> both { drawPath(droplet, brush, style = it) }
            else -> both { drawCircle(brush, 100f, Offset.Zero, style = it) }
        }
    }

    /** The body's silhouette in [color], grown by [pad] units: layered behind an avatar, a ring the shape of the bot. */
    fun DrawScope.drawHalo(shape: String, color: Color, pad: Float) {
        val k = size.minDimension / 224f
        withTransform({ translate(size.width / 2, size.height / 2); scale(k, k, Offset.Zero) }) { body(shape, SolidColor(color), pad) }
    }

    /** Incognito: the bot washes out to plain grey, its face in dark ink. */
    val incognito = Tone("Incognito", listOf("#F4F4F6", "#DCDCE1", "#C3C4CB", "#80828C"))

    /** The face is cut out, so it shows the ground behind. On a light ground that's pale on pale for the pastels:
     *  there it's painted in dark ink instead (Gork is a pastel too). */
    fun ink(tone: Tone, dark: Boolean): Color? =
        if (!dark && (tone.name == gork.name || (pastels + brights).any { it.hex == tone.hex })) hex("#26262C") else null // brights are light enough to need it too

    /** blink: 1 open … 0 shut. look: -1 … 1, eyes sideways. bob: units up/down. */
    fun DrawScope.drawClay(tone: Tone, shape: String, marks: List<Mark>, ink: Color? = null, blink: Float = 1f, look: Float = 0f, bob: Float = 0f) {
        val mark = ink ?: Color.Black
        val blend = if (ink == null) BlendMode.DstOut else BlendMode.SrcOver
        val k = size.minDimension / 224f
        withTransform({ translate(size.width / 2, size.height / 2 + bob * k); scale(k, k, Offset.Zero) }) {
            val brush = Brush.radialGradient(*listOf(0f, 0.32f, 0.72f, 1f).zip(tone.stops.map(::hex)).toTypedArray(), center = Offset(-40f, -50f), radius = 193.75f)
            drawContext.canvas.saveLayer(Rect(-112f, -112f, 112f, 112f), Paint())
            body(shape, brush)
            drawMarks(marks, mark, blend, blink, look)
            drawContext.canvas.restore()
            drawBlush(marks)
        }
    }

    /** The face's eyes and curves, in a scope already centred and scaled to 224 units. The ASCII avatars wear the same faces. */
    fun DrawScope.drawMarks(marks: List<Mark>, mark: Color, blend: BlendMode = BlendMode.SrcOver, blink: Float = 1f, look: Float = 0f) {
        for (m in marks) when (m) {
            is Mark.Pill -> {
                val h = if (m.eye) max(3f, m.h * blink) else m.h
                translate(if (m.eye) m.x + look * 9 else m.x, m.y) {
                    rotate(m.rot, Offset.Zero) {
                        drawRoundRect(mark, Offset(-m.w / 2, -h / 2), Size(m.w, h), CornerRadius(min(m.w, h) / 2), blendMode = blend)
                    }
                }
            }
            is Mark.Arc -> drawPath(Path().apply { moveTo(m.x0, m.y0); quadraticTo(m.cx, m.cy, m.x1, m.y1) }, mark,
                style = Stroke(13f, cap = StrokeCap.Round), blendMode = blend)
            is Mark.Blush -> {}
        }
    }

    /** The pink cheeks, painted on top. */
    fun DrawScope.drawBlush(marks: List<Mark>) {
        for (m in marks) if (m is Mark.Blush) drawOval(hex("#FF7AA8").copy(alpha = 0.55f), Offset(m.x - 16, m.y - 9), Size(32f, 18f))
    }
}

/** One clay avatar. Idle ones blink now and then; working ones bob and look around. */
@Composable
fun ClayAvatar(tone: Clay.Tone, shape: String, mood: String, size: Dp, working: Boolean = false, idle: Boolean = true, modifier: Modifier = Modifier, incognito: Boolean = false) {
    val marks = remember(mood) { Clay.face(mood) }
    val dark = isSystemInDarkTheme()
    val ink = if (incognito) (if (dark) null else hex("#26262C")) else Clay.ink(tone, dark)
    val tone = if (incognito) Clay.incognito else tone
    var shut by remember { mutableStateOf(false) }
    LaunchedEffect(idle && size.value >= 30f) {
        shut = false
        if (!(idle && size.value >= 30f)) return@LaunchedEffect
        while (true) { delay((3000..7000).random().toLong()); shut = true; delay(120); shut = false }
    }
    val t = if (working) rememberInfiniteTransition(label = "clay").animateFloat(0f, 3.6f, infiniteRepeatable(tween(3600, easing = LinearEasing), RepeatMode.Restart), label = "t").value else null
    Canvas(modifier.size(size)) {
        with(Clay) {
            drawClay(tone, shape, marks, ink, if (shut) 0.08f else 1f,
                look = t?.let { sin(it * 2 * PI / 1.8).toFloat() } ?: 0f, bob = t?.let { sin(it * 2 * PI / 0.9).toFloat() * 7 } ?: 0f)
        }
    }
}

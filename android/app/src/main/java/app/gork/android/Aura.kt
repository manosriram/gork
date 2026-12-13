package app.gork.android

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.unit.Dp
import androidx.compose.foundation.layout.size
import kotlinx.coroutines.delay
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.pow
import kotlin.math.sin

// Aura avatars (the "Avatar concepts" design): a drifting colour field inside a squishy shape, with the Shiny face.
// They always breathe; the bot's state picks the motion and the expression. Same maths as Aura.swift on the Mac: keep the two in step.

enum class AuraState { Idle, Working, Waiting, Done }

val auraShapes = listOf(
    "aura_blob" to "Blob", "aura_squircle" to "Squircle", "aura_bean" to "Bean", "aura_drop" to "Drop", "aura_pill" to "Pill",
    "aura_cloud" to "Cloud", "aura_flower" to "Flower", "aura_heart" to "Heart", "aura_egg" to "Egg", "aura_star" to "Star",
)
/** Colour blends: name, the field (and the bot's tone), and the two colours drifting inside it. */
val auraPalettes = listOf(
    listOf("Dawn", "#FF9DB8", "#FF7A3D", "#FFD36B"), listOf("Lagoon", "#5CC8FF", "#2E6BFF", "#7CF2C8"), listOf("Dusk", "#9B7BFF", "#4C2BD9", "#55E0FF"),
    listOf("Meadow", "#B6EE6A", "#2FB872", "#FFF07A"), listOf("Ember", "#FF6F61", "#B03ADB", "#FFB36B"), listOf("Sunset", "#FFC46B", "#FF5E8A", "#FFF3A6"),
    listOf("Mint", "#7CF2C8", "#1FA3A3", "#C7F5FF"), listOf("Candy", "#FFB3E6", "#8C5CFF", "#FFE0F0"), listOf("Rose", "#FF8A8A", "#FF3D7F", "#FFD1A6"),
    listOf("Periwinkle", "#A6B8FF", "#5468FF", "#F0B8FF"),
)
fun isAura(character: String) = character.startsWith("aura_")

private class Motion(val a: Float, val dur: Float, val wob: Float)
private fun motion(s: AuraState) = when (s) {
    AuraState.Idle -> Motion(0.04f, 3.2f, 0.012f)
    AuraState.Working -> Motion(0.13f, 0.75f, 0.03f)
    AuraState.Waiting -> Motion(0.05f, 2.2f, 0.012f)
    AuraState.Done -> Motion(0.2f, 1.3f, 0.04f)
}

// ---- shapes: 48 points on a 100×100 grid, centred at (50, 52) ----
private const val N = 48
private fun wrap(a: Double): Double { var x = (a + PI) % (2 * PI); if (x < 0) x += 2 * PI; return x - PI }
private fun supere(rx: Double, ry: Double, p: Double): (Double) -> Double = { t -> 1 / ((abs(cos(t)) / rx).pow(p) + (abs(sin(t)) / ry).pow(p)).pow(1 / p) }
private val base: Map<String, List<Offset>> by lazy {
    val r = 34.0
    val polar = mapOf<String, (Double) -> Double>(
        "aura_blob" to { t -> r * (1 + 0.05 * cos(3 * t) + 0.03 * sin(2 * t)) },
        "aura_squircle" to supere(33.0, 33.0, 4.2),
        "aura_bean" to { t -> r * (1 + 0.16 * cos(2 * t)) * (1 - 0.16 * exp(-wrap(t + PI / 2).pow(2) / 0.18)) * 0.9 },
        "aura_drop" to { t -> r * (0.88 + 0.5 * exp(-wrap(t + PI / 2).pow(2) / 0.1)) },
        "aura_pill" to supere(38.0, 25.0, 2.8),
        "aura_cloud" to { t -> r * (0.9 + 0.1 * abs(cos(2.5 * t + 0.3))) },
        "aura_flower" to { t -> r * (0.94 + 0.1 * cos(6 * t)) },
        "aura_egg" to { t -> r * (0.86 + 0.1 * sin(t)) * (1 + 0.08 * minOf(0.0, sin(t)).pow(2)) },
        "aura_star" to { t -> r * (0.92 + 0.14 * cos(5 * t + PI / 2)) },
    )
    val out = polar.mapValues { (_, f) -> List(N) { i -> val t = 2 * PI * i / N; Offset((50 + f(t) * cos(t)).toFloat(), (52 + f(t) * sin(t)).toFloat()) } }.toMutableMap()
    out["aura_heart"] = List(N) { i ->
        val u = 2 * PI * i / N
        Offset((50 + 2.1 * 16 * sin(u).pow(3)).toFloat(), (56 - 2.1 * (13 * cos(u) - 5 * cos(2 * u) - 2 * cos(3 * u) - cos(4 * u))).toFloat())
    }
    out
}

/** The shape squeezed for this moment: wider and shorter (or narrower and taller) from its base, with a little wobble. */
private fun outline(id: String, s: Float, phase: Float, wob: Float): Path {
    val pts = (base[id] ?: base.getValue("aura_blob")).mapIndexed { i, p ->
        val w = 1 + wob * cos(3 * 2 * PI.toFloat() * i / N + phase)
        Offset(50 + (p.x - 50) * (1 + s) * w, 88 + (p.y - 88) * (1 - s) * w)
    }
    return Path().apply {
        moveTo(pts[0].x, pts[0].y)
        for (i in pts.indices) { // closed Catmull-Rom through the points
            val p0 = pts[(i + N - 1) % N]; val p1 = pts[i]; val p2 = pts[(i + 1) % N]; val p3 = pts[(i + 2) % N]
            cubicTo(p1.x + (p2.x - p0.x) / 6, p1.y + (p2.y - p0.y) / 6, p2.x - (p3.x - p1.x) / 6, p2.y - (p3.y - p1.y) / 6, p2.x, p2.y)
        }
        close()
    }
}

private fun mixC(a: Color, b: Color, t: Float) = Color(a.red + (b.red - a.red) * t, a.green + (b.green - a.green) * t, a.blue + (b.blue - a.blue) * t)
private fun auraColors(tone: String): Triple<Color, Color, Color> {
    auraPalettes.firstOrNull { it[1].equals(tone, ignoreCase = true) }?.let { return Triple(hex(it[1]), hex(it[2]), hex(it[3])) }
    val a = hex(tone)
    return Triple(a, mixC(a, hex("#3B1F8C"), 0.4f), mixC(a, Color.White, 0.55f))
}

private val eyeInk = Color(0xFF2A2440)

/** One frame on a 100×100 grid. `t` is seconds; null draws the still, resting pose. */
fun DrawScope.drawAura(shape: String, tone: String, state: AuraState, t: Float?) = scale(size.width / 100f, size.width / 100f, pivot = Offset.Zero) { drawAuraGrid(shape, tone, state, t) }

/** The same, drawn on the current 100×100 grid. */
fun DrawScope.drawAuraGrid(shape: String, tone: String, state: AuraState, t: Float?) {
    val (a, b, c) = auraColors(tone)
    val m = motion(state)
    val time = t ?: 0f
    val phase = if (t == null) 0f else 2 * PI.toFloat() * time / m.dur
    val s = m.a * sin(phase)

    if (state == AuraState.Waiting) { // amber glow, pulsing
        val k = 0.15f + 0.4f * (0.5f - 0.5f * cos(2 * PI.toFloat() * time / 1.4f))
        drawCircle(Brush.radialGradient(listOf(hex("#FFC24A").copy(alpha = k), hex("#FFC24A").copy(alpha = 0f)), Offset(50f, 54f), 48f), 48f, Offset(50f, 54f))
    }
    if (shape == GORK_AURA) return drawGlass(state, s, time, t == null)
    drawOval(b.copy(alpha = 0.3f), Offset(24f, 89.5f), Size(52f, 7f))

    clipPath(outline(shape, s, phase, m.wob)) {
        drawRect(a, Offset.Zero, Size(100f, 100f))
        fun drift(x: Float, y: Float, ang: Float) = Offset(50 + (x - 50) * cos(ang) - (y - 52) * sin(ang), 52 + (x - 50) * sin(ang) + (y - 52) * cos(ang))
        for ((col, at, r) in listOf(Triple(b, drift(74f, 76f, 2 * PI.toFloat() * time / 12.8f), 42f), Triple(c, drift(26f, 28f, -2 * PI.toFloat() * time / 16f), 34f))) {
            drawCircle(Brush.radialGradient(0f to col, 0.4f to col.copy(alpha = 0.85f), 1f to col.copy(alpha = 0f), center = at, radius = r), r, at)
        }
        drawRect(Brush.radialGradient(0f to Color.White.copy(alpha = 0.65f), 0.5f to Color.White.copy(alpha = 0.08f), 1f to Color.Black.copy(alpha = 0.08f), center = Offset(36f, 30f), radius = 62f), Offset.Zero, Size(100f, 100f))
    }

    // The face rides the squish and blinks.
    val ey = if (shape in setOf("aura_drop", "aura_heart", "aura_egg")) 56f else 50f
    val bp = time % 3.8f / 3.8f
    val blink = if (t == null || bp < 0.91f) 1f else if (bp < 0.95f) 1 - (bp - 0.91f) / 0.04f * 0.88f else 0.12f + (bp - 0.95f) / 0.05f * 0.88f
    translate(0f, (88 + (ey - 88) * (1 - s)) - ey) { auraFace(state, ey, blink) }
}

/** Gork's own avatar ("Glass core"): a clear glass orb with a tangerine core swirling inside. Only the main bot wears it. */
const val GORK_AURA = "aura_gork"
const val GORK_TONE = "#FF9A62"

private fun DrawScope.drawGlass(state: AuraState, s: Float, time: Float, still: Boolean) {
    drawOval(hex("#FF7A9A").copy(alpha = 0.35f), Offset(26f, 89.6f), Size(48f, 6.8f))
    scale(1 + s, 1 - s, pivot = Offset(50f, 88f)) { // breathe from the base
        val orb = Path().apply { addOval(Rect(15f, 17f, 85f, 87f)) }
        drawPath(orb, hex("#F7F2FF"))
        clipPath(orb) {
            fun glow(x: Float, y: Float, r: Float, col: String) {
                val g = hex(col)
                drawCircle(Brush.radialGradient(0f to g, r / (r + 12) * 0.7f to g.copy(alpha = 0.85f), 1f to g.copy(alpha = 0f), center = Offset(x, y), radius = r + 12), r + 12, Offset(x, y))
            }
            glow(50f, 58f, 20f, "#FF9A62")
            val a = 2 * PI.toFloat() * time / 7 // the pink and yellow swirl around the middle
            for ((x, y, r, col) in listOf(listOf(62f, 64f, 13f, "#FF4F8B"), listOf(40f, 52f, 11f, "#FFE36E"))) {
                val dx = (x as Float) - 50; val dy = (y as Float) - 52
                glow(50 + dx * cos(a) - dy * sin(a), 52 + dx * sin(a) + dy * cos(a), r as Float, col as String)
            }
        }
        drawPath(orb, Brush.radialGradient(0f to Color.White.copy(alpha = 0.9f), 0.45f to Color.White.copy(alpha = 0.25f), 1f to hex("#E9DDFF").copy(alpha = 0.55f), center = Offset(39.5f, 36.6f), radius = 56f))
        drawPath(orb, Color.White, style = Stroke(1.6f))
        drawPath(Path().apply { moveTo(28f, 36f); quadraticTo(34f, 24f, 48f, 21f) }, Color.White.copy(alpha = 0.9f), style = Stroke(3f, cap = StrokeCap.Round))
        val bp = time % 3.8f / 3.8f
        val blink = if (still || bp < 0.91f) 1f else if (bp < 0.95f) 1 - (bp - 0.91f) / 0.04f * 0.88f else 0.12f + (bp - 0.95f) / 0.05f * 0.88f
        auraFace(state, 48f, blink)
    }
}

private fun DrawScope.auraFace(state: AuraState, ey: Float, blink: Float) {
    fun blush(y: Float, gap: Float, o: Float) {
        for (x in listOf(50 - gap, 50 + gap)) translate(x, y) {
            scale(1f, 0.6f, pivot = Offset.Zero) { drawCircle(Brush.radialGradient(listOf(hex("#FF6F9A").copy(alpha = o), hex("#FF6F9A").copy(alpha = 0f)), Offset.Zero, 7f), 7f, Offset.Zero) }
        }
    }
    fun shiny(y: Float) {
        for (x in listOf(41f, 59f)) translate(x, y) {
            scale(1f, blink, pivot = Offset.Zero) {
                drawCircle(eyeInk, 4.4f, Offset.Zero)
                drawCircle(Color.White, 1.7f, Offset(1.5f, -1.7f))
                drawCircle(Color.White, 0.7f, Offset(-1.5f, 1.8f))
            }
        }
    }
    val line = Stroke(2f, cap = StrokeCap.Round)
    when (state) {
        AuraState.Idle -> {
            shiny(ey)
            drawPath(Path().apply { moveTo(47f, ey + 8); quadraticTo(50f, ey + 11.2f, 53f, ey + 8) }, eyeInk, style = line)
            blush(ey + 6, 15f, 0.45f)
        }
        AuraState.Working -> { // focused: square eyes, flat mouth
            for (x in listOf(39f, 56f)) drawRoundRect(eyeInk, Offset(x, ey - 3), Size(5f, 5f), CornerRadius(2.5f))
            drawLine(eyeInk, Offset(47.5f, ey + 8), Offset(52.5f, ey + 8), 2f, StrokeCap.Round)
            blush(ey + 6, 15f, 0.3f)
        }
        AuraState.Waiting -> { // wide eyes, little "o"
            shiny(ey - 1)
            drawOval(eyeInk, Offset(48.1f, ey + 6.7f), Size(3.8f, 4.6f))
            blush(ey + 6, 15f, 0.45f)
        }
        AuraState.Done -> { // smiling eyes, open mouth
            for (x in listOf(41f, 59f)) drawPath(Path().apply { moveTo(x - 3.6f, ey + 2); quadraticTo(x, ey - 2.7f, x + 3.6f, ey + 2) }, eyeInk, style = Stroke(2.4f, cap = StrokeCap.Round))
            val y = ey + 8
            drawPath(Path().apply {
                moveTo(46f, y - 1); quadraticTo(50f, y - 1.6f, 54f, y - 1); quadraticTo(53.5f, y + 5, 50f, y + 5); quadraticTo(46.5f, y + 5, 46f, y - 1); close()
            }, eyeInk)
            drawOval(hex("#FF7A9A"), Offset(47.8f, y + 1.9f), Size(4.4f, 2.6f))
            blush(ey + 6, 16f, 0.45f)
        }
    }
}

/** An aura avatar, alive: breathes when idle, squishes while working, glows while waiting on you, stretches happily for a moment when done. */
@Composable
fun AuraAvatar(tone: String, shape: String, size: Dp, working: Boolean = false, waiting: Boolean = false, modifier: Modifier = Modifier) {
    val t by rememberInfiniteTransition(label = "aura").animateFloat(0f, 1197.12f, infiniteRepeatable(tween(1_197_120, easing = LinearEasing), RepeatMode.Restart), label = "t")
    var done by remember { mutableStateOf(false) }
    var was by remember { mutableStateOf(working) }
    LaunchedEffect(working) {
        if (was && !working) { done = true; delay(2200); done = false }
        was = working
    }
    val state = when { waiting -> AuraState.Waiting; working -> AuraState.Working; done -> AuraState.Done; else -> AuraState.Idle }
    val offset = remember(shape, tone) { (shape + tone).sumOf { it.code } % 97 / 10f } // so avatars side by side don't blink in unison
    Canvas(modifier.size(size)) { drawAura(shape, tone, state, t + offset) }
}

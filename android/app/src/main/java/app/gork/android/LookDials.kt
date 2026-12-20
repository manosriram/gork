package app.gork.android

import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.roundToInt
import kotlin.math.sin

/** Picks a bot's look with three dials round its face: brackets on the left, eyes on the right, colour underneath.
 *  Tap a choice, use the arrows, or drag a dial round: it turns to bring the pick to its dot.
 *  Same layout as the Mac's LookDials.swift; keep the two in step. */
@Composable
fun LookDials(shape: String, mood: String, tone: String, pickShape: (String) -> Unit, pickFace: (String) -> Unit, pickTone: (String) -> Unit) {
    val cs = MaterialTheme.colorScheme
    val dark = isSystemInDarkTheme()
    val ink = BracketFace.color(Clay.tone(tone), dark)
    val shapeAt = Clay.shapes.indexOfFirst { it.first == shape }.coerceAtLeast(0)
    val faceAt = Clay.faces.indexOfFirst { it.first == mood }.coerceAtLeast(0)
    val toneAt = Clay.tones.indexOfFirst { it.hex.equals(Clay.tone(tone).hex, ignoreCase = true) }.coerceAtLeast(0)
    val pickers = listOf<(Int) -> Unit>({ pickShape(Clay.shapes[it].first) }, { pickFace(Clay.faces[it].first) }, { pickTone(Clay.tones[it].hex) })
    val counts = listOf(Clay.shapes.size, Clay.faces.size, Clay.tones.size)
    val at = listOf(shapeAt, faceAt, toneAt)
    val px = with(LocalDensity.current) { 1.dp.toPx() }
    val cx = Dials.CX * px
    val cy = Dials.CY * px

    Box(Modifier.size(Dials.SIZE.dp)
        // Dragging: press on a ring, then the dial follows the finger round, one choice per step of angle. Anywhere else
        // the press is left alone, so the page still scrolls.
        .pointerInput(shapeAt, faceAt, toneAt) {
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false)
                val p = down.position
                val r = hypot(p.x - cx, p.y - cy) / px
                val dial = when {
                    abs(r - Dials.OUTER) < 24 -> 2
                    abs(r - Dials.INNER) < 30 -> if (p.x < cx) 0 else 1
                    else -> return@awaitEachGesture
                }
                val step = if (dial == 2) Dials.COLOUR_STEP else Dials.INNER_STEP
                val start = at[dial]
                var last = Math.toDegrees(atan2((p.y - cy).toDouble(), (p.x - cx).toDouble()))
                var turned = 0.0
                var shown = start
                while (true) {
                    val e = awaitPointerEvent()
                    val c = e.changes.firstOrNull { it.id == down.id } ?: break
                    if (!c.pressed) break
                    val a = Math.toDegrees(atan2((c.position.y - cy).toDouble(), (c.position.x - cx).toDouble()))
                    var d = a - last
                    if (d > 180) d -= 360 else if (d < -180) d += 360
                    last = a; turned += d
                    if (abs(turned) < 4) continue
                    c.consume()
                    // Items sit at centre + offset × step, so turning the dial by +step brings the previous one to the dot.
                    val n = counts[dial]
                    val i = ((start - (turned / step).roundToInt()) % n + n) % n
                    if (i != shown) { shown = i; pickers[dial](i) }
                }
            }
        }) {
        Canvas(Modifier.size(Dials.SIZE.dp)) {
            val c = Offset(cx, cy)
            drawCircle(hex(Clay.tone(tone).hex).copy(alpha = 0.14f), 72 * px, c)
            drawCircle(cs.outlineVariant, Dials.INNER * px, c, style = Stroke(1.5f * px, pathEffect = PathEffect.dashPathEffect(floatArrayOf(4 * px, 4 * px))))
            drawCircle(cs.outlineVariant, Dials.OUTER * px, c, style = Stroke(1.5f * px))
            for (p in listOf(Offset(cx - (Dials.INNER + 30) * px, cy), Offset(cx + (Dials.INNER + 30) * px, cy), Offset(cx, cy + (Dials.OUTER + 18) * px)))
                drawCircle(cs.onSurface, 2.5f * px, p)
        }
        Box(Modifier.at(Dials.CX, Dials.CY)) { BracketAvatar(Clay.tone(tone), shape, mood, 92.dp) }

        for ((i, s) in Clay.shapes.withIndex())
            DialItem(i, shapeAt, Clay.shapes.size, 180.0, Dials.INNER_STEP, Dials.INNER, 2) { on ->
                Chip(BracketFace.bracketText(s.first), on, ink, BracketFace.bracketName(s.first) + " brackets") { pickShape(s.first) }
            }
        for ((i, f) in Clay.faces.withIndex())
            DialItem(i, faceAt, Clay.faces.size, 0.0, Dials.INNER_STEP, Dials.INNER, 2) { on ->
                val (l, r) = BracketFace.eyes(f.first)
                Chip("$l $r", on, ink, f.second + " eyes") { pickFace(f.first) }
            }
        for ((i, t) in Clay.tones.withIndex())
            DialItem(i, toneAt, Clay.tones.size, 90.0, Dials.COLOUR_STEP, Dials.OUTER, 3) { on ->
                Box(Modifier.size(34.dp).clip(CircleShape).border(if (on) 2.dp else 0.dp, if (on) cs.onSurface else cs.surface, CircleShape)
                    .clickable(onClickLabel = t.name) { pickTone(t.hex) }.padding(5.dp)
                    .clip(CircleShape).background(hex(t.hex)).border(1.dp, cs.outlineVariant, CircleShape))
            }

        Stepper("SHAPE", BracketFace.bracketName(shape), 56f) { pickers[0]((shapeAt + it + counts[0]) % counts[0]) }
        Stepper("EYES", Clay.faces[faceAt].second, Dials.SIZE - 56f) { pickers[1]((faceAt + it + counts[1]) % counts[1]) }
        Box(Modifier.at(Dials.CX, Dials.SIZE - 10f)) {
            Text(Clay.tones[toneAt].name, style = MaterialTheme.typography.labelMedium, color = cs.onSurfaceVariant)
        }
    }
}

private object Dials {
    const val SIZE = 320f
    const val CX = 160f
    const val CY = 141f
    /** Shape and eyes share the inner ring, one on each side; colours sit on the outer one, underneath. */
    const val INNER = 98f
    const val OUTER = 134f
    const val INNER_STEP = 26.0
    const val COLOUR_STEP = 14.0
}

/** Centres the content on (x, y) dp within the dial box. */
private fun Modifier.at(x: Float, y: Float) = layout { m, c ->
    val p = m.measure(c.copy(minWidth = 0, minHeight = 0))
    layout(p.width, p.height) { p.place((x.dp.toPx() - p.width / 2f).roundToInt(), (y.dp.toPx() - p.height / 2f).roundToInt()) }
}

/** One item of a dial, turned round the centre to its place. The pick sits at the dial's centre angle, the rest step
 *  away from it the short way round and fade; those past the span hide. The angle springs, so the dial swings round. */
@Composable
private fun DialItem(i: Int, sel: Int, n: Int, centre: Double, step: Double, radius: Float, span: Int, content: @Composable (Boolean) -> Unit) {
    var d = ((i - sel) % n + n) % n
    if (d > n / 2) d -= n
    val show = abs(d) <= span
    val a by animateFloatAsState((centre + d * step).toFloat(), spring(dampingRatio = 0.68f, stiffness = Spring.StiffnessMediumLow), label = "dial")
    val rad = Math.toRadians(a.toDouble())
    Box(Modifier.at(Dials.CX + radius * cos(rad).toFloat(), Dials.CY + radius * sin(rad).toFloat())
        .alpha(if (!show) 0f else if (d == 0) 1f else maxOf(0.3f, 1 - abs(d) * 0.25f))
        .scale(if (d == 0) 1.15f else 1f)) {
        if (show) content(d == 0)
    }
}

@Composable
private fun Chip(text: String, on: Boolean, ink: androidx.compose.ui.graphics.Color, label: String, pick: () -> Unit) {
    val cs = MaterialTheme.colorScheme
    Box(Modifier.widthIn(min = 44.dp).clip(RoundedCornerShape(9.dp)).background(cs.surface)
        .border(if (on) 1.5.dp else 1.dp, if (on) cs.onSurface else cs.outlineVariant, RoundedCornerShape(9.dp))
        .clickable(onClickLabel = label, onClick = pick).padding(horizontal = 8.dp, vertical = 5.dp), contentAlignment = Alignment.Center) {
        Text(text, color = ink, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Black, fontSize = 14.sp)
    }
}

@Composable
private fun Stepper(title: String, value: String, x: Float, go: (Int) -> Unit) {
    val cs = MaterialTheme.colorScheme
    Row(Modifier.at(x, 18f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
        Arrow("‹", "Previous ${title.lowercase()}") { go(-1) }
        Column(Modifier.widthIn(min = 52.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(title, style = MaterialTheme.typography.labelSmall, color = cs.onSurfaceVariant)
            Text(value, style = MaterialTheme.typography.labelLarge)
        }
        Arrow("›", "Next ${title.lowercase()}") { go(1) }
    }
}

@Composable
private fun Arrow(glyph: String, label: String, go: () -> Unit) {
    Box(Modifier.size(32.dp).clip(CircleShape).border(1.dp, MaterialTheme.colorScheme.outlineVariant, CircleShape).clickable(onClickLabel = label, onClick = go),
        contentAlignment = Alignment.Center) { Text(glyph, fontSize = 18.sp) }
}

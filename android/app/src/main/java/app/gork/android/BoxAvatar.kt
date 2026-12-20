package app.gork.android

import android.graphics.Paint
import android.graphics.Typeface
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.Dp
import kotlinx.coroutines.delay

/** Box head avatars: a head typed as a box of characters, with a line of hair on top and two typed eyes.
 *  The bot's colour tints it all, its shape picks the hair (its signature) and its face picks the eyes.
 *  Gork wears light blue and a crown. Same spec as the Mac's BoxAvatar.swift; keep the two in step. */
object BoxHead {
    const val ROWS = 3
    /** Below this size (dp) the head drops its dashes and its side walls, `.^^^.` over ` o o `, so each character is bigger
     *  and the face isn't boxed in. */
    const val COMPACT = 34f

    /** The hair for each shape, and the characters each hair flicks to while the bot works. Gork's is a crown. */
    private val hair = mapOf(
        "gork" to ("/\\/" to "\\/\\"),
        "circle" to ("^^^" to "'''"), "pebble" to ("~~~" to "---"), "squircle" to ("###" to "+++"),
        "capsule" to ("|||" to "///"), "cloud" to ("&&&" to "%%%"), "hexagon" to ("===" to "---"),
        "droplet" to ("***" to "+++"),
    )

    /** What each hair is called in the editor. */
    fun hairName(shape: String) = mapOf("circle" to "Spiky", "pebble" to "Wavy", "squircle" to "Buzz", "capsule" to "Tall", "cloud" to "Curly",
        "hexagon" to "Flat", "droplet" to "Sparkly")[shape] ?: "Spiky"

    /** The hair itself, as typed. */
    fun hairText(shape: String) = (hair[shape] ?: hair.getValue("circle")).first

    /** The eyes for each face. Gork's attentive face has the big round ones. */
    fun eyes(mood: String): kotlin.Pair<Char, Char> = when (mood) {
        "attentive" -> 'O' to 'O'
        "happy" -> '^' to '^'
        "wink" -> 'o' to '-'
        "content" -> 'u' to 'u'
        "cool" -> '=' to '='
        "starry" -> '*' to '*'
        "shy" -> '.' to '.'
        "blush" -> '>' to '<'
        "sleepy" -> '-' to '-'
        else -> 'o' to 'o'
    }

    /** The colour for a tone: on a light ground its rim taken a quarter darker, so pastels read; on a dark ground its own colour,
     *  with the dark mattes lifted halfway to white. */
    fun color(tone: Clay.Tone, dark: Boolean): Color = when {
        !dark -> lerp(hex(tone.stops[3]), Color.Black, 0.25f)
        Clay.mattes.any { it.hex == tone.hex } -> lerp(hex(tone.hex), Color.White, 0.5f)
        else -> hex(tone.hex)
    }

    /** The box as rows of characters, seven wide, or five when small. wave: which hair (0 … 2) is flicked, or none. shut: blinking. */
    fun lines(shape: String, mood: String, wave: Int? = null, shut: Boolean = false, small: Boolean = false): List<String> {
        val (h, alt) = hair[shape] ?: hair.getValue("circle")
        val dash = if (small) "" else "-"
        val cols = if (small) 5 else 7
        val top = "." + dash + h.indices.map { if (it == wave) alt[it] else h[it] }.joinToString("") + dash + "."
        val (l, r) = if (shut) '-' to '-' else eyes(mood)
        val face = (if (small) " ".repeat(cols) else "|" + " ".repeat(cols - 2) + "|").toCharArray().also { it[cols / 2 - 1] = l; it[cols / 2 + 1] = r }.concatToString()
        return listOf(top, face, "'" + "-".repeat(cols - 2) + "'")
    }

    /** Draws the head, as wide as a clay body (200 of 224 units). Lines sit close, so the head is a little wider than tall.
     *  The eyes are a size up, so the face reads even in the sidebar.
     *  Small heads keep their eyes still: there's no room to glance.
     *  wave: the flicked hair while working; the eyes glance left, then right, half a character, as it runs. shut: blinking. */
    fun DrawScope.drawBox(color: Color, shape: String, mood: String, wave: Int? = null, shut: Boolean = false) {
        val s = size.width
        val small = s / density < COMPACT
        val cols = if (small) 5 else 7
        val cw = s * 200 / 224 / cols
        val pt = cw / 0.6f
        val rowH = pt * 1.1f
        val glance = if (small) 0f else (wave?.let { listOf(-1, -1, 0, 0, 1, 1, 0)[it % 7] } ?: 0) * cw / 2
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD); textAlign = Paint.Align.CENTER; textSize = pt; this.color = color.toArgb()
        }
        val eye = Paint(paint).apply { textSize = pt * (if (small) 1.2f else 1.35f) }
        drawIntoCanvas { canvas ->
            for ((r, line) in lines(shape, mood, wave, shut, small).withIndex()) for ((c, ch) in line.withIndex()) if (ch != ' ') {
                val big = r == 1 && ch != '|'
                val p = if (big) eye else paint
                canvas.nativeCanvas.drawText(ch.toString(), s / 2 + (c - (cols - 1) / 2f) * cw + (if (big) glance else 0f),
                    s / 2 + (r - (ROWS - 1) / 2f) * rowH - (p.ascent() + p.descent()) / 2, p)
            }
        }
    }
}

/** One box head. Idle ones blink now and then; working ones glance about while a ripple runs along their hair. */
@Composable
fun BoxAvatar(tone: Clay.Tone, shape: String, mood: String, size: Dp, working: Boolean = false, idle: Boolean = true, modifier: Modifier = Modifier, incognito: Boolean = false) {
    val dark = isSystemInDarkTheme()
    val color = BoxHead.color(if (incognito) Clay.incognito else tone, dark)
    var shut by remember { mutableStateOf(false) }
    LaunchedEffect(idle && size.value >= 30f) {
        shut = false
        if (!(idle && size.value >= 30f)) return@LaunchedEffect
        while (true) { delay((3000..7000).random().toLong()); shut = true; delay(120); shut = false }
    }
    // Seven positions at eight a second, so the ripple rests for two beats between runs.
    val wave = if (working) rememberInfiniteTransition(label = "box").animateFloat(0f, 7f, infiniteRepeatable(tween(875, easing = LinearEasing), RepeatMode.Restart), label = "wave").value.toInt() else null
    Canvas(modifier.size(size)) { with(BoxHead) { drawBox(color, shape, mood, wave, shut) } }
}

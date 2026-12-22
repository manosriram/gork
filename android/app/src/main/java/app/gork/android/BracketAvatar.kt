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

/** Bracket face avatars: a face typed on one line, two eyes and a mouth between a pair of brackets: [o_o] (^_^) {u_u} <-_->.
 *  The bot's colour tints it, its shape picks the brackets (its signature) and its face picks the eyes.
 *  Gork wears light blue and its own wide-eyed [O_O]. Brackets, eyes and colours follow the Mac's
 *  BracketAvatar.swift, except Gork's darker blue on light; keep the rest in step. */
object BracketFace {
    /** Roboto Mono Bold, only the characters a face uses: phones differ in their own monospace font. Loaded by [load]; the phone's until then. */
    private var type: Typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
    fun load(c: android.content.Context) { c.resources.getFont(R.font.roboto_mono_face).let { type = it } }

    /** The brackets for each shape. Four are offered; bots saved with an older shape wear the nearest (Clay.shape). */
    private val brackets = mapOf(
        "gork" to ('[' to ']'), "circle" to ('[' to ']'), "pebble" to ('(' to ')'), "squircle" to ('{' to '}'), "capsule" to ('<' to '>'),
    )

    /** What each pair of brackets is called in the editor. */
    fun bracketName(shape: String) = mapOf("circle" to "Square", "pebble" to "Round", "squircle" to "Curly", "capsule" to "Pointy")[shape] ?: "Square"

    /** The brackets round a mouth, for the dial's chips: `[_]`. */
    fun bracketText(shape: String) = (brackets[shape] ?: brackets.getValue("circle")).let { (l, r) -> "${l}_$r" }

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

    /** The colour for a tone: on a light ground its rim, so pastels read and keep their hue; on a dark ground its own colour,
     *  with the dark mattes lifted halfway to white. Gork wears its own Sky the same way. */
    fun color(tone: Clay.Tone, dark: Boolean): Color = when {
        !dark -> hex(tone.stops[3])
        Clay.mattes.any { it.hex == tone.hex } -> lerp(hex(tone.hex), Color.White, 0.5f)
        else -> hex(tone.hex)
    }

    /** The face as five characters. talking: the mouth opens to a dot, while the bot works. shut: blinking. */
    fun line(shape: String, mood: String, talking: Boolean = false, shut: Boolean = false): String {
        val (bl, br) = brackets[shape] ?: brackets.getValue("circle")
        val (l, r) = if (shut) '-' to '-' else eyes(mood)
        return "$bl$l${if (talking) '.' else '_'}$r$br" // a low dot for an open mouth: an o would sit level with the eyes
    }

    /** Draws the face across the box, as wide as a clay body (200 of 224 units), centred.
     *  wave: while working, a step of 0 … 13: the mouth opens on some, then the eyes close for a slow thinking blink. shut: blinking. */
    fun DrawScope.drawFace(color: Color, shape: String, mood: String, wave: Int? = null, shut: Boolean = false) {
        val s = size.width
        val chars = line(shape, mood, wave?.let { it % 14 in listOf(1, 2, 4, 7) } ?: false, shut || wave?.let { it % 14 in 10..12 } ?: false)
        val cw = s * 200 / 224 / chars.length
        val pt = cw / 0.6f
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = type; textAlign = Paint.Align.CENTER; textSize = pt; this.color = color.toArgb()
        }
        drawIntoCanvas { canvas ->
            for ((c, ch) in chars.withIndex()) {
                val x = s / 2 + (c - (chars.length - 1) / 2f) * cw
                canvas.nativeCanvas.drawText(ch.toString(), x, s / 2 - (paint.ascent() + paint.descent()) / 2, paint)
            }
        }
    }
}

/** One bracket face. Idle ones blink now and then; working ones talk, with a slow blink now and then as if thinking. */
@Composable
fun BracketAvatar(tone: Clay.Tone, shape: String, mood: String, size: Dp, working: Boolean = false, idle: Boolean = true, modifier: Modifier = Modifier, incognito: Boolean = false) {
    val dark = isSystemInDarkTheme()
    val color = BracketFace.color(if (incognito) Clay.incognito else tone, dark)
    var shut by remember { mutableStateOf(false) }
    LaunchedEffect(idle && size.value >= 30f) {
        shut = false
        if (!(idle && size.value >= 30f)) return@LaunchedEffect
        while (true) { delay((3000..7000).random().toLong()); shut = true; delay(120); shut = false }
    }
    // Fourteen positions at eight a second: the mouth opens on four, the eyes close on three.
    val wave = if (working) rememberInfiniteTransition(label = "box").animateFloat(0f, 14f, infiniteRepeatable(tween(1750, easing = LinearEasing), RepeatMode.Restart), label = "wave").value.toInt() else null
    Canvas(modifier.size(size)) { with(BracketFace) { drawFace(color, shape, mood, wave, shut) } }
}

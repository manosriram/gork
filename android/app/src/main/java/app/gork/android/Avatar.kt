package app.gork.android

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.PI
import kotlin.math.sin
import kotlinx.coroutines.delay

fun hex(s: String): Color = runCatching { Color(android.graphics.Color.parseColor(if (s.startsWith("#")) s else "#$s")) }.getOrDefault(Color(0xFF888888))

/** The look a bot wears: its colour, shape and face. Gork always wears its light blue, its square brackets ("gork") and the attentive face: [O_O]. */
fun Bot.clayTone() = Clay.tone(tone, isMaster)
fun Bot.clayShape() = if (isMaster) "gork" else Clay.shape(shape)
fun Bot.clayMood() = if (isMaster) "attentive" else Clay.mood(mood)

/** Bots whose open chat is incognito: their avatars wash out to grey. */
val LocalIncognito = androidx.compose.runtime.staticCompositionLocalOf<Set<String>> { emptySet() }

/** Gork's soft 3D clay avatar with idle, blink, working, waiting, and incognito states. */
@Composable
fun GorkClayAvatar(
    size: Dp,
    working: Boolean = false,
    waiting: Boolean = false,
    idle: Boolean = true,
    modifier: Modifier = Modifier,
    incognito: Boolean = false,
) {
    val isWorking = working && !waiting
    var shut by remember { mutableStateOf(false) }

    LaunchedEffect(idle && !isWorking && !waiting && !incognito && size.value >= 24f) {
        shut = false
        if (!(idle && !isWorking && !waiting && !incognito && size.value >= 24f)) return@LaunchedEffect
        while (true) {
            delay((3000..7000).random().toLong())
            shut = true
            delay(130)
            shut = false
        }
    }

    val phase = if (isWorking) {
        rememberInfiniteTransition(label = "gorkClay").animateFloat(
            initialValue = 0f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(tween(3500, easing = LinearEasing), RepeatMode.Restart),
            label = "phase",
        ).value
    } else 0f

    val workBlink = isWorking && phase > 0.92f
    val bobDp = if (isWorking) (sin(phase * 2.5 * 2.0 * PI) * maxOf(1.5, size.value * 0.045)).dp else 0.dp
    val tiltDeg = if (isWorking) (sin(phase * 1.25 * 2.0 * PI) * 2.5).toFloat() else 0f

    val drawableRes = when {
        incognito -> R.drawable.gork_incognito
        waiting -> R.drawable.gork_waiting
        isWorking -> if (workBlink) R.drawable.gork_blink else R.drawable.gork_working
        shut -> R.drawable.gork_blink
        else -> R.drawable.gork_idle
    }

    Image(
        painter = painterResource(drawableRes),
        contentDescription = null,
        contentScale = ContentScale.Fit,
        modifier = modifier
            .size(size)
            .offset(y = bobDp)
            .rotate(tiltDeg),
    )
}

/** A bot's avatar. Gork wears its soft 3D clay states; helper skills wear BracketAvatar.
 *  idle = false for avatars repeated down a list: they only move while working. */
@Composable
fun Avatar(bot: Bot, size: Dp = 40.dp, working: Boolean = false, modifier: Modifier = Modifier, waiting: Boolean = false, idle: Boolean = true) {
    val isIncognito = bot.id in LocalIncognito.current
    if (bot.isMaster) {
        GorkClayAvatar(size = size, working = working, waiting = waiting, idle = idle || working, modifier = modifier, incognito = isIncognito)
    } else {
        BracketAvatar(bot.clayTone(), bot.clayShape(), bot.clayMood(), size, working && !waiting, idle || working, modifier, incognito = isIncognito)
    }
}

/** The avatar as a bitmap, for home-screen widgets (they can't run Compose drawing). */
fun avatarBitmap(bot: Bot, px: Int, dark: Boolean = false): android.graphics.Bitmap {
    val img = androidx.compose.ui.graphics.ImageBitmap(px, px)
    androidx.compose.ui.graphics.drawscope.CanvasDrawScope().draw(
        androidx.compose.ui.unit.Density(1f), androidx.compose.ui.unit.LayoutDirection.Ltr,
        androidx.compose.ui.graphics.Canvas(img), Size(px.toFloat(), px.toFloat()),
    ) { with(BracketFace) { drawFace(BracketFace.color(bot.clayTone(), dark), bot.clayShape(), bot.clayMood()) } }
    return img.asAndroidBitmap()
}

/** The Gork mark: Gork's soft 3D clay avatar, as on the Mac. */
@Composable
fun Logo(size: Dp = 26.dp) {
    GorkClayAvatar(size = size, idle = false)
}

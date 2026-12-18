package app.gork.android

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

fun hex(s: String): Color = runCatching { Color(android.graphics.Color.parseColor(if (s.startsWith("#")) s else "#$s")) }.getOrDefault(Color(0xFF888888))

/** The clay look a bot wears: Gork always wears a circle with the attentive face. */
fun Bot.clayTone() = Clay.tone(tone, isMaster)
fun Bot.clayShape() = if (isMaster) "circle" else Clay.shape(shape)
fun Bot.clayMood() = if (isMaster) "attentive" else Clay.mood(mood)

/** Bots whose open chat is incognito: their avatars wash out to grey. */
val LocalIncognito = androidx.compose.runtime.staticCompositionLocalOf<Set<String>> { emptySet() }

/** A bot's avatar (ClayAvatar.kt). Working bots bob and look around; the rest blink.
 *  idle = false for avatars repeated down a list: they only move while working. */
@Composable
fun Avatar(bot: Bot, size: Dp = 40.dp, working: Boolean = false, modifier: Modifier = Modifier, waiting: Boolean = false, idle: Boolean = true) =
    ClayAvatar(bot.clayTone(), bot.clayShape(), bot.clayMood(), size, working && !waiting, idle || working, modifier, incognito = bot.id in LocalIncognito.current)

/** The avatar as a bitmap, for home-screen widgets (they can't run Compose drawing). */
fun avatarBitmap(bot: Bot, px: Int, dark: Boolean = false): android.graphics.Bitmap {
    val img = androidx.compose.ui.graphics.ImageBitmap(px, px)
    androidx.compose.ui.graphics.drawscope.CanvasDrawScope().draw(
        androidx.compose.ui.unit.Density(1f), androidx.compose.ui.unit.LayoutDirection.Ltr,
        androidx.compose.ui.graphics.Canvas(img), Size(px.toFloat(), px.toFloat()),
    ) { with(Clay) { drawClay(bot.clayTone(), bot.clayShape(), Clay.face(bot.clayMood()), Clay.ink(bot.clayTone(), dark)) } }
    return img.asAndroidBitmap()
}

/** The Gork mark: Gork's own clay avatar, no tile, as on the Mac. */
@Composable
fun Logo(size: Dp = 26.dp) {
    val dark = androidx.compose.foundation.isSystemInDarkTheme()
    Canvas(Modifier.size(size)) { with(Clay) { drawClay(Clay.gork, "circle", Clay.face("attentive"), Clay.ink(Clay.gork, dark)) } }
}

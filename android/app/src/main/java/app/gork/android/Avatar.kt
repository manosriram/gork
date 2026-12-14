package app.gork.android

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

fun hex(s: String): Color = runCatching { Color(android.graphics.Color.parseColor(if (s.startsWith("#")) s else "#$s")) }.getOrDefault(Color(0xFF888888))

/** The character a bot wears (Gork always wears its own). */
fun Bot.blockId() = if (isMaster) Blocks.GORK else Blocks.resolve(character, tone)

/** A bot's avatar: its block character (Blocks.kt). Working bots spin into typing dots; the rest idle.
 *  idle = false for avatars repeated down a list: they only move while working. */
@Composable
fun Avatar(bot: Bot, size: Dp = 40.dp, working: Boolean = false, modifier: Modifier = Modifier, waiting: Boolean = false, idle: Boolean = true) =
    BlockAvatar(bot.blockId(), size, working, Blocks.seedOf(bot.tone + bot.character), animated = working || idle, modifier = modifier, tint = Blocks.tint(bot.tone))

/** The avatar as a bitmap, for home-screen widgets (they can't run Compose drawing). */
fun avatarBitmap(bot: Bot, px: Int, dark: Boolean = false): android.graphics.Bitmap {
    val img = androidx.compose.ui.graphics.ImageBitmap(px, px)
    androidx.compose.ui.graphics.drawscope.CanvasDrawScope().draw(
        androidx.compose.ui.unit.Density(1f), androidx.compose.ui.unit.LayoutDirection.Ltr,
        androidx.compose.ui.graphics.Canvas(img), Size(px.toFloat(), px.toFloat()),
    ) { with(Blocks) { drawBlock(Blocks.char(bot.blockId()), false, 0.3, 0, Blocks.tint(bot.tone)) } }
    return img.asAndroidBitmap()
}

/** The Gork mark: Gork's own character on a graphite tile, as on the Mac. */
@Composable
fun Logo(size: Dp = 26.dp) {
    Canvas(Modifier.size(size)) {
        val r = CornerRadius(this.size.width * 0.23f)
        drawRoundRect(Brush.verticalGradient(listOf(hex("#232327"), hex("#0B0B0C"))), Offset.Zero, this.size, r)
        drawRoundRect(Color.White.copy(alpha = 0.08f), Offset.Zero, this.size, r, style = Stroke(1f))
        val w = this.size.width
        translate(w * 0.16f, w * 0.14f) { scale(0.68f, Offset.Zero) { with(Blocks) { drawBlock(Blocks.char(Blocks.GORK), false, 0.3, 0) } } }
    }
}

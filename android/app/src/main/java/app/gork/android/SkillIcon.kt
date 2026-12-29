package app.gork.android

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** How a bot looks: a coloured tile with an icon, by the names the server accepts (COLORS and ICONS in db.ts). The hexes are the Mac's
 *  (SkillIcon.swift); keep the two in step. Only Gork has a face, and only where it speaks as itself (Avatar). */
object SkillLook {
    class Shade(val dark: Color, val pale: Color)
    private fun shade(dark: String, pale: String) = Shade(hex(dark), hex(pale))
    val gork = shade("#1F5FA8", "#D9E9FB")
    val colors = linkedMapOf(
        "purple" to shade("#6A45C4", "#E9E1FC"), "orange" to shade("#AE400E", "#FFE0CF"), "green" to shade("#2A7529", "#D9F2D6"), "magenta" to shade("#B0207E", "#FCDCF0"),
        "brown" to shade("#7A4B1E", "#F1E0CF"), "plum" to shade("#7B2D5B", "#F0D9E6"), "olive" to shade("#5F6B12", "#EBEFC8"), "slate" to shade("#4A5568", "#E2E7EE"),
        "grape" to shade("#8E3BB0", "#F3DFFA"), "charcoal" to shade("#33363B", "#DEDEE0"),
    )
    /** Line icons in a 24 by 24 box, like Glyph's. */
    val icons = linkedMapOf(
        "mail" to "M3 6h18v12H3zM3 7l9 6.5L21 7",
        "calendar" to "M4 5.5h16V20H4zM4 10h16M8 3v4M16 3v4",
        "globe" to "M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0M3 12h18M12 3c-5 5.5-5 12.5 0 18M12 3c5 5.5 5 12.5 0 18",
        "bag" to "M5 8h14l1 13H4zM8.5 10.5V7a3.5 3.5 0 0 1 7 0v3.5",
        "card" to "M3 5.5h18v13H3zM3 10h18M6.5 15h4",
        "bell" to "M6 17V11a6 6 0 0 1 12 0v6l1.5 1.5h-15zM10 21h4M12 5V3",
        "server" to "M4 4h16v7H4zM4 13h16v7H4zM7.5 7.5v.01M7.5 16.5v.01M12 7.5h5M12 16.5h5",
        "folder" to "M3 19V5h6l2.5 3H21v11z",
        "doc" to "M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6",
        "phone" to "M7 2.5h10v19H7zM11 18.5h2",
        "photo" to "M3 5h18v14H3zM3 16l5-5 4.5 4.5L15 13l6 5M15.5 9v.01",
        "wrench" to "M20 7.5a5 5 0 0 1-6.6 5.4L6.5 20 4 17.5l7.1-6.9A5 5 0 0 1 16.5 4L13.8 7l3.2 3.2z",
        "food" to "M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21V3c-3 2-3.5 6-3.5 10H17",
        "chart" to "M5 20v-7M12 20V4M19 20V9",
        "heart" to "M12 20.5C5 15.5 3 12 3 8.8A4.7 4.7 0 0 1 12 7a4.7 4.7 0 0 1 9 1.8C21 12 19 15.5 12 20.5z",
        "book" to "M12 6.5C10 5 7 4.5 3 4.5V18.5c4 0 7 .5 9 2 2-1.5 5-2 9-2V4.5c-4 0-7 .5-9 2zM12 6.5v14",
        "code" to "M7.5 7L2.5 12l5 5M16.5 7l5 5-5 5M14 4.5l-4 15",
        "spark" to "M10 5c.9 5 2.5 6.6 7.5 7.5C12.5 13.4 10.9 15 10 20c-.9-5-2.5-6.6-7.5-7.5C7.5 11.6 9.1 10 10 5zM18.5 3v5M16 5.5h5",
    )
    private val paths = icons.mapValues { (_, d) -> PathParser().parsePathString(d).toPath() }

    fun color(name: String) = colors[name] ?: colors.getValue("slate")

    /** The tile, filling the box: a dark icon on a pale ground in light mode, the other way round in dark. */
    fun DrawScope.drawTile(shade: Shade, icon: String, dark: Boolean) {
        drawRoundRect(if (dark) shade.dark else shade.pale, cornerRadius = CornerRadius(size.width * 0.23f))
        val scale = size.width * 0.58f / 24
        withTransform({ translate(size.width * 0.21f, size.height * 0.21f); scale(scale, scale, Offset.Zero) }) {
            drawPath(paths[icon] ?: paths.getValue("spark"), if (dark) shade.pale else shade.dark, style = Stroke(1.9f, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
    }
}

private val Bot.shade get() = if (isMaster) SkillLook.gork else SkillLook.color(color)
private val Bot.symbol get() = if (isMaster) "spark" else icon

@Composable
private fun Tile(shade: SkillLook.Shade, icon: String, size: Dp) {
    val dark = isSystemInDarkTheme()
    Canvas(Modifier.size(size)) { with(SkillLook) { drawTile(shade, icon, dark) } }
}

/** A bot's tile (Gork's is blue), with a dot while it works (green) or waits on you (amber). [ground] is what it sits on, for the ring round the dot. */
@Composable
fun SkillIcon(bot: Bot, size: Dp = 32.dp, dot: Color? = null, ground: Color = MaterialTheme.colorScheme.surface, modifier: Modifier = Modifier) = Box(modifier) {
    Tile(bot.shade, bot.symbol, size)
    if (dot != null) Box(Modifier.align(Alignment.BottomEnd).offset(4.dp, 4.dp).size(12.dp).background(ground, CircleShape).padding(2.dp).background(dot, CircleShape)
        .semantics { contentDescription = if (dot == OK) "Working" else "Needs you" })
}

/** The tile as a bitmap, for home-screen widgets (they can't run Compose drawing). */
fun tileBitmap(bot: Bot, px: Int, dark: Boolean): android.graphics.Bitmap {
    val img = androidx.compose.ui.graphics.ImageBitmap(px, px)
    androidx.compose.ui.graphics.drawscope.CanvasDrawScope().draw(
        androidx.compose.ui.unit.Density(1f), androidx.compose.ui.unit.LayoutDirection.Ltr,
        androidx.compose.ui.graphics.Canvas(img), Size(px.toFloat(), px.toFloat()),
    ) { with(SkillLook) { drawTile(bot.shade, bot.symbol, dark) } }
    return img.asAndroidBitmap()
}

/** The ten colours and the icons to pick from. Empty: nothing picked yet, and the server chooses. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun LookPicker(color: String, icon: String, pickColor: (String) -> Unit, pickIcon: (String) -> Unit) {
    @Composable fun Cell(label: String, on: Boolean, pick: () -> Unit, tile: @Composable () -> Unit) {
        val shape = RoundedCornerShape(12.dp)
        Box(Modifier.size(48.dp).clip(shape).then(if (on) Modifier.border(2.dp, MaterialTheme.colorScheme.primary, shape) else Modifier)
            .clickable(role = Role.RadioButton, onClick = tick(pick)).semantics { contentDescription = label; selected = on }, contentAlignment = Alignment.Center) { tile() }
    }
    Column(Modifier.fillMaxWidth()) {
        SectionLabel("Colour")
        FlowRow { for ((name, shade) in SkillLook.colors) Cell(name, color == name, { pickColor(name) }) { Tile(shade, icon, 36.dp) } }
        SectionLabel("Icon")
        FlowRow { for (name in SkillLook.icons.keys) Cell(name, icon == name, { pickIcon(name) }) { Tile(SkillLook.color(color), name, 36.dp) } }
    }
}

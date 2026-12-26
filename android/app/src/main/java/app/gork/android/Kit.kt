package app.gork.android

import androidx.compose.animation.core.*
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.util.Calendar
import java.util.Date
import java.util.Locale
import kotlin.math.floor

// ---- The pieces of the Today-first screens: colours, type, icons, faces and cards. Sizes are the design's, in dp. ----

/** Colours Material has no slot for. */
val ColorScheme.bar @Composable @ReadOnlyComposable get() = if (isSystemInDarkTheme()) Color(0xFF0C0C0E) else Color(0xFFEEEEF0)
val ColorScheme.selected @Composable @ReadOnlyComposable get() = if (isSystemInDarkTheme()) Color(0xFF26262B) else Color(0xFFDFE0E5)
val ColorScheme.link @Composable @ReadOnlyComposable get() = if (isSystemInDarkTheme()) Color(0xFF5AA9FF) else Color(0xFF0A6CDB)
val ColorScheme.okText @Composable @ReadOnlyComposable get() = if (isSystemInDarkTheme()) OK else Color(0xFF237032)
val OK = Color(0xFF2F9E44)
val ATTENTION = Color(0xFFD08A2E)
val FAILED = Color(0xFFE03131)

/** DM Sans at a size and line height, its line centred like the design's. */
fun type(size: Int, line: Int, weight: Int = 400) = TextStyle(
    fontFamily = Body, fontSize = size.sp, lineHeight = line.sp, fontWeight = FontWeight(weight),
    lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
)

@Composable
fun Words(text: String, size: Int = 15, line: Int = 21, weight: Int = 400, color: Color = MaterialTheme.colorScheme.onBackground, modifier: Modifier = Modifier, maxLines: Int = 1) =
    Text(text, modifier, color, style = type(size, line, weight), maxLines = maxLines, overflow = TextOverflow.Ellipsis)

private fun stroke(d: String, width: Float) = ImageVector.Builder(defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f)
    .addPath(PathParser().parsePathString(d).toNodes(), stroke = SolidColor(Color.Black), strokeLineWidth = width, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round).build()

/** The design's line icons. */
object Glyph {
    val home = stroke("M4 11l8-7 8 7v9h-5v-6H9v6H4z", 1.8f)
    val chat = stroke("M4 5h16v11H10l-4 4v-4H4z", 1.8f)
    val bot = stroke("M5 8h14v11H5zM12 4v4M9.5 13v.01M14.5 13v.01", 1.8f)
    val clock = stroke("M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0 -17 0M12 7.5V12l3 2", 1.8f)
    val settings = stroke("M4 7h9M17 7h3M4 17h3M11 17h9M13 7a2 2 0 1 0 4 0a2 2 0 1 0 -4 0M7 17a2 2 0 1 0 4 0a2 2 0 1 0 -4 0", 1.8f)
    val back = stroke("M19 12H5M11 6l-6 6 6 6", 1.8f)
    val plus = stroke("M12 5v14M5 12h14", 1.8f)
    val more = stroke("M12 5v.01M12 12v.01M12 19v.01", 1.8f)
    val clip = stroke("M19 11l-7.5 7.5a4.5 4.5 0 0 1-6.4-6.4L13 4.3a3 3 0 0 1 4.3 4.3l-7.7 7.7a1.5 1.5 0 0 1-2.2-2.2L14.5 7", 1.8f)
    val up = stroke("M12 19V5M6 11l6-6 6 6", 2.4f)
    val check = stroke("M5 12.5l4.5 4.5L19 7.5", 2.2f)
    val tick = stroke("M5 12.5l4.5 4.5L19 7.5", 2.4f) // small, beside a step
    val cross = stroke("M6 6l12 12M18 6L6 18", 2.2f)
    val stop = stroke("M9 7h6a2 2 0 0 1 2 2v6a2 2 0 0 1 -2 2h-6a2 2 0 0 1 -2 -2v-6a2 2 0 0 1 2 -2z", 2.2f)
    val play = stroke("M8 5.5v13l10.5-6.5z", 2.2f)
    val trash = stroke("M5 7h14M10 7V4.5h4V7M7 7l1 12.5h8L17 7", 2.2f)
    val down = stroke("M6 9l6 6 6-6", 2.4f)
    val search = stroke("M4 11a7 7 0 1 0 14 0a7 7 0 1 0 -14 0M20 20l-3.5-3.5", 1.8f)
}

/** Gork's face as text, for the ask button. */
val FaceFont = FontFamily(Font(R.font.roboto_mono_face, FontWeight.Bold))

/** A bot's face as the lists draw it: [width] wide in a box as tall as its line, with a dot while it works (green) or waits on you (amber).
 *  [ground] is what it sits on, for the ring round the dot. */
@Composable
fun Face(bot: Bot, width: Dp = 44.dp, dot: Color? = null, ground: Color = MaterialTheme.colorScheme.surface) {
    val boxHeight = if (bot.isMaster) width else if (width > 48.dp) 32.dp else if (width > 44.dp) 26.dp else 24.dp
    Box(Modifier.size(width, boxHeight)) {
        Avatar(
            bot,
            width,
            working = bot.isMaster && dot == OK,
            waiting = bot.isMaster && dot == ATTENTION,
            modifier = Modifier.align(Alignment.Center).requiredSize(width),
            idle = dot == OK,
        )
        if (dot != null) Box(Modifier.align(Alignment.BottomEnd).offset(3.dp, 3.dp).size(12.dp).background(ground, CircleShape).padding(2.dp).background(dot, CircleShape)
            .semantics { contentDescription = if (dot == OK) "Working" else "Needs you" })
    }
}

/** Which dot a bot (or a chat) wears. */
fun dot(waiting: Boolean, working: Boolean): Color? = if (waiting) ATTENTION else if (working) OK else null

/** A small grey heading over a group. */
@Composable
fun Heading(text: String, modifier: Modifier = Modifier) =
    Words(text, 14, 20, 600, MaterialTheme.colorScheme.onSurfaceVariant, modifier.padding(bottom = 6.dp).semantics { heading() })

/** A name over a detail, one line each. */
@Composable
fun RowScope.TwoLines(title: String, detail: String, weight: Int = 600) = Column(Modifier.weight(1f)) {
    Words(title, weight = weight)
    Words(detail, 14, 20, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

/** A white card with a hairline; amber and a little thicker when it needs you. */
@Composable
fun Card(modifier: Modifier = Modifier, needsYou: Boolean = false, onClick: (() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(10.dp)
    val edge = if (needsYou) BorderStroke(with(LocalDensity.current) { floor(1.5.dp.toPx()).toDp() }, ATTENTION) else BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)
    Column(modifier.fillMaxWidth().clip(shape).background(MaterialTheme.colorScheme.surface).border(edge, shape)
        .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).padding(edge.width).padding(horizontal = 14.dp, vertical = 12.dp), content = content)
}

/** A 44dp square button with an icon: blue for the main action, outlined for the rest. */
@Composable
fun SquareButton(icon: ImageVector, label: String, primary: Boolean = false, tint: Color? = null, onClick: () -> Unit) {
    val cs = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(10.dp)
    Box(Modifier.size(44.dp).clip(shape).background(if (primary) cs.primary else cs.surface).then(if (primary) Modifier else Modifier.border(1.dp, cs.outlineVariant, shape))
        .clickable(role = Role.Button, onClick = tick(onClick)), contentAlignment = Alignment.Center) {
        Icon(icon, label, Modifier.size(20.dp), tint = if (primary) cs.onPrimary else tint ?: cs.onSurface)
    }
}

/** A 48dp icon with nothing round it, for headers. */
@Composable
fun BarIcon(icon: ImageVector, label: String, tint: Color = MaterialTheme.colorScheme.onSurfaceVariant, enabled: Boolean = true, onClick: () -> Unit) =
    Box(Modifier.size(48.dp).clip(CircleShape).clickable(enabled = enabled, role = Role.Button, onClick = tick(onClick)), contentAlignment = Alignment.Center) {
        Icon(icon, label, Modifier.size(24.dp), tint = if (enabled) tint else tint.copy(alpha = 0.4f))
    }

/** The round blue button that sends, or stops a reply. */
@Composable
fun SendButton(enabled: Boolean, stop: Boolean = false, onClick: () -> Unit) {
    val blue = MaterialTheme.colorScheme.primary
    Box(Modifier.size(44.dp).clip(CircleShape).background(blue.copy(alpha = if (enabled) 1f else 0.5f)).clickable(enabled = enabled, role = Role.Button, onClick = tick(onClick))
        .semantics { contentDescription = if (stop) "Stop" else "Send" }, contentAlignment = Alignment.Center) {
        if (stop) Box(Modifier.size(13.dp).background(Color.White, RoundedCornerShape(3.dp)))
        else Icon(Glyph.up, null, Modifier.size(20.dp), tint = Color.White.copy(alpha = if (enabled) 1f else 0.5f))
    }
}

/** A small ring, a quarter open, turning while a step runs. */
@Composable
fun Ring() {
    val turn by rememberInfiniteTransition(label = "ring").animateFloat(0f, 360f, infiniteRepeatable(tween(900, easing = LinearEasing)), label = "turn")
    val blue = MaterialTheme.colorScheme.primary
    Box(Modifier.size(16.dp).semantics { contentDescription = "Running" }.drawBehind {
        val w = 2.dp.toPx()
        drawArc(blue, turn + 45f, 270f, false, Offset(w / 2, w / 2), Size(size.width - w, size.height - w), style = Stroke(w))
    })
}

/** A page's title, 44dp down (or clear of a taller status bar), with its button on the right. */
@Composable
fun PageTitle(title: String, back: (() -> Unit)? = null, action: @Composable () -> Unit = {}) =
    Row(Modifier.fillMaxWidth().padding(top = maxOf(44.dp, statusBar())).padding(start = if (back != null) 4.dp else 20.dp, end = 8.dp, bottom = 4.dp).height(48.dp), verticalAlignment = Alignment.CenterVertically) {
        if (back != null) BarIcon(Glyph.back, "Back", MaterialTheme.colorScheme.onBackground, onClick = back)
        Words(title, 24, 30, 600, modifier = Modifier.weight(1f).semantics { heading() })
        action()
    }

@Composable fun statusBar() = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
@Composable fun navigationBar() = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()

// ---- Times ----

@Composable
fun clock(at: Long): String = android.text.format.DateFormat.getTimeFormat(LocalContext.current).format(Date(at))

private fun day(at: Long) = java.text.SimpleDateFormat("MMM d", Locale.getDefault()).format(Date(at))

/** Whole days from today to [at]: 0 today, -1 yesterday, 1 tomorrow. */
fun daysFromToday(at: Long): Int {
    val zone = java.time.ZoneId.systemDefault()
    return java.time.temporal.ChronoUnit.DAYS.between(java.time.LocalDate.now(zone), java.time.Instant.ofEpochMilli(at).atZone(zone).toLocalDate()).toInt()
}

/** Today, the time ("2:00 AM"); tomorrow, "Tomorrow 2:00 AM"; further off, the day ("Dec 23"). */
@Composable
fun soon(at: Long): String = when (daysFromToday(at)) { in Int.MIN_VALUE..0 -> clock(at); 1 -> "Tomorrow ${clock(at)}"; else -> day(at) }

/** "Today 6:00 PM", "Tomorrow 8:00 AM", "Mon 9:00 AM", or "Jan 1" past a week. */
@Composable
fun friendly(at: Long): String = when (val d = daysFromToday(at)) {
    0 -> "Today ${clock(at)}"
    1 -> "Tomorrow ${clock(at)}"
    -1 -> "Yesterday ${clock(at)}"
    in -5..5 -> java.text.SimpleDateFormat("EEE", Locale.getDefault()).format(Date(at)) + " " + clock(at)
    else -> day(at)
}

/** For a list grouped by day: the time today and yesterday, the day before that. */
@Composable
fun stamp(at: Long): String = if (daysFromToday(at) >= -1) clock(at) else day(at)

fun greeting(): String = when (Calendar.getInstance().get(Calendar.HOUR_OF_DAY)) { in 5..11 -> "Good morning"; in 12..16 -> "Good afternoon"; else -> "Good evening" }

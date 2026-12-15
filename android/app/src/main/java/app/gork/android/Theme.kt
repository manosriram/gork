package app.gork.android

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

// Graphite: near-black (or cool off-white) grounds, hairline outlines, monochrome actions.
// Colour comes from the bots' block characters, not the chrome. primary is the action ink; primaryContainer the soft fill.
private val Light = lightColorScheme(
    primary = Color(0xFF141416), onPrimary = Color.White, secondary = Color(0xFF2A2A2F), onSecondary = Color.White,
    primaryContainer = Color(0xFFF0F0F2), onPrimaryContainer = Color(0xFF141416),
    background = Color(0xFFF7F7F8), onBackground = Color(0xFF141416),
    surface = Color.White, onSurface = Color(0xFF141416), surfaceVariant = Color(0xFFF0F0F2), onSurfaceVariant = Color(0xFF6C6C74),
    surfaceContainer = Color(0xFFF0F0F2), surfaceContainerHigh = Color.White, surfaceContainerLow = Color(0xFFFAFAFB),
    outline = Color(0xFFD4D4DA), outlineVariant = Color(0xFFE6E6EA), inverseSurface = Color(0xFF141416), inverseOnSurface = Color.White,
    error = Color(0xFFC92A2A), errorContainer = Color(0xFFFDECEC), onErrorContainer = Color(0xFF7A1010),
    tertiary = Color(0xFF2F9E44), scrim = Color.Black,
)

private val Dark = darkColorScheme(
    primary = Color(0xFFF4F4F5), onPrimary = Color(0xFF111113), secondary = Color(0xFFD4D4D8), onSecondary = Color(0xFF111113),
    primaryContainer = Color(0xFF202024), onPrimaryContainer = Color(0xFFF4F4F5),
    background = Color(0xFF111113), onBackground = Color(0xFFF4F4F5),
    surface = Color(0xFF111113), onSurface = Color(0xFFF4F4F5), surfaceVariant = Color(0xFF202024), onSurfaceVariant = Color(0xFF9C9CA4),
    surfaceContainer = Color(0xFF1A1A1D), surfaceContainerHigh = Color(0xFF202024), surfaceContainerLow = Color(0xFF151517),
    outline = Color(0xFF3A3A40), outlineVariant = Color(0xFF26262B), inverseSurface = Color(0xFFF4F4F5), inverseOnSurface = Color(0xFF111113),
    error = Color(0xFFFF7A7E), errorContainer = Color(0xFF5C1717), onErrorContainer = Color(0xFFFFE3E3),
    tertiary = Color(0xFF5DD37E), scrim = Color.Black,
)

/** The page ground: a soft vertical fall-off rather than a flat fill. */
@Composable
fun backdrop(): androidx.compose.ui.graphics.Brush = androidx.compose.ui.graphics.Brush.verticalGradient(
    if (isSystemInDarkTheme()) listOf(Color(0xFF18181B), Color(0xFF0D0D0F)) else listOf(Color(0xFFFBFBFC), Color(0xFFF0F0F2)))

// Bricolage Grotesque for titles, DM Sans for body and labels, IBM Plex Mono for code (SIL OFL, res/font; the first two are variable files).
@OptIn(ExperimentalTextApi::class)
private fun variable(res: Int, weights: List<Int>) = FontFamily(weights.map { w ->
    Font(res, FontWeight(w), variationSettings = FontVariation.Settings(FontVariation.weight(w)))
})
private val Display = variable(R.font.bricolage, listOf(400, 500, 600, 700, 800))
private val Body = variable(R.font.dm_sans, listOf(400, 500, 600, 700, 800))
val Mono = FontFamily(Font(R.font.plex_mono, FontWeight.Normal), Font(R.font.plex_mono_medium, FontWeight.Medium))

private val base = Typography()
private fun TextStyle.r(weight: Int, size: Int? = null, line: Int? = null, track: Double = 0.0, family: FontFamily = Body) = copy(
    fontFamily = family, fontWeight = FontWeight(weight), letterSpacing = track.sp,
    fontSize = size?.sp ?: fontSize, lineHeight = line?.sp ?: lineHeight,
)
// Bold titles and labels over a plain body.
private val Type = Typography(
    displaySmall = base.displaySmall.r(800, track = -1.0, family = Display),
    headlineLarge = base.headlineLarge.r(800, track = -0.8, family = Display),
    headlineMedium = base.headlineMedium.r(800, 28, 34, -0.6, family = Display),
    headlineSmall = base.headlineSmall.r(700, track = -0.4, family = Display),
    titleLarge = base.titleLarge.r(800, 21, 27, -0.3, family = Display),
    titleMedium = base.titleMedium.r(700, 16, 22),
    titleSmall = base.titleSmall.r(700),
    bodyLarge = base.bodyLarge.r(400, 16, 23),
    bodyMedium = base.bodyMedium.r(400, 14, 20),
    bodySmall = base.bodySmall.r(400, 12, 17),
    labelLarge = base.labelLarge.r(700, 14, 20),
    labelMedium = base.labelMedium.r(700, 12, 16),
    labelSmall = base.labelSmall.r(700, 11, 16, 0.8),
)

@Composable
fun GorkTheme(content: @Composable () -> Unit) {
    val cs = if (isSystemInDarkTheme()) Dark else Light
    // Text outside a Surface uses LocalContentColor, which is black unless set: make it follow the theme.
    MaterialTheme(colorScheme = cs, typography = Type) { CompositionLocalProvider(LocalContentColor provides cs.onBackground, content = content) }
}

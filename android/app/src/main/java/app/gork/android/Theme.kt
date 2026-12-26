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

// Sky palette: aligned with the macOS app's Sky light & dark themes (verified >=4.5:1 contrast pairs).
// primaryContainer is the soft selected fill; tertiary is the teal-green ok/running accent.
private val Light = lightColorScheme(
    primary = Color(0xFF1F5FA8), onPrimary = Color.White, secondary = Color(0xFF122033), onSecondary = Color.White,
    primaryContainer = Color(0xFFD9E8F9), onPrimaryContainer = Color(0xFF122033),
    background = Color(0xFFF6FAFF), onBackground = Color(0xFF122033),
    surface = Color.White, onSurface = Color(0xFF122033), surfaceVariant = Color(0xFFEBF3FC), onSurfaceVariant = Color(0xFF4E6078),
    surfaceContainer = Color(0xFFEBF3FC), surfaceContainerHigh = Color.White, surfaceContainerLow = Color(0xFFEFF6FE),
    outline = Color(0xFFB8CFE8), outlineVariant = Color(0xFFCFDFF0), inverseSurface = Color(0xFF122033), inverseOnSurface = Color.White,
    error = Color(0xFFC02626), errorContainer = Color(0xFFFDECEC), onErrorContainer = Color(0xFF7A1010),
    tertiary = Color(0xFF0E9384), scrim = Color.Black,
)

private val Dark = darkColorScheme(
    primary = Color(0xFF2A6FC2), onPrimary = Color.White, secondary = Color(0xFFC6DFFA), onSecondary = Color(0xFF10151C),
    primaryContainer = Color(0xFF243347), onPrimaryContainer = Color(0xFFF0F5FB),
    background = Color(0xFF10151C), onBackground = Color(0xFFF0F5FB),
    surface = Color(0xFF17202B), onSurface = Color(0xFFF0F5FB), surfaceVariant = Color(0xFF1E2937), onSurfaceVariant = Color(0xFF9AA9BC),
    surfaceContainer = Color(0xFF1E2937), surfaceContainerHigh = Color(0xFF243347), surfaceContainerLow = Color(0xFF131A23),
    outline = Color(0xFF334458), outlineVariant = Color(0xFF253140), inverseSurface = Color(0xFFF0F5FB), inverseOnSurface = Color(0xFF10151C),
    error = Color(0xFFFF7A7A), errorContainer = Color(0xFF5C1717), onErrorContainer = Color(0xFFFFE3E3),
    tertiary = Color(0xFF3CC9B8), scrim = Color.Black,
)

// DM Sans for everything, IBM Plex Mono for code (SIL OFL, res/font; DM Sans is a variable file, drawn at its 14pt optical size like the design).
@OptIn(ExperimentalTextApi::class)
private fun variable(res: Int, weights: List<Int>) = FontFamily(weights.map { w ->
    Font(res, FontWeight(w), variationSettings = FontVariation.Settings(FontVariation.weight(w), FontVariation.Setting("opsz", 14f)))
})
val Body = variable(R.font.dm_sans, listOf(400, 500, 600, 700, 800))
val Mono = FontFamily(Font(R.font.plex_mono, FontWeight.Normal), Font(R.font.plex_mono_medium, FontWeight.Medium))

private val base = Typography()
private fun TextStyle.r(weight: Int, size: Int? = null, line: Int? = null, track: Double = 0.0) = copy(
    fontFamily = Body, fontWeight = FontWeight(weight), letterSpacing = track.sp,
    fontSize = size?.sp ?: fontSize, lineHeight = line?.sp ?: lineHeight,
)
// Bold titles and labels over a plain body.
private val Type = Typography(
    displaySmall = base.displaySmall.r(600),
    headlineLarge = base.headlineLarge.r(600),
    headlineMedium = base.headlineMedium.r(600, 24, 30),
    headlineSmall = base.headlineSmall.r(600),
    titleLarge = base.titleLarge.r(600, 18, 24),
    titleMedium = base.titleMedium.r(600, 15, 21),
    titleSmall = base.titleSmall.r(600),
    bodyLarge = base.bodyLarge.r(400, 16, 24),
    bodyMedium = base.bodyMedium.r(400, 14, 20),
    bodySmall = base.bodySmall.r(400, 12, 17),
    labelLarge = base.labelLarge.r(600, 14, 20),
    labelMedium = base.labelMedium.r(600, 12, 16),
    labelSmall = base.labelSmall.r(600, 11, 16),
)

@Composable
fun GorkTheme(content: @Composable () -> Unit) {
    val cs = if (isSystemInDarkTheme()) Dark else Light
    // Text outside a Surface uses LocalContentColor, which is black unless set: make it follow the theme.
    MaterialTheme(colorScheme = cs, typography = Type) { CompositionLocalProvider(LocalContentColor provides cs.onBackground, content = content) }
}

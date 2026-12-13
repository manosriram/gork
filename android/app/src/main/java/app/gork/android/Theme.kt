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

// Soft clay · Tangerine (design canvas, "Android UI kit" B2). primary is the deep end of the orange gradient,
// secondary its light end; onPrimary is dark ink, which reads better on orange than white.
private val Light = lightColorScheme(
    primary = Color(0xFFFF8A3D), onPrimary = Color(0xFF3A1E08), secondary = Color(0xFFFFB27A), onSecondary = Color(0xFF3A1E08),
    primaryContainer = Color(0xFFFFE7D3), onPrimaryContainer = Color(0xFFB4520F),
    background = Color(0xFFFFF9F2), onBackground = Color(0xFF2A1E16),
    surface = Color.White, onSurface = Color(0xFF2A1E16), surfaceVariant = Color(0xFFFFF4EA), onSurfaceVariant = Color(0xFF85736A),
    surfaceContainer = Color(0xFFFBF2E8), surfaceContainerHigh = Color.White, surfaceContainerLow = Color(0xFFFFFBF7),
    outline = Color(0xFFF0E1D4), outlineVariant = Color(0xFFF3E8DD), inverseSurface = Color(0xFF3A2A20), inverseOnSurface = Color.White,
    error = Color(0xFFE5484D), errorContainer = Color(0xFFFFE3E3), onErrorContainer = Color(0xFF7A1010),
    tertiary = Color(0xFF3DBE62), scrim = Color(0xFFA05A28),
)

private val Dark = darkColorScheme(
    primary = Color(0xFFFF9A55), onPrimary = Color(0xFF2A1405), secondary = Color(0xFFFFB27A), onSecondary = Color(0xFF2A1405),
    primaryContainer = Color(0xFF4A2E1C), onPrimaryContainer = Color(0xFFFFB27A),
    background = Color(0xFF1B1512), onBackground = Color(0xFFF6EDE6),
    surface = Color(0xFF29211C), onSurface = Color(0xFFF6EDE6), surfaceVariant = Color(0xFF332A24), onSurfaceVariant = Color(0xFFB3A398),
    surfaceContainer = Color(0xFF221B17), surfaceContainerHigh = Color(0xFF2E2520), surfaceContainerLow = Color(0xFF1F1915),
    outline = Color(0xFF433730), outlineVariant = Color(0xFF3A302A), inverseSurface = Color(0xFFF6EDE6), inverseOnSurface = Color(0xFF2A1E16),
    error = Color(0xFFFF7A7E), errorContainer = Color(0xFF5C1717), onErrorContainer = Color(0xFFFFE3E3),
    tertiary = Color(0xFF5DD37E), scrim = Color.Black,
)

// Nunito: a rounded sans, Android's stand-in for the Mac app's SF Rounded (SIL OFL, res/font/nunito.ttf, one variable file).
@OptIn(ExperimentalTextApi::class)
private val Rounded = FontFamily(listOf(400, 500, 600, 700, 800, 900).map { w ->
    Font(R.font.nunito, FontWeight(w), variationSettings = FontVariation.Settings(FontVariation.weight(w)))
})

private val base = Typography()
private fun TextStyle.r(weight: Int, size: Int? = null, line: Int? = null, track: Double = 0.0) = copy(
    fontFamily = Rounded, fontWeight = FontWeight(weight), letterSpacing = track.sp,
    fontSize = size?.sp ?: fontSize, lineHeight = line?.sp ?: lineHeight,
)
// Clay type: extra-bold titles, heavy labels, semi-bold body (thin text looks lost next to puffy controls).
private val Type = Typography(
    displaySmall = base.displaySmall.r(800, track = -1.0),
    headlineLarge = base.headlineLarge.r(800, track = -0.8),
    headlineMedium = base.headlineMedium.r(800, 28, 34, -0.6),
    headlineSmall = base.headlineSmall.r(700, track = -0.4),
    titleLarge = base.titleLarge.r(800, 21, 27, -0.3),
    titleMedium = base.titleMedium.r(800, 16, 22),
    titleSmall = base.titleSmall.r(800),
    bodyLarge = base.bodyLarge.r(600, 16, 23),
    bodyMedium = base.bodyMedium.r(600, 14, 20),
    bodySmall = base.bodySmall.r(600, 12, 17),
    labelLarge = base.labelLarge.r(800, 14, 20),
    labelMedium = base.labelMedium.r(700, 12, 16),
    labelSmall = base.labelSmall.r(800, 11, 16, 0.8),
)

@Composable
fun GorkTheme(content: @Composable () -> Unit) {
    val cs = if (isSystemInDarkTheme()) Dark else Light
    // Text outside a Surface uses LocalContentColor, which is black unless set: make it follow the theme.
    MaterialTheme(colorScheme = cs, typography = Type) { CompositionLocalProvider(LocalContentColor provides cs.onBackground, content = content) }
}

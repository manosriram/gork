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

private val Light = lightColorScheme(
    primary = Color(0xFF4F46E5), onPrimary = Color.White, primaryContainer = Color(0xFFE7E5FF), onPrimaryContainer = Color(0xFF231C9C),
    background = Color(0xFFFAF8F4), onBackground = Color(0xFF1C1B19),
    surface = Color.White, onSurface = Color(0xFF1C1B19), surfaceVariant = Color(0xFFF3F1EC), onSurfaceVariant = Color(0xFF6F6A62),
    surfaceContainer = Color(0xFFF6F4EF), surfaceContainerHigh = Color.White, surfaceContainerLow = Color(0xFFFBFAF7),
    outline = Color(0xFFD9D4CA), outlineVariant = Color(0xFFE9E5DD),
    error = Color(0xFFC92A2A), errorContainer = Color(0xFFFFE3E3), onErrorContainer = Color(0xFF7A1010),
    tertiary = Color(0xFF2B8A3E),
)

private val Dark = darkColorScheme(
    primary = Color(0xFF9D97FF), onPrimary = Color(0xFF17117A), primaryContainer = Color(0xFF332C9E), onPrimaryContainer = Color(0xFFE7E5FF),
    background = Color(0xFF131211), onBackground = Color(0xFFF2EFEA),
    surface = Color(0xFF1D1C1A), onSurface = Color(0xFFF2EFEA), surfaceVariant = Color(0xFF2A2826), onSurfaceVariant = Color(0xFFA8A29A),
    surfaceContainer = Color(0xFF221F1D), surfaceContainerHigh = Color(0xFF272523), surfaceContainerLow = Color(0xFF1A1917),
    outline = Color(0xFF47433F), outlineVariant = Color(0xFF34312E),
    error = Color(0xFFFF8787), errorContainer = Color(0xFF5C1717), onErrorContainer = Color(0xFFFFE3E3),
    tertiary = Color(0xFF69DB7C),
)

// Nunito: a rounded sans, Android's stand-in for the Mac app's SF Rounded (SIL OFL, res/font/nunito.ttf, one variable file).
@OptIn(ExperimentalTextApi::class)
private val Rounded = FontFamily(listOf(400, 500, 600, 700, 800).map { w ->
    Font(R.font.nunito, FontWeight(w), variationSettings = FontVariation.Settings(FontVariation.weight(w)))
})

private val base = Typography()
private fun TextStyle.r(weight: Int, size: Int? = null, line: Int? = null, track: Double = 0.0) = copy(
    fontFamily = Rounded, fontWeight = FontWeight(weight), letterSpacing = track.sp,
    fontSize = size?.sp ?: fontSize, lineHeight = line?.sp ?: lineHeight,
)
// Sizes and weights follow the Mac app: bold, slightly tight titles; medium labels; relaxed body.
private val Type = Typography(
    displaySmall = base.displaySmall.r(800, track = -1.0),
    headlineLarge = base.headlineLarge.r(800, track = -0.8),
    headlineMedium = base.headlineMedium.r(800, 28, 34, -0.6),
    headlineSmall = base.headlineSmall.r(700, track = -0.4),
    titleLarge = base.titleLarge.r(700, 21, 27, -0.3),
    titleMedium = base.titleMedium.r(700, 16, 22),
    titleSmall = base.titleSmall.r(700),
    bodyLarge = base.bodyLarge.r(500, 16, 23),
    bodyMedium = base.bodyMedium.r(500, 14, 20),
    bodySmall = base.bodySmall.r(500, 12, 17),
    labelLarge = base.labelLarge.r(700, 14, 20),
    labelMedium = base.labelMedium.r(600, 12, 16),
    labelSmall = base.labelSmall.r(600, 11, 16),
)

@Composable
fun GorkTheme(content: @Composable () -> Unit) {
    val cs = if (isSystemInDarkTheme()) Dark else Light
    // Text outside a Surface uses LocalContentColor, which is black unless set: make it follow the theme.
    MaterialTheme(colorScheme = cs, typography = Type) { CompositionLocalProvider(LocalContentColor provides cs.onBackground, content = content) }
}

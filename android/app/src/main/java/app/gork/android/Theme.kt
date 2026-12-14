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

// Quiet (design canvas, "Android redesign C · Stage"): white and warm greys, near-black for actions.
// Colour comes from the bots' avatars, not the chrome. primary is the action ink; primaryContainer the soft grey fill.
private val Light = lightColorScheme(
    primary = Color(0xFF1F1B18), onPrimary = Color.White, secondary = Color(0xFF3A332E), onSecondary = Color.White,
    primaryContainer = Color(0xFFF4F0EC), onPrimaryContainer = Color(0xFF1F1B18),
    background = Color.White, onBackground = Color(0xFF1F1B18),
    surface = Color.White, onSurface = Color(0xFF1F1B18), surfaceVariant = Color(0xFFF4F0EC), onSurfaceVariant = Color(0xFF6F665F),
    surfaceContainer = Color(0xFFF4F0EC), surfaceContainerHigh = Color.White, surfaceContainerLow = Color(0xFFFAF8F6),
    outline = Color(0xFFD9D1CA), outlineVariant = Color(0xFFEEE8E2), inverseSurface = Color(0xFF1F1B18), inverseOnSurface = Color.White,
    error = Color(0xFFC92A2A), errorContainer = Color(0xFFFDECEC), onErrorContainer = Color(0xFF7A1010),
    tertiary = Color(0xFF2F9E44), scrim = Color.Black,
)

private val Dark = darkColorScheme(
    primary = Color(0xFFF3EEE9), onPrimary = Color(0xFF161412), secondary = Color(0xFFD9D1CA), onSecondary = Color(0xFF161412),
    primaryContainer = Color(0xFF2A2622), onPrimaryContainer = Color(0xFFF3EEE9),
    background = Color(0xFF161412), onBackground = Color(0xFFF3EEE9),
    surface = Color(0xFF161412), onSurface = Color(0xFFF3EEE9), surfaceVariant = Color(0xFF2A2622), onSurfaceVariant = Color(0xFFA89F97),
    surfaceContainer = Color(0xFF221F1C), surfaceContainerHigh = Color(0xFF2A2622), surfaceContainerLow = Color(0xFF1B1916),
    outline = Color(0xFF4A433E), outlineVariant = Color(0xFF332E2A), inverseSurface = Color(0xFFF3EEE9), inverseOnSurface = Color(0xFF161412),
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
// Bold titles and labels over a plain body.
private val Type = Typography(
    displaySmall = base.displaySmall.r(800, track = -1.0),
    headlineLarge = base.headlineLarge.r(800, track = -0.8),
    headlineMedium = base.headlineMedium.r(800, 28, 34, -0.6),
    headlineSmall = base.headlineSmall.r(700, track = -0.4),
    titleLarge = base.titleLarge.r(800, 21, 27, -0.3),
    titleMedium = base.titleMedium.r(800, 16, 22),
    titleSmall = base.titleSmall.r(800),
    bodyLarge = base.bodyLarge.r(500, 16, 23),
    bodyMedium = base.bodyMedium.r(500, 14, 20),
    bodySmall = base.bodySmall.r(500, 12, 17),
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

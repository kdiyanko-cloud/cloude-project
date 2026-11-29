package ro.yoyo.core

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** Tema „Indigo și șofran”, colțuri rotunjite. Aceleași valori sunt în Theme.xaml (Windows Admin). */
object Yoyo {
    val Primary = Color(0xFF4F46E5)
    val PrimarySoft = Color(0xFFECEBFD)
    val Dark = Color(0xFF15142B)
    val Accent = Color(0xFFFFB020)
    val AccentInk = Color(0xFF2A1F00)
    val Background = Color(0xFFF5F5FA)
    val Surface = Color(0xFFFFFFFF)
    val Muted = Color(0xFF6B6D80)
    val Line = Color(0xFFE2E2EA)
    val Good = Color(0xFF17703C)
    val GoodSoft = Color(0xFFDDF5E6)
    val Warn = Color(0xFF8A5A00)
    val WarnSoft = Color(0xFFFFF3D6)
    val Bad = Color(0xFFA22020)
    val BadSoft = Color(0xFFFDE2E2)
    val Info = Color(0xFF1E4FA8)
    val InfoSoft = Color(0xFFE6F0FF)

    val RadiusL = 18.dp
    val RadiusM = 12.dp
    val ShapeL = RoundedCornerShape(RadiusL)
    val ShapeM = RoundedCornerShape(RadiusM)
}

private val scheme = lightColorScheme(
    primary = Yoyo.Primary, onPrimary = Color.White,
    primaryContainer = Yoyo.PrimarySoft, onPrimaryContainer = Yoyo.Primary,
    secondary = Yoyo.Accent, onSecondary = Yoyo.AccentInk,
    tertiary = Yoyo.Dark, onTertiary = Color.White,
    background = Yoyo.Background, onBackground = Yoyo.Dark,
    surface = Yoyo.Surface, onSurface = Yoyo.Dark, surfaceVariant = Color(0xFFF0F0F5), onSurfaceVariant = Yoyo.Muted,
    outline = Yoyo.Line, error = Yoyo.Bad,
)

private val type = Typography(
    headlineLarge = TextStyle(fontSize = 30.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = (-0.5).sp),
    headlineMedium = TextStyle(fontSize = 24.sp, fontWeight = FontWeight.ExtraBold),
    titleLarge = TextStyle(fontSize = 20.sp, fontWeight = FontWeight.Bold),
    titleMedium = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.Bold),
    bodyLarge = TextStyle(fontSize = 16.sp),
    bodyMedium = TextStyle(fontSize = 14.sp),
    labelLarge = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.Bold),
    labelSmall = TextStyle(fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.8.sp),
)

@Composable
fun YoyoTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = scheme, typography = type,
        shapes = Shapes(small = Yoyo.ShapeM, medium = Yoyo.ShapeM, large = Yoyo.ShapeL, extraLarge = Yoyo.ShapeL),
        content = content,
    )
}

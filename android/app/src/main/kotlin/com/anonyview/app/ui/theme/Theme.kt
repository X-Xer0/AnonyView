package com.anonyview.app.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp

private val LightColors =
  lightColorScheme(
    primary = AccentBlue,
    onPrimary = androidx.compose.ui.graphics.Color.White,
    primaryContainer = LightPrimaryContainer,
    onPrimaryContainer = LightOnPrimaryContainer,
    secondary = AccentBlue,
    onSecondary = androidx.compose.ui.graphics.Color.White,
    background = LightBackground,
    onBackground = LightOnSurface,
    surface = LightSurface,
    onSurface = LightOnSurface,
    surfaceVariant = LightHover,
    onSurfaceVariant = LightMuted,
    surfaceContainerLowest = androidx.compose.ui.graphics.Color(0xFFFFFFFF),
    surfaceContainerLow = androidx.compose.ui.graphics.Color(0xFFFAFAFA),
    surfaceContainer = androidx.compose.ui.graphics.Color(0xFFF5F5F5),
    surfaceContainerHigh = androidx.compose.ui.graphics.Color(0xFFEEEEEE),
    surfaceContainerHighest = androidx.compose.ui.graphics.Color(0xFFE8E8E8),
    outline = LightBorder,
    outlineVariant = LightBorder,
    error = androidx.compose.ui.graphics.Color(0xFFBA1A1A),
  )

private val DarkColors =
  darkColorScheme(
    primary = AccentTextDark,
    onPrimary = androidx.compose.ui.graphics.Color.Black,
    primaryContainer = DarkPrimaryContainer,
    onPrimaryContainer = DarkOnPrimaryContainer,
    secondary = AccentTextDark,
    onSecondary = androidx.compose.ui.graphics.Color.Black,
    background = DarkBackground,
    onBackground = DarkOnSurface,
    surface = DarkSurface,
    onSurface = DarkOnSurface,
    surfaceVariant = DarkHover,
    onSurfaceVariant = DarkMuted,
    surfaceContainerLowest = androidx.compose.ui.graphics.Color(0xFF000000),
    surfaceContainerLow = androidx.compose.ui.graphics.Color(0xFF0D0D0D),
    surfaceContainer = androidx.compose.ui.graphics.Color(0xFF141414),
    surfaceContainerHigh = androidx.compose.ui.graphics.Color(0xFF1C1C1C),
    surfaceContainerHighest = androidx.compose.ui.graphics.Color(0xFF262626),
    outline = DarkBorder,
    outlineVariant = DarkBorder,
    error = androidx.compose.ui.graphics.Color(0xFFFFB4AB),
  )

private val AppShapes =
  Shapes(
    extraSmall = RoundedCornerShape(4.dp),
    small = RoundedCornerShape(8.dp),
    medium = RoundedCornerShape(12.dp),
    large = RoundedCornerShape(16.dp),
    extraLarge = RoundedCornerShape(24.dp),
  )

@Composable
fun AnonyViewTheme(
  darkTheme: Boolean = isSystemInDarkTheme(),
  content: @Composable () -> Unit,
) {
  MaterialTheme(
    colorScheme = if (darkTheme) DarkColors else LightColors,
    typography = AppTypography,
    shapes = AppShapes,
    content = content,
  )
}

package com.anonyview.app.ui.theme

import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color

// AnonyView palette: mirrors the web UI tokens (ui/src/styles.css) at WCAG-AA-safe accent.
val AccentBlue = Color(0xFF0064D1)
val AccentBlueHover = Color(0xFF0053AD)

/** Accent as *text* on black: #0064D1 on black is only 3.74:1, this is 11.24:1. */
val AccentTextDark = Color(0xFF8FC1FF)

val LightBackground = Color(0xFFFFFFFF)
val LightSurface = Color(0xFFFFFFFF)
val LightOnSurface = Color(0xFF171717)
val LightMuted = Color(0xFF737373)
val LightBorder = Color(0xFFDBDBDB)
val LightHover = Color(0xFFF5F5F5)
val LightSkeleton = Color(0xFFEFEFEF)
val LightPrimaryContainer = Color(0xFFEAF3FE)
val LightOnPrimaryContainer = Color(0xFF0B3D66)

val DarkBackground = Color(0xFF000000)
val DarkSurface = Color(0xFF000000)
val DarkOnSurface = Color(0xFFF5F5F5)
val DarkMuted = Color(0xFFA8A8A8)
val DarkBorder = Color(0xFF262626)
val DarkHover = Color(0xFF1C1C1C)
val DarkSkeleton = Color(0xFF262626)
val DarkPrimaryContainer = Color(0xFF123a5f)
val DarkOnPrimaryContainer = Color(0xFFD6E9FF)

/** Instagram story-ring gradient (seen ring). */
val StoryRingBrush =
  Brush.sweepGradient(
    listOf(
      Color(0xFFFEDA75),
      Color(0xFFFA7E1E),
      Color(0xFFD62976),
      Color(0xFF962FBF),
      Color(0xFF4F5BD5),
      Color(0xFFFEDA75),
    ),
  )

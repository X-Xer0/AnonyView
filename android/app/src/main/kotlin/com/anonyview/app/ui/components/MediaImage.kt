package com.anonyview.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
// (Color.Transparent letterbox: parent background shows through for Fit images.)
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import coil3.request.crossfade
import com.anonyview.app.ui.theme.LightSkeleton

/**
 * Image with the web MediaImage contract: never a broken-image glyph.
 * Empty URL or load failure degrades to a skeleton placeholder.
 * Decode is capped at [targetWidthPx] (Realme 5 Pro tiles ≈ 353px) for RAM.
 */
@Composable
fun MediaImage(
  url: String?,
  contentDescription: String?,
  modifier: Modifier = Modifier,
  contentScale: ContentScale = ContentScale.Crop,
  targetWidthPx: Int = 800,
  onLoad: (() -> Unit)? = null,
) {
  val context = LocalContext.current
  var failed by remember(url) { mutableStateOf(false) }
  if (url.isNullOrEmpty() || failed) {
    Box(
      modifier = modifier.background(MaterialTheme.colorScheme.surfaceVariant),
      contentAlignment = Alignment.Center,
    ) {
      if (!contentDescription.isNullOrEmpty()) {
        Icon(
          painter = androidx.compose.ui.res.painterResource(com.anonyview.app.R.drawable.ic_image),
          contentDescription = contentDescription,
          tint = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
    }
    return
  }
  val request =
    remember(url, targetWidthPx) {
      ImageRequest.Builder(context)
        .data(url)
        .size(targetWidthPx, targetWidthPx)
        .crossfade(true)
        .build()
    }
  Box(modifier = modifier.background(Color.Transparent)) {
    AsyncImage(
      model = request,
      contentDescription = contentDescription,
      contentScale = contentScale,
      modifier = Modifier.fillMaxSize(),
      onSuccess = { onLoad?.invoke() },
      onError = { failed = true },
    )
  }
}

fun placeholderColor(dark: Boolean): Color = if (dark) Color(0xFF262626) else LightSkeleton

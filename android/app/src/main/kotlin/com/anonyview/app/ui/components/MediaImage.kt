package com.anonyview.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.IntSize
import coil3.ImageLoader
import coil3.compose.AsyncImage
import coil3.network.HttpException
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.ImageRequest
import coil3.size.Scale
import com.anonyview.app.R
import com.anonyview.app.domain.validMediaUrl
import okhttp3.OkHttpClient
import kotlin.math.sqrt

class MediaLoaders(context: android.content.Context, val http: OkHttpClient) {
  val images = ImageLoader.Builder(context.applicationContext)
    .components { add(OkHttpNetworkFetcherFactory(http)) }
    .diskCache(null)
    .build()
}

val LocalMedia = staticCompositionLocalOf<MediaLoaders> { error("Missing media loaders") }

internal fun measuredTarget(size: IntSize, maxPixels: Int): IntSize {
  val ratio = sqrt(maxPixels.toDouble() / (size.width.toLong() * size.height)).coerceAtMost(1.0)
  return IntSize(maxOf(1, (size.width * ratio).toInt()), maxOf(1, (size.height * ratio).toInt()))
}

@Composable
fun MediaImage(
  url: String?,
  contentDescription: String?,
  modifier: Modifier = Modifier,
  contentScale: ContentScale = ContentScale.Crop,
  maxPixels: Int = 300_000,
  onLoad: (() -> Unit)? = null,
  onFailure: ((PlaybackFailure) -> Unit)? = null,
) {
  val context = LocalContext.current
  var size by remember { mutableStateOf(IntSize.Zero) }
  var failed by remember(url) { mutableStateOf<PlaybackFailure?>(null) }
  val valid = remember(url) { !url.isNullOrEmpty() && validMediaUrl(url) }
  Box(modifier.onSizeChanged { size = it }, contentAlignment = Alignment.Center) {
    if (!valid || failed != null) {
      LaunchedEffect(url, failed) { onFailure?.invoke(failed ?: PlaybackFailure.UNAVAILABLE) }
      Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surfaceVariant), contentAlignment = Alignment.Center) {
        Icon(painterResource(R.drawable.ic_image), contentDescription, tint = MaterialTheme.colorScheme.onSurfaceVariant)
      }
    } else if (size.width > 0 && size.height > 0) {
      val request = remember(url, size, maxPixels, contentScale) {
        val target = measuredTarget(size, maxPixels)
        ImageRequest.Builder(context).data(url).size(target.width, target.height)
          .scale(if (contentScale == ContentScale.Crop) Scale.FILL else Scale.FIT).build()
      }
      AsyncImage(model = request, imageLoader = LocalMedia.current.images, contentDescription = contentDescription,
        contentScale = contentScale, modifier = Modifier.fillMaxSize(), onSuccess = { onLoad?.invoke() },
        onError = {
          val status = (it.result.throwable as? HttpException)?.response?.code
          failed = if (status in listOf(401, 403, 404, 410)) PlaybackFailure.DENIED else PlaybackFailure.UNAVAILABLE
        })
    }
  }
}

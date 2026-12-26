package com.anonyview.app.ui.components

import android.animation.ValueAnimator
import android.view.ViewGroup
import androidx.annotation.OptIn
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import androidx.media3.common.AudioAttributes
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import com.anonyview.app.R
import com.anonyview.app.domain.MediaItemDTO
import com.anonyview.app.domain.validMediaUrl
import kotlinx.coroutines.delay

enum class PlaybackFailure { UNAVAILABLE, DENIED, DECODER, NETWORK }

@OptIn(UnstableApi::class)
private fun reason(error: PlaybackException): PlaybackFailure {
  val http = error.cause as? HttpDataSource.InvalidResponseCodeException
  return when {
    http?.responseCode in listOf(401, 403, 404, 410) -> PlaybackFailure.DENIED
    error.errorCode in 4000..4999 -> PlaybackFailure.DECODER
    error.errorCode in 2000..2999 -> PlaybackFailure.NETWORK
    else -> PlaybackFailure.UNAVAILABLE
  }
}

@OptIn(UnstableApi::class)
@Composable
private fun VideoSurface(
  url: String,
  playing: Boolean,
  muted: Boolean,
  onReady: () -> Unit,
  onPaused: () -> Unit,
  onEnded: () -> Unit,
  onFailure: (PlaybackFailure) -> Unit,
  progress: MutableFloatState,
) {
  val context = LocalContext.current
  val http = LocalMedia.current.http
  val ready by rememberUpdatedState(onReady)
  val ended by rememberUpdatedState(onEnded)
  val failed by rememberUpdatedState(onFailure)
  val paused by rememberUpdatedState(onPaused)
  val player = remember(url, http) {
    require(validMediaUrl(url))
    ExoPlayer.Builder(context)
      .setMediaSourceFactory(DefaultMediaSourceFactory(OkHttpDataSource.Factory(http)))
      .setAudioAttributes(AudioAttributes.DEFAULT, true)
      .setHandleAudioBecomingNoisy(true)
      .build()
  }
  DisposableEffect(player) {
    val listener = object : Player.Listener {
      override fun onPlaybackStateChanged(playbackState: Int) {
        if (playbackState == Player.STATE_READY) ready()
        if (playbackState == Player.STATE_ENDED) ended()
      }
      override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
        if (!playWhenReady && reason != Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST) paused()
      }
      override fun onPlayerError(error: PlaybackException) { failed(reason(error)) }
    }
    player.addListener(listener)
    player.volume = if (muted) 0f else 1f
    player.setMediaItem(MediaItem.fromUri(url))
    player.prepare()
    onDispose {
      player.removeListener(listener)
      player.release()
    }
  }
  SideEffect {
    player.volume = if (muted) 0f else 1f
    player.playWhenReady = playing
  }
  LaunchedEffect(player, playing) {
    while (playing) {
      if (player.duration > 0) progress.floatValue = (player.currentPosition.toFloat() / player.duration).coerceIn(0f, 1f)
      delay(200)
    }
  }
  AndroidView(
    modifier = Modifier.fillMaxSize(),
    factory = { ctx ->
      PlayerView(ctx).apply {
        useController = false
        resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
        layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
      }
    },
    update = { it.player = player },
    onRelease = { it.player = null },
  )
}

/** Only a selected item enters composition. Its playback lifetime is one replay or foreground session. */
@Composable
fun ActiveMedia(
  item: MediaItemDTO,
  description: String,
  modifier: Modifier = Modifier,
  story: Boolean = false,
  onAdvance: (() -> Unit)? = null,
  onRefresh: (() -> Unit)? = null,
  autoplay: Boolean = ValueAnimator.areAnimatorsEnabled(),
) {
  var replay by remember(item) { mutableIntStateOf(0) }
  var muted by remember { mutableStateOf(true) }
  val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
  val foreground = lifecycle == Lifecycle.State.RESUMED
  val video = item.type == "video"
  val timed = video || (story && item.type == "image")
  val currentAdvance by rememberUpdatedState(onAdvance)
  key(item, replay) {
    var ready by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<PlaybackFailure?>(null) }
    var playing by remember { mutableStateOf(autoplay || replay > 0) }
    var finished by remember { mutableStateOf(false) }
    val progress = remember { mutableFloatStateOf(0f) }
    fun finish() {
      if (autoplay && currentAdvance != null) currentAdvance?.invoke()
      else { playing = false; finished = true; progress.floatValue = 1f }
    }
    LaunchedEffect(foreground) {
      if (!foreground && ready) playing = false
    }
    LaunchedEffect(playing, foreground, ready) {
      if (!video && timed && ready && foreground && playing) {
        var previous = withFrameNanos { it }
        while (progress.floatValue < 1f) {
          val frame = withFrameNanos { it }
          progress.floatValue = (progress.floatValue + (frame - previous) / 5_000_000_000f).coerceAtMost(1f)
          previous = frame
        }
        finish()
      }
    }
    Box(modifier.background(Color.Black), contentAlignment = Alignment.Center) {
      if (failure == null && item.type != "missing") {
        if (video && foreground && validMediaUrl(item.url)) {
          VideoSurface(item.url, playing, muted, { ready = true }, { playing = false }, ::finish, { failure = it }, progress)
        } else if (!video) {
          MediaImage(item.url, description, Modifier.fillMaxSize(), ContentScale.Fit, maxPixels = 2_400_000,
            onLoad = { ready = true }, onFailure = { failure = it })
        }
      }
      if (failure != null || !item.playable) {
        Column(Modifier.background(Color.Black.copy(alpha = 0.82f)).verticalScroll(rememberScrollState()).padding(12.dp),
          horizontalAlignment = Alignment.CenterHorizontally) {
          Text(stringResource(when {
            failure == PlaybackFailure.DENIED -> R.string.media_denied
            failure == PlaybackFailure.DECODER -> R.string.media_decoder
            failure == PlaybackFailure.NETWORK -> R.string.media_network
            item.type == "poster" -> R.string.poster_only
            else -> R.string.media_missing
          }), color = Color.White)
          if (onRefresh != null && failure != PlaybackFailure.DENIED && failure != PlaybackFailure.DECODER) {
            Button(onClick = onRefresh) { Text(stringResource(R.string.refresh_media)) }
          }
        }
      } else {
        if (!ready) CircularProgressIndicator(color = Color.White)
        if (timed) {
          Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Color.Black.copy(alpha = .8f))) {
            LinearProgressIndicator(progress = { progress.floatValue }, modifier = Modifier.fillMaxWidth(),
              color = Color.White, trackColor = Color.DarkGray)
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
              TextButton(onClick = { if (finished) replay++ else playing = !playing }, modifier = Modifier.heightIn(min = 48.dp)) {
                Text(stringResource(when { finished -> R.string.replay; playing -> R.string.pause; else -> R.string.play }), color = Color.White)
              }
              if (video) IconButton(onClick = { muted = !muted }, modifier = Modifier.size(48.dp)) {
                Icon(painterResource(if (muted) R.drawable.ic_volume_off else R.drawable.ic_volume_on),
                  stringResource(if (muted) R.string.unmute else R.string.mute), tint = Color.White)
              }
            }
          }
        }
      }
    }
  }
}

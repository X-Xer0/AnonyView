package com.anonyview.app.ui.components

import android.view.ViewGroup
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView

/**
 * ExoPlayer-backed video surface. One player per surface; callers keep the
 * active count at 1 playing (neighbours show posters), per the low-RAM policy.
 */
@UnstableApi
@Composable
fun VideoSurface(
  url: String,
  modifier: Modifier = Modifier,
  playing: Boolean,
  muted: Boolean,
  loop: Boolean = true,
  fill: Boolean = true,
  onEnded: (() -> Unit)? = null,
  onDuration: ((Long) -> Unit)? = null,
  onErrorAutoMute: (() -> Unit)? = null,
) {
  val context = LocalContext.current
  val player =
    remember(url) {
      ExoPlayer.Builder(context).build().apply {
        setMediaItem(MediaItem.fromUri(url))
        repeatMode = if (loop) Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_OFF
        prepare()
      }
    }

  DisposableEffect(player, onEnded, onDuration, onErrorAutoMute) {
    val listener =
      object : Player.Listener {
        override fun onPlaybackStateChanged(playbackState: Int) {
          if (playbackState == Player.STATE_ENDED) onEnded?.invoke()
          if (playbackState == Player.STATE_READY && player.duration > 0) onDuration?.invoke(player.duration)
        }

        override fun onPlayerError(error: androidx.media3.common.PlaybackException) {
          if (!muted) onErrorAutoMute?.invoke()
        }
      }
    player.addListener(listener)
    onDispose {
      player.removeListener(listener)
      player.release()
    }
  }

  LaunchedEffect(player, playing, muted) {
    player.volume = if (muted) 0f else 1f
    player.playWhenReady = playing
  }

  AndroidView(
    modifier = modifier,
    factory = { ctx ->
      PlayerView(ctx).apply {
        this.player = player
        useController = false
        resizeMode =
          if (fill) AspectRatioFrameLayout.RESIZE_MODE_FILL else AspectRatioFrameLayout.RESIZE_MODE_FIT
        layoutParams =
          ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
      }
    },
    update = { view ->
      if (view.player !== player) view.player = player
    },
  )
}

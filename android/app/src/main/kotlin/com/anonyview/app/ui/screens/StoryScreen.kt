package com.anonyview.app.ui.screens

import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.media3.common.util.UnstableApi
import com.anonyview.app.data.AnonyRepository
import com.anonyview.app.domain.StoryItemDTO
import com.anonyview.app.domain.StoryResultDTO
import com.anonyview.app.ui.StoryTarget
import com.anonyview.app.ui.StoryViewModel
import com.anonyview.app.ui.components.MediaImage
import com.anonyview.app.ui.components.VideoSurface
import kotlinx.coroutines.delay

@OptIn(UnstableApi::class)
@Composable
fun StoryScreen(
  repo: AnonyRepository,
  target: StoryTarget,
  onClose: () -> Unit,
  modifier: Modifier = Modifier,
) {
  BackHandler { onClose() }
  val vm: StoryViewModel = viewModel(key = target.toString(), factory = StoryViewModel.factory(repo, target))
  val context = LocalContext.current
  val reducedMotion =
    remember {
      runCatching {
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
      }.getOrDefault(false)
    }

  Box(modifier.fillMaxSize().background(Color.Black)) {
    when {
      vm.loading -> {
        Column(
          Modifier.align(Alignment.Center),
          horizontalAlignment = Alignment.CenterHorizontally,
          verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
          CircularProgressIndicator(color = Color.White)
          Text("Loading…", color = Color.White)
        }
      }
      vm.result is StoryResultDTO.Unavailable -> {
        val reason = (vm.result as StoryResultDTO.Unavailable).reason
        Column(
          Modifier.align(Alignment.Center).padding(24.dp),
          horizontalAlignment = Alignment.CenterHorizontally,
          verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
          if (target.avatar.isNotEmpty()) {
            MediaImage(target.avatar, contentDescription = null, modifier = Modifier.size(64.dp).clip(CircleShape), targetWidthPx = 160)
          }
          Text(reason, color = Color.White, textAlign = TextAlign.Center)
          Button(onClick = onClose, modifier = Modifier.heightIn(min = 48.dp)) { Text("Back to profile") }
        }
      }
      vm.result is StoryResultDTO.Available -> {
        val items = (vm.result as StoryResultDTO.Available).items
        if (items.isEmpty()) {
          Column(
            Modifier.align(Alignment.Center).padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp),
          ) {
            Text("No story items were returned for this profile.", color = Color.White, textAlign = TextAlign.Center)
            Button(onClick = onClose, modifier = Modifier.heightIn(min = 48.dp)) { Text("Back to profile") }
          }
        } else {
          StoryPlayer(
            items = items,
            username = target.username,
            avatar = target.avatar,
            reducedMotion = reducedMotion,
          )
        }
      }
      else -> Unit
    }

    IconButton(
      onClick = onClose,
      modifier = Modifier.align(Alignment.TopEnd).padding(top = 8.dp, end = 8.dp).size(48.dp),
    ) {
      Icon(Icons.Filled.Close, contentDescription = "Close story", tint = Color.White)
    }
  }
}

@OptIn(UnstableApi::class)
@Composable
private fun StoryPlayer(
  items: List<StoryItemDTO>,
  username: String,
  avatar: String,
  reducedMotion: Boolean,
) {
  var index by remember(items) { mutableStateOf(0) }
  var nonce by remember(items) { mutableStateOf(0) }
  var mediaReady by remember { mutableStateOf(false) }
  var videoDurationMs by remember { mutableStateOf<Long?>(null) }
  var progress by remember { mutableFloatStateOf(0f) }
  val current = items.getOrNull(index) ?: return

  fun goTo(next: Int) {
    index = next.coerceIn(0, items.size - 1)
    nonce++
  }

  LaunchedEffect(index, nonce, current.url) {
    mediaReady = false
    videoDurationMs = null
    progress = 0f
  }

  // Image segments advance on the animation clock; videos advance on ended.
  LaunchedEffect(index, nonce, mediaReady, reducedMotion, current.url) {
    if (reducedMotion || !mediaReady || current.type != "image") return@LaunchedEffect
    val durationMs = 5000L
    val start = System.currentTimeMillis()
    while (true) {
      val elapsed = System.currentTimeMillis() - start
      progress = (elapsed.toFloat() / durationMs).coerceIn(0f, 1f)
      if (elapsed >= durationMs) break
      delay(16)
    }
    if (index < items.size - 1) goTo(index + 1)
  }

  Box(Modifier.fillMaxSize().background(Color.Black)) {
    if (current.type == "video") {
      VideoSurface(
        url = current.url,
        modifier = Modifier.fillMaxSize(),
        playing = !reducedMotion,
        muted = reducedMotion,
        loop = false,
        fill = true,
        onEnded = { if (!reducedMotion && index < items.size - 1) goTo(index + 1) },
        onDuration = { ms ->
          videoDurationMs = ms
          mediaReady = true
        },
      )
    } else {
      MediaImage(
        url = current.url,
        contentDescription = "Story by $username",
        modifier = Modifier.fillMaxSize(),
        targetWidthPx = 1080,
        onLoad = { mediaReady = true },
      )
    }

    // Tap zones (35% left / 65% right), above media, below chrome.
    Box(
      Modifier
        .align(Alignment.CenterStart)
        .fillMaxHeight()
        .fillMaxWidth(0.35f)
        .clickable { goTo(index - 1) }
        .semantics { contentDescription = "Previous story item" },
    )
    Box(
      Modifier
        .align(Alignment.CenterEnd)
        .fillMaxHeight()
        .fillMaxWidth(0.65f)
        .clickable { goTo(index + 1) }
        .semantics { contentDescription = "Next story item" },
    )

    // Segments
    Row(
      Modifier.align(Alignment.TopStart).fillMaxWidth().padding(horizontal = 12.dp, vertical = 12.dp),
      horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
      items.indices.forEach { i ->
        Box(
          Modifier
            .weight(1f)
            .height(4.dp)
            .clip(RoundedCornerShape(2.dp))
            .background(Color.White.copy(alpha = 0.35f)),
        ) {
          val fraction =
            when {
              i < index -> 1f
              i > index -> 0f
              reducedMotion -> 1f
              current.type == "video" -> {
                val dur = videoDurationMs
                if (dur != null && dur > 0) progress.coerceIn(0f, 1f) else 0f
              }
              else -> progress.coerceIn(0f, 1f)
            }
          if (fraction > 0f) {
            Box(Modifier.fillMaxHeight().fillMaxWidth(fraction).background(Color.White))
          }
        }
      }
    }

    // Video progress clock (segments only; advancement comes from onEnded).
    LaunchedEffect(index, nonce, mediaReady, reducedMotion, current.url, videoDurationMs) {
      if (reducedMotion || !mediaReady || current.type != "video") return@LaunchedEffect
      val durationMs = videoDurationMs ?: return@LaunchedEffect
      val start = System.currentTimeMillis()
      while (true) {
        val elapsed = System.currentTimeMillis() - start
        progress = (elapsed.toFloat() / durationMs).coerceIn(0f, 1f)
        if (elapsed >= durationMs) break
        delay(16)
      }
    }

    Row(
      Modifier.align(Alignment.TopStart).padding(start = 14.dp, top = 28.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      if (avatar.isNotEmpty()) {
        MediaImage(avatar, contentDescription = null, modifier = Modifier.size(34.dp).clip(CircleShape), targetWidthPx = 120)
        Spacer(Modifier.size(10.dp))
      }
      Text(username, color = Color.White, fontWeight = FontWeight.SemiBold)
    }

    if (reducedMotion) {
      Text(
        "Autoplay is off because reduced motion is on. Tap to navigate.",
        color = Color.White.copy(alpha = 0.8f),
        modifier = Modifier.align(Alignment.BottomCenter).padding(16.dp),
      )
    }
  }
}

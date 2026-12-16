package com.anonyview.app.ui.screens

import androidx.annotation.OptIn
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.pager.VerticalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.media3.common.util.UnstableApi
import com.anonyview.app.R
import com.anonyview.app.core.Format
import com.anonyview.app.data.AnonyRepository
import com.anonyview.app.domain.MediaDetailDTO
import com.anonyview.app.domain.MediaSummary
import com.anonyview.app.domain.ProfileDTO
import com.anonyview.app.ui.components.MediaImage
import com.anonyview.app.ui.components.VideoSurface
import kotlinx.coroutines.CancellationException

@OptIn(UnstableApi::class)
@Composable
fun ReelsScreen(
  repo: AnonyRepository,
  items: List<MediaSummary>,
  startCode: String,
  profile: ProfileDTO,
  onClose: () -> Unit,
  onNotify: (String) -> Unit,
  modifier: Modifier = Modifier,
) {
  var muted by remember { mutableStateOf(false) }
  val startIndex = remember(items, startCode) {
    val idx = items.indexOfFirst { it.code == startCode }
    if (idx >= 0) idx else 0
  }
  val pagerState = rememberPagerState(initialPage = startIndex, pageCount = { items.size })
  var activePage by remember { mutableStateOf(startIndex) }
  LaunchedEffect(pagerState) {
    snapshotFlow { pagerState.currentPage }.collect { activePage = it }
  }

  Box(modifier.fillMaxSize().background(Color.Black)) {
    if (items.isEmpty()) {
      Text("No reels to show.", color = Color.White, modifier = Modifier.align(Alignment.Center))
    } else {
      VerticalPager(state = pagerState, modifier = Modifier.fillMaxSize()) { page ->
        val item = items[page]
        ReelPage(
          repo = repo,
          item = item,
          active = page == activePage,
          username = profile.username,
          muted = muted,
          onToggleMute = { force ->
            muted = if (force != null) force else !muted
          },
          onNotify = onNotify,
        )
      }
    }
    IconButton(
      onClick = onClose,
      modifier = Modifier.align(Alignment.TopEnd).padding(top = 8.dp, end = 8.dp).size(48.dp),
    ) {
      Icon(Icons.Filled.Close, contentDescription = "Close reels", tint = Color.White)
    }
  }
}

@OptIn(UnstableApi::class)
@Composable
private fun ReelPage(
  repo: AnonyRepository,
  item: MediaSummary,
  active: Boolean,
  username: String,
  muted: Boolean,
  onToggleMute: (Boolean?) -> Unit,
  onNotify: (String) -> Unit,
) {
  var detail by remember(item.code) { mutableStateOf<MediaDetailDTO?>(null) }
  var failed by remember(item.code) { mutableStateOf(false) }
  var wasActive by remember(item.code) { mutableStateOf(false) }

  // Retry once when the reel becomes active again.
  LaunchedEffect(active) {
    if (active && !wasActive && failed) failed = false
    wasActive = active
  }

  LaunchedEffect(active, item.code, failed) {
    if (!active || detail != null || failed) return@LaunchedEffect
    try {
      detail = repo.postDetail(item.code)
    } catch (e: CancellationException) {
      throw e
    } catch (_: Exception) {
      failed = true
    }
  }

  val videoItem = detail?.items?.firstOrNull { it.type == "video" } ?: detail?.items?.firstOrNull()
  Box(
    Modifier
      .fillMaxSize()
      .background(Color.Black)
      .semantics { contentDescription = "Reel ${item.code} by $username" },
  ) {
    if (active && videoItem != null && videoItem.type == "video") {
      VideoSurface(
        url = videoItem.url,
        modifier = Modifier.fillMaxSize(),
        playing = true,
        muted = muted,
        loop = true,
        fill = true,
        onErrorAutoMute = { onToggleMute(true) },
      )
    } else {
      MediaImage(url = item.thumbnailUrl, contentDescription = null, modifier = Modifier.fillMaxSize(), targetWidthPx = 720)
    }

    if (failed) {
      Box(
        Modifier
          .align(Alignment.Center)
          .background(Color.Black.copy(alpha = 0.6f))
          .padding(horizontal = 14.dp, vertical = 8.dp),
      ) {
        Text("This reel needs login or is unavailable right now.", color = Color.White)
      }
    }

    // Right rail (96dp from bottom), 48dp touch targets.
    Column(
      Modifier.align(Alignment.BottomEnd).padding(end = 8.dp, bottom = 96.dp),
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
      RailButton(R.drawable.ic_heart_outline, "Like", Format.count(detail?.likeCount ?: item.likeCount)) { onNotify(LOGIN_DISABLED) }
      RailButton(R.drawable.ic_comment, "Comment", Format.count(detail?.commentCount ?: item.commentCount)) { onNotify(LOGIN_DISABLED) }
      RailButton(R.drawable.ic_share, "Share", null) { onNotify(LOGIN_DISABLED) }
      RailButton(
        if (muted) R.drawable.ic_volume_off else R.drawable.ic_volume_on,
        if (muted) "Unmute reel" else "Mute reel",
        if (muted) "Muted" else "Sound",
      ) {
        onToggleMute(null)
      }
    }

    Column(
      Modifier.align(Alignment.BottomStart).padding(start = 14.dp, end = 84.dp, bottom = 18.dp),
    ) {
      Text(username, color = Color.White, style = androidx.compose.material3.MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
      val caption = detail?.caption.orEmpty()
      if (caption.isNotEmpty()) {
        Spacer(Modifier.height(4.dp))
        Text(
          caption,
          color = Color.White,
          style = androidx.compose.ui.text.TextStyle(fontSize = 13.sp, lineHeight = 17.sp),
          maxLines = 4,
          overflow = TextOverflow.Ellipsis,
        )
      }
    }
  }
}

@Composable
private fun RailButton(iconRes: Int, label: String, countText: String?, onClick: () -> Unit) {
  Column(horizontalAlignment = Alignment.CenterHorizontally) {
    IconButton(onClick = onClick, modifier = Modifier.size(48.dp)) {
      Icon(
        painter = painterResource(iconRes),
        contentDescription = label,
        tint = Color.White,
        modifier = Modifier.size(30.dp),
      )
    }
    if (countText != null) {
      Text(countText, color = Color.White, style = androidx.compose.ui.text.TextStyle(fontSize = 12.sp, lineHeight = 16.sp), fontWeight = FontWeight.SemiBold)
    }
  }
}

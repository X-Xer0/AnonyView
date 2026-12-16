package com.anonyview.app.ui.screens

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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.media3.common.util.UnstableApi
import com.anonyview.app.R
import com.anonyview.app.core.Format
import com.anonyview.app.data.AnonyRepository
import com.anonyview.app.domain.MediaDetailDTO
import com.anonyview.app.ui.PostViewModel
import com.anonyview.app.ui.components.ErrorState
import com.anonyview.app.ui.components.MediaImage
import com.anonyview.app.ui.components.VideoSurface
import com.anonyview.app.ui.theme.AccentBlue
import com.anonyview.app.ui.theme.AccentTextDark
import kotlinx.coroutines.launch

@OptIn(UnstableApi::class)
@Composable
fun PostScreen(
  repo: AnonyRepository,
  code: String,
  username: String,
  avatar: String,
  kind: String,
  onClose: () -> Unit,
  onNotify: (String) -> Unit,
  modifier: Modifier = Modifier,
) {
  val vm: PostViewModel = viewModel(key = code, factory = PostViewModel.factory(repo, code))
  val state = vm.state
  val isDark = !MaterialTheme.colorScheme.background.luminanceIsLight()
  val accentText = if (isDark) AccentTextDark else AccentBlue

  Column(modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
    // Author bar (56dp)
    Row(
      Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 4.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      IconButton(onClick = onClose, modifier = Modifier.size(48.dp)) {
        Icon(Icons.Filled.Close, contentDescription = "Close post")
      }
      if (username.isNotEmpty()) {
        if (avatar.isNotEmpty()) {
          MediaImage(avatar, contentDescription = null, modifier = Modifier.size(34.dp).clip(CircleShape), targetWidthPx = 120)
          Spacer(Modifier.width(10.dp))
        }
        Text(username, style = MaterialTheme.typography.titleMedium, maxLines = 1)
        Text("  •  ", color = MaterialTheme.colorScheme.onSurfaceVariant)
        TextButton(onClick = { onNotify(LOGIN_DISABLED) }, modifier = Modifier.heightIn(min = 48.dp)) {
          Text("Follow", color = accentText)
        }
      }
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outline)

    when {
      state.loading -> {
        Box(Modifier.fillMaxWidth().fillMaxHeight(0.52f).background(Color.Black), contentAlignment = Alignment.Center) {
          CircularProgressIndicator(color = Color.White)
        }
      }
      state.error != null -> {
        Box(Modifier.fillMaxWidth().fillMaxHeight(0.52f), contentAlignment = Alignment.Center) {
          ErrorState(
            title = "Post unavailable",
            message = state.error,
            onRetry = { vm.retry() },
            icon = painterResource(R.drawable.ic_lock),
          )
        }
      }
      state.post == null -> Unit
      state.post.items.isEmpty() -> {
        Box(Modifier.fillMaxWidth().fillMaxHeight(0.52f), contentAlignment = Alignment.Center) {
          ErrorState(title = "No playable media", message = "This post contained no image or video that logged-out viewing can reach.")
        }
      }
      else -> {
        PostBody(
          post = state.post,
          username = username,
          accentText = accentText,
          onNotify = onNotify,
        )
      }
    }
  }
}

private fun androidx.compose.ui.graphics.Color.luminanceIsLight(): Boolean {
  // Background luminance heuristic: white/black theme backgrounds.
  return (red + green + blue) / 3f > 0.5f
}

@OptIn(UnstableApi::class)
@Composable
private fun PostBody(
  post: MediaDetailDTO,
  username: String,
  accentText: Color,
  onNotify: (String) -> Unit,
) {
  var muted by remember(post.code) { mutableStateOf(false) }
  val pagerState = rememberPagerState(initialPage = 0, pageCount = { post.items.size })
  val scope = androidx.compose.runtime.rememberCoroutineScope()

  Column(Modifier.fillMaxSize()) {
    Box(
      Modifier
        .fillMaxWidth()
        .fillMaxHeight(0.58f)
        .background(Color.Black)
        .semantics {
          contentDescription =
            if (post.items.size > 1) "Item ${pagerState.currentPage + 1} of ${post.items.size}" else "Post media"
        },
    ) {
      HorizontalPager(state = pagerState, modifier = Modifier.fillMaxSize()) { page ->
        val item = post.items[page]
        if (item.type == "video") {
          VideoSurface(
            url = item.url,
            modifier = Modifier.fillMaxSize(),
            playing = pagerState.currentPage == page,
            muted = muted,
            loop = true,
            fill = false,
            onErrorAutoMute = { muted = true },
          )
        } else {
          MediaImage(
            url = item.url,
            contentDescription = if (username.isNotEmpty()) "Post by $username" else "Post",
            modifier = Modifier.fillMaxSize(),
            contentScale = androidx.compose.ui.layout.ContentScale.Fit,
            targetWidthPx = 1080,
          )
        }
      }
      if (post.items.size > 1) {
        if (pagerState.currentPage > 0) {
          PagerArrow(
            directionLeft = true,
            modifier = Modifier.align(Alignment.CenterStart).padding(start = 8.dp),
          ) {
            scope.launch { pagerState.animateScrollToPage(pagerState.currentPage - 1) }
          }
        }
        if (pagerState.currentPage < post.items.size - 1) {
          PagerArrow(
            directionLeft = false,
            modifier = Modifier.align(Alignment.CenterEnd).padding(end = 8.dp),
          ) {
            scope.launch { pagerState.animateScrollToPage(pagerState.currentPage + 1) }
          }
        }
        Row(
          Modifier.align(Alignment.BottomCenter).padding(bottom = 12.dp),
          horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
          post.items.indices.forEach { i ->
            Box(
              Modifier
                .size(7.dp)
                .clip(CircleShape)
                .background(if (i == pagerState.currentPage) Color.White else Color.White.copy(alpha = 0.45f)),
            )
          }
        }
      }
    }

    Column(
      Modifier
        .fillMaxSize()
        .verticalScroll(rememberScrollState())
        .padding(horizontal = 16.dp),
    ) {
      Spacer(Modifier.height(12.dp))
      SelectionContainer {
        if (post.caption.isNotEmpty()) {
          val annotated =
            buildAnnotatedString {
              if (username.isNotEmpty()) {
                withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(username) }
                append(" ")
              }
              append(post.caption)
            }
          Text(annotated, style = MaterialTheme.typography.bodyMedium)
        } else {
          Text("No caption.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
      }
      Spacer(Modifier.height(8.dp))
      Text(
        "Comments need login in the anonymous viewer.",
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
      )

      Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        ActionIcon(R.drawable.ic_heart_outline, "Like") { onNotify(LOGIN_DISABLED) }
        ActionIcon(R.drawable.ic_comment, "Comment") { onNotify(LOGIN_DISABLED) }
        ActionIcon(R.drawable.ic_share, "Share") { onNotify(LOGIN_DISABLED) }
        Spacer(Modifier.weight(1f))
        ActionIcon(R.drawable.ic_bookmark, "Save") { onNotify(LOGIN_DISABLED) }
      }

      if (post.likeCount != null) {
        Text("${Format.count(post.likeCount)} likes", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 4.dp))
      }
      val dateLabel = Format.date(post.takenAt)
      if (dateLabel.isNotEmpty()) {
        Text(
          dateLabel.uppercase(),
          style = MaterialTheme.typography.labelSmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
          modifier = Modifier.padding(top = 4.dp, bottom = 16.dp),
        )
      } else {
        Spacer(Modifier.height(16.dp))
      }
    }
  }
}

@Composable
private fun PagerArrow(directionLeft: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
  Box(
    modifier
      .size(48.dp)
      .clip(CircleShape)
      .background(Color.White.copy(alpha = 0.92f))
      .clickable(onClick = onClick)
      .semantics { contentDescription = if (directionLeft) "Previous item" else "Next item" },
    contentAlignment = Alignment.Center,
  ) {
    Icon(
      painter = painterResource(if (directionLeft) R.drawable.ic_chevron_left else R.drawable.ic_chevron_right),
      contentDescription = null,
      tint = Color(0xFF171717),
      modifier = Modifier.size(22.dp),
    )
  }
}


@Composable
private fun ActionIcon(iconRes: Int, label: String, onClick: () -> Unit) {
  IconButton(onClick = onClick, modifier = Modifier.size(48.dp)) {
    Icon(
      painter = painterResource(iconRes),
      contentDescription = label,
      tint = MaterialTheme.colorScheme.onSurface,
      modifier = Modifier.size(26.dp),
    )
  }
}

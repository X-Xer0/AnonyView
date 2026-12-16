package com.anonyview.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.lifecycle.viewmodel.compose.viewModel
import com.anonyview.app.R
import com.anonyview.app.core.Format
import com.anonyview.app.data.AnonyRepository
import com.anonyview.app.domain.MediaKind
import com.anonyview.app.domain.MediaSummary
import com.anonyview.app.domain.ProfileDTO
import com.anonyview.app.domain.TabName
import com.anonyview.app.ui.ProfileViewModel
import com.anonyview.app.ui.StoryTarget
import com.anonyview.app.ui.components.EmptyState
import com.anonyview.app.ui.components.ErrorState
import com.anonyview.app.ui.components.MediaImage
import com.anonyview.app.ui.components.SkeletonAvatar
import com.anonyview.app.ui.components.SkeletonGrid
import com.anonyview.app.ui.components.StoryAvatar
import com.anonyview.app.ui.components.VerifiedBadge

@Composable
fun ProfileScreen(
  repo: AnonyRepository,
  username: String,
  initialTab: TabName,
  onOpenPost: (code: String, isReel: Boolean, avatar: String) -> Unit,
  onOpenReels: (items: List<MediaSummary>, profile: ProfileDTO, startCode: String) -> Unit,
  onStory: (StoryTarget) -> Unit,
  onNotify: (String) -> Unit,
  modifier: Modifier = Modifier,
) {
  val vm: ProfileViewModel = viewModel(key = username, factory = ProfileViewModel.factory(repo, username))
  val state = vm.state
  var showPic by remember(username) { mutableStateOf(false) }

  if (state.loadingInitial && state.profile == null) {
    Column(
      modifier
        .fillMaxSize()
        .padding(16.dp),
      verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        SkeletonAvatar(88.dp)
        Spacer(Modifier.width(24.dp))
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
          Box(Modifier.size(width = 160.dp, height = 20.dp).background(MaterialTheme.colorScheme.surfaceVariant))
          Box(Modifier.size(width = 220.dp, height = 16.dp).background(MaterialTheme.colorScheme.surfaceVariant))
        }
      }
      SkeletonGrid(Modifier.fillMaxWidth())
    }
    return
  }

  val profile = state.profile
  if (profile == null) {
    ErrorState(
      title = "Profile unavailable",
      message = state.error ?: "This profile could not be loaded.",
      onRetry = { vm.retry() },
      modifier = modifier.fillMaxSize(),
      icon = painterResource(R.drawable.ic_lock),
    )
    return
  }

  val hasStoryAccess = profile.hasStory && !profile.isPrivate
  val gridState = rememberLazyGridState()

  // Infinite scroll: prefetch when within ~2 rows of the end.
  LaunchedEffect(gridState, state.hasNext, state.items.size, state.loadingTab) {
    snapshotFlow {
      val info = gridState.layoutInfo
      val lastVisible = info.visibleItemsInfo.lastOrNull()?.index ?: 0
      lastVisible >= info.totalItemsCount - 7 && info.totalItemsCount > 0
    }.collect { nearEnd ->
      if (nearEnd && state.hasNext && !state.loadingMore) vm.loadMore()
    }
  }
  LaunchedEffect(initialTab) {
    if (initialTab != state.tab) vm.selectTab(initialTab)
  }

  LazyVerticalGrid(
    columns = GridCells.Fixed(3),
    state = gridState,
    horizontalArrangement = Arrangement.spacedBy(4.dp),
    verticalArrangement = Arrangement.spacedBy(4.dp),
    modifier = modifier.fillMaxSize(),
  ) {
    // ---- header (full span) ----
    item(span = { GridItemSpan(3) }) {
      Column(Modifier.padding(horizontal = 16.dp)) {
        Spacer(Modifier.height(16.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
          StoryAvatar(
            url = profile.profilePicUrl.ifEmpty { null },
            username = profile.username,
            hasStory = hasStoryAccess,
            size = 88.dp,
            onClick = {
              if (hasStoryAccess) onStory(StoryTarget.UserStory(profile.username, profile.profilePicUrl))
              else showPic = true
            },
            onExpandClick = { showPic = true },
          )
          Spacer(Modifier.width(24.dp))
          Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
              Text(
                profile.username,
                style = MaterialTheme.typography.headlineSmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false),
              )
              if (profile.isVerified) {
                Spacer(Modifier.width(4.dp))
                VerifiedBadge()
              }
            }
            Spacer(Modifier.height(12.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
              Button(
                onClick = { onNotify(LOGIN_DISABLED) },
                modifier = Modifier.heightIn(min = 40.dp).weight(1f),
                shape = RoundedCornerShape(8.dp),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 12.dp),
              ) {
                Text("Follow", maxLines = 1, softWrap = false)
              }
              OutlinedButton(
                onClick = { onNotify(LOGIN_DISABLED) },
                modifier = Modifier.heightIn(min = 40.dp).weight(1f),
                shape = RoundedCornerShape(8.dp),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 12.dp),
              ) {
                Text("Message", maxLines = 1, softWrap = false)
              }
            }
          }
        }

        // Counts: full-width row (mobile spec deviation from the web squeezed column).
        Spacer(Modifier.height(20.dp))
        Row(Modifier.fillMaxWidth()) {
          CountCell(Format.count(profile.mediaCount), "posts", Modifier.weight(1f))
          CountCell(Format.count(profile.followers), "followers", Modifier.weight(1f))
          CountCell(Format.count(profile.following), "following", Modifier.weight(1f))
        }
        Spacer(Modifier.height(16.dp))
        if (profile.fullName.isNotEmpty()) {
          Text(profile.fullName, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
          Spacer(Modifier.height(2.dp))
        }
        if (profile.biography.isNotEmpty()) {
          Text(profile.biography, style = MaterialTheme.typography.bodyMedium)
        }
      }
    }

    if (profile.isPrivate) {
      item(span = { GridItemSpan(3) }) {
        Row(
          Modifier
            .padding(horizontal = 16.dp)
            .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(12.dp))
            .padding(20.dp),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          Icon(
            painter = painterResource(R.drawable.ic_lock),
            contentDescription = null,
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.size(32.dp),
          )
          Spacer(Modifier.width(16.dp))
          Column {
            Text("This profile is private", style = MaterialTheme.typography.titleMedium)
            Text(
              "Only approved followers can see these posts. The anonymous viewer cannot open private content.",
              style = MaterialTheme.typography.bodyMedium,
              color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
          }
        }
      }
    } else {
      if (profile.highlights.isNotEmpty()) {
        item(span = { GridItemSpan(3) }) {
          LazyRow(
            horizontalArrangement = Arrangement.spacedBy(24.dp),
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 16.dp),
          ) {
            items(profile.highlights, key = { it.id }) { h ->
              Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                modifier =
                  Modifier.clickable(role = Role.Button) {
                    onStory(StoryTarget.Highlight(h.id, h.title, h.coverUrl, profile.username, profile.profilePicUrl))
                  },
              ) {
                Box(
                  Modifier
                    .size(72.dp)
                    .clip(CircleShape)
                    .border(1.dp, MaterialTheme.colorScheme.outline, CircleShape)
                    .padding(3.dp),
                ) {
                  MediaImage(h.coverUrl, contentDescription = h.title, modifier = Modifier.fillMaxSize().clip(CircleShape), targetWidthPx = 200)
                }
                Spacer(Modifier.height(8.dp))
                Text(h.title, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.width(80.dp), textAlign = TextAlign.Center)
              }
            }
          }
        }
      }

      // ---- tabs ----
      item(span = { GridItemSpan(3) }) {
        Column {
          HorizontalDivider(color = MaterialTheme.colorScheme.outline)
          Row(Modifier.fillMaxWidth()) {
            TabButton("Posts", R.drawable.ic_grid, state.tab == TabName.POSTS, Modifier.weight(1f)) { vm.selectTab(TabName.POSTS) }
            TabButton("Reels", R.drawable.ic_reels, state.tab == TabName.REELS, Modifier.weight(1f)) { vm.selectTab(TabName.REELS) }
            TabButton("Tagged", R.drawable.ic_tag, state.tab == TabName.TAGGED, Modifier.weight(1f)) { vm.selectTab(TabName.TAGGED) }
          }
        }
      }

      // ---- body ----
      when {
        state.loadingTab -> item(span = { GridItemSpan(3) }) {
          SkeletonGrid(Modifier.padding(top = 4.dp).fillMaxWidth())
        }
        state.error != null -> item(span = { GridItemSpan(3) }) {
          ErrorState(title = "Could not load ${state.tab.name.lowercase()}", message = state.error, onRetry = { vm.retry() })
        }
        state.items.isEmpty() -> item(span = { GridItemSpan(3) }) {
          EmptyState(
            title = "No ${state.tab.name.lowercase()} to show",
            message =
              when {
                state.tab == TabName.TAGGED -> "Tagged posts need login in the anonymous viewer."
                state.partial -> "Instagram did not return this tab for logged-out viewing right now."
                else -> "This profile has no media in this tab yet."
              },
          )
        }
        else -> {
          itemsIndexed(state.items, key = { _, item -> item.code }) { _, item ->
            MediaTile(
              item = item,
              onClick = {
                if (item.kind == MediaKind.REEL) {
                  val source = if (state.tab == TabName.REELS) state.items else state.items.filter { it.kind == MediaKind.REEL || it.kind == MediaKind.VIDEO }
                  onOpenReels(source, profile, item.code)
                } else {
                  onOpenPost(item.code, false, profile.profilePicUrl)
                }
              },
            )
          }
        }
      }

      // ---- footer / pagination ----
      item(span = { GridItemSpan(3) }) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
          if (state.loadingMore) {
            Text("Loading more…", style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(16.dp))
          }
          if (state.loadMoreFailed && !state.loadingMore) {
            Row(verticalAlignment = Alignment.CenterVertically) {
              Text("Could not load more right now.", style = MaterialTheme.typography.bodySmall)
              TextButton(onClick = { vm.loadMore() }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Try again") }
            }
          }
          if (state.hasNext && !state.loadingMore && !state.loadMoreFailed) {
            OutlinedButton(onClick = { vm.loadMore() }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
              Text("Load more ${state.tab.name.lowercase()}")
            }
          }
          if (state.partial && !state.loadingMore && !state.loadMoreFailed && state.items.isNotEmpty()) {
            Text(
              "More ${state.tab.name.lowercase()} are unavailable for logged-out viewing right now. Showing what Instagram returned.",
              style = MaterialTheme.typography.bodySmall,
              color = MaterialTheme.colorScheme.onSurfaceVariant,
              textAlign = TextAlign.Center,
              modifier = Modifier.padding(vertical = 12.dp),
            )
          }
        }
      }
    }

    item(span = { GridItemSpan(3) }) {
      Text(
        when {
          state.sourceIsCache && state.stale -> "Served from local cache (stale)"
          state.sourceIsCache -> "Served from local cache"
          else -> "Fetched logged-out just now"
        },
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
      )
    }
  }

  if (showPic) {
    Dialog(onDismissRequest = { showPic = false }) {
      Column(horizontalAlignment = Alignment.CenterHorizontally) {
        MediaImage(
          url = profile.profilePicUrl.ifEmpty { null },
          contentDescription = "${profile.username} profile picture enlarged",
          modifier = Modifier.size(280.dp).clip(CircleShape),
          targetWidthPx = 800,
        )
        Spacer(Modifier.height(16.dp))
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
          Text("@${profile.username}", color = Color.White, style = MaterialTheme.typography.titleMedium)
          if (hasStoryAccess) {
            Button(
              onClick = {
                showPic = false
                onStory(StoryTarget.UserStory(profile.username, profile.profilePicUrl))
              },
              modifier = Modifier.heightIn(min = 48.dp),
            ) {
              Text("View story")
            }
          }
        }
      }
    }
  }
}

@Composable
private fun CountCell(value: String, label: String, modifier: Modifier = Modifier) {
  Column(
    modifier.semantics {
      contentDescription = "$value $label"
    },
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    Text(value, style = MaterialTheme.typography.titleMedium)
    Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
  }
}

@Composable
private fun TabButton(label: String, iconRes: Int, active: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
  Column(
    modifier
      .clickable(role = Role.Tab, onClick = onClick)
      .heightIn(min = 52.dp)
      .semantics { contentDescription = label },
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    Box(
      Modifier
        .fillMaxWidth()
        .height(2.dp)
        .background(if (active) MaterialTheme.colorScheme.onSurface else Color.Transparent),
    )
    Spacer(Modifier.height(8.dp))
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
      Icon(
        painter = painterResource(iconRes),
        contentDescription = null,
        tint = if (active) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.size(14.dp),
      )
      Text(
        label.uppercase(),
        style = MaterialTheme.typography.labelMedium,
        color = if (active) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
        fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
      )
    }
    Spacer(Modifier.height(8.dp))
  }
}

@Composable
private fun MediaTile(item: MediaSummary, onClick: () -> Unit) {
  Box(
    Modifier
      .aspectRatio(4f / 5f)
      .background(MaterialTheme.colorScheme.surfaceVariant)
      .clickable(role = Role.Button, onClick = onClick)
      .semantics { contentDescription = "Open ${item.kind.name.lowercase()} ${item.code}" },
  ) {
    MediaImage(url = item.thumbnailUrl, contentDescription = null, modifier = Modifier.fillMaxSize(), targetWidthPx = 400)
    if (item.kind == MediaKind.CAROUSEL || item.kind == MediaKind.REEL || item.kind == MediaKind.VIDEO) {
      Icon(
        painter = painterResource(if (item.kind == MediaKind.CAROUSEL) R.drawable.ic_carousel else R.drawable.ic_reels),
        contentDescription = null,
        tint = Color.White,
        modifier = Modifier.align(Alignment.TopEnd).padding(8.dp).size(20.dp),
      )
    }
    // Always-on stats (mobile deviation from web hover): gradient at bottom.
    Box(
      Modifier
        .align(Alignment.BottomCenter)
        .fillMaxWidth()
        .background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.55f))))
        .padding(horizontal = 8.dp, vertical = 6.dp),
    ) {
      Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        TileStat(R.drawable.ic_heart_outline, Format.count(item.likeCount))
        TileStat(R.drawable.ic_comment, Format.count(item.commentCount))
      }
    }
  }
}

@Composable
private fun TileStat(iconRes: Int, value: String) {
  Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
    Icon(painter = painterResource(iconRes), contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp))
    Text(value, style = MaterialTheme.typography.labelMedium, color = Color.White, fontWeight = FontWeight.SemiBold)
  }
}

const val LOGIN_DISABLED = "Anonymous viewer — login actions are disabled."

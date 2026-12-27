package com.anonyview.app.ui.screens

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.*
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.*
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import com.anonyview.app.R
import com.anonyview.app.core.Format
import com.anonyview.app.domain.*
import com.anonyview.app.ui.*
import com.anonyview.app.ui.components.*

@Composable
fun ProfileScreen(
  vm: ProfileViewModel,
  grid: LazyGridState,
  onHome: () -> Unit,
  onTab: (TabName) -> Unit,
  onOpen: (MediaSummary) -> Unit,
  onStory: (String?) -> Unit,
) {
  val state = vm.state
  val profile = state.profile
  var showPic by remember { mutableStateOf(false) }
  LaunchedEffect(grid, state.phase, state.cursor) {
    if (state.phase == FeedPhase.READY) {
      snapshotFlow {
        val layout = grid.layoutInfo
        val last = layout.visibleItemsInfo.lastOrNull()?.index ?: -1
        // Wait for the grid to include the newly committed batch before checking its tail.
        val measured = layout.totalItemsCount == state.items.size + 3
        if (measured && last >= layout.totalItemsCount - 4) grid.firstVisibleItemIndex else null
      }.collect { first -> if (first != null) vm.loadMore(firstVisible = first) }
    }
  }
  Column(Modifier.fillMaxSize().safeDrawingPadding()) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
      IconButton(onClick = onHome, modifier = Modifier.size(48.dp)) {
        Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.back_search))
      }
      Text("\u2066@${vm.username}\u2069", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium,
        maxLines = 2, overflow = TextOverflow.Ellipsis)
      if (profile != null) IconButton(onClick = vm::refresh, modifier = Modifier.size(48.dp)) {
        Icon(Icons.Default.Refresh, stringResource(R.string.refresh_profile))
      }
    }
    if (profile == null) {
      Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)) {
        if (state.failure != null) {
          ErrorState(stringResource(R.string.profile_unavailable), failureText(state.failure),
            if (state.phase == FeedPhase.RETRYABLE) vm::retry else null)
        } else {
          SkeletonAvatar()
          Box(Modifier.fillMaxWidth(.75f).height(20.dp).background(MaterialTheme.colorScheme.surfaceVariant))
          SkeletonGrid()
        }
      }
      return@Column
    }
    LazyVerticalGrid(columns = GridCells.Fixed(3), state = grid,
      horizontalArrangement = Arrangement.spacedBy(3.dp), verticalArrangement = Arrangement.spacedBy(3.dp),
      modifier = Modifier.fillMaxSize().testTag("profile-grid")) {
      item(span = { GridItemSpan(maxLineSpan) }) {
        ProfileHeader(profile, { showPic = true }, onStory)
      }
      if (profile.visibility == Visibility.PUBLIC) {
        item(span = { GridItemSpan(maxLineSpan) }) {
          Column {
            Row(Modifier.fillMaxWidth().selectableGroup()) {
              listOf(TabName.POSTS, TabName.REELS).forEach { tab ->
                val selected = state.tab == tab
                val label = stringResource(if (tab == TabName.POSTS) R.string.posts else R.string.reels)
                Column(Modifier.weight(1f).selectable(selected, role = Role.Tab, onClick = { onTab(tab) }),
                  horizontalAlignment = Alignment.CenterHorizontally) {
                  Box(Modifier.heightIn(min = 48.dp), contentAlignment = Alignment.Center) {
                    Text(label, style = MaterialTheme.typography.titleMedium)
                  }
                  HorizontalDivider(thickness = 2.dp, color = if (selected) MaterialTheme.colorScheme.primary else Color.Transparent)
                }
              }
            }
            val status = state.sources.firstOrNull { it.stale } ?: state.sources.firstOrNull { it.source == Source.PREVIEW }
              ?: state.sources.firstOrNull { it.source == Source.CACHE } ?: state.sources.firstOrNull()
            if (status != null) Text(provenanceText(status), style = MaterialTheme.typography.bodySmall,
              modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp).semantics { liveRegion = LiveRegionMode.Polite })
          }
        }
        itemsIndexed(state.items, key = { _, post -> post.code }) { index, item ->
          MediaTile(item, index + 1, onClick = { onOpen(item) })
        }
        item(span = { GridItemSpan(maxLineSpan) }) {
          Column(Modifier.fillMaxWidth().padding(16.dp).semantics { liveRegion = LiveRegionMode.Polite },
            horizontalAlignment = Alignment.CenterHorizontally) {
            if (state.incomplete) Text(stringResource(R.string.partial))
            state.failure?.let { Text(failureText(it)) }
            when (state.phase) {
              FeedPhase.INITIAL, FeedPhase.APPENDING -> CircularProgressIndicator()
              FeedPhase.RETRYABLE -> Button(onClick = vm::retry) { Text(stringResource(R.string.retry)) }
              FeedPhase.READY, FeedPhase.PAUSED -> OutlinedButton(onClick = { vm.loadMore(true) }) {
                Text(stringResource(R.string.load_more))
              }
              FeedPhase.EXHAUSTED -> if (state.items.isEmpty() && !state.incomplete) Text(stringResource(R.string.no_posts))
              else -> Unit
            }
          }
        }
      } else item(span = { GridItemSpan(maxLineSpan) }) {
        Text(stringResource(if (profile.isPrivate) R.string.private_profile else R.string.visibility_unknown), Modifier.padding(16.dp))
      }
    }
  }
  if (showPic && profile != null) Dialog(onDismissRequest = { showPic = false }) {
    Surface(shape = MaterialTheme.shapes.medium) {
      Column(Modifier.verticalScroll(rememberScrollState()), horizontalAlignment = Alignment.CenterHorizontally) {
        MediaImage(profile.profilePicUrl, stringResource(R.string.profile_image), Modifier.size(280.dp),
          ContentScale.Fit, maxPixels = 1_000_000)
        TextButton(onClick = { showPic = false }) { Text(stringResource(R.string.close)) }
      }
    }
  }
}

@Composable
private fun ProfileHeader(profile: ProfileDTO, expand: () -> Unit, onStory: (String?) -> Unit) {
  val public = profile.visibility == Visibility.PUBLIC
  Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
      StoryAvatar(profile.profilePicUrl, profile.username, profile.hasStory, 80.dp,
        { if (profile.hasStory) onStory(null) else expand() })
      Column(Modifier.weight(1f)) {
        if (profile.fullName.isNotEmpty()) Text(profile.fullName, style = MaterialTheme.typography.titleMedium)
        if (profile.isVerified) VerifiedBadge()
        if (profile.hasStory) TextButton(onClick = expand) { Text(stringResource(R.string.profile_image)) }
        else if (public) TextButton(onClick = { onStory(null) }) { Text(stringResource(R.string.check_story)) }
      }
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      CountCell(profile.mediaCount, R.plurals.post_count, Modifier.weight(1f))
      CountCell(profile.followers, R.plurals.followers, Modifier.weight(1f))
      CountCell(profile.following, R.plurals.following, Modifier.weight(1f))
    }
    if (profile.biography.isNotBlank()) Text(profile.biography, style = MaterialTheme.typography.bodyMedium)
    if (public && profile.highlights.isNotEmpty()) {
      LazyRow(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
        itemsIndexed(profile.highlights, key = { _, h -> h.id }) { index, highlight ->
          val label = stringResource(R.string.highlight_label, highlight.title, index + 1)
          Column(Modifier.width(80.dp).clickable(role = Role.Button) { onStory(highlight.id) },
            horizontalAlignment = Alignment.CenterHorizontally) {
            MediaImage(highlight.coverUrl, null, Modifier.size(72.dp).clip(CircleShape), maxPixels = 100_000)
            Text(highlight.title, style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis,
              modifier = Modifier.clearAndSetSemantics { contentDescription = label })
          }
        }
      }
    }
    if (public && profile.highlightsPartial) Text(stringResource(R.string.highlights_partial), style = MaterialTheme.typography.bodySmall)
    if (public) Text(stringResource(R.string.tagged_unavailable), style = MaterialTheme.typography.bodySmall,
      color = MaterialTheme.colorScheme.onSurfaceVariant)
  }
}

@Composable
private fun CountCell(value: Long?, label: Int, modifier: Modifier) {
  Text(pluralStringResource(label, if (value == 1L) 1 else 2, Format.count(value)), modifier,
    textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyMedium)
}

@Composable
private fun MediaTile(item: MediaSummary, position: Int, onClick: () -> Unit) {
  val description = stringResource(R.string.tile_label, item.kind.name.lowercase(), position, Format.date(item.takenAt))
  Box(Modifier.aspectRatio(4f / 5f).background(MaterialTheme.colorScheme.surfaceVariant)
    .clickable(role = Role.Button, onClick = onClick).semantics { contentDescription = description }) {
    MediaImage(item.thumbnailUrl, null, Modifier.fillMaxSize())
    if (item.kind != MediaKind.IMAGE) {
      Icon(painterResource(if (item.kind == MediaKind.CAROUSEL) R.drawable.ic_carousel else R.drawable.ic_reels),
        null, tint = Color.White, modifier = Modifier.align(Alignment.TopEnd).padding(6.dp)
          .background(Color.Black.copy(alpha = .8f), CircleShape).padding(5.dp).size(18.dp))
    }
  }
}

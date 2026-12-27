package com.anonyview.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.res.pluralStringResource
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import com.anonyview.app.R
import com.anonyview.app.data.*
import com.anonyview.app.domain.*
import com.anonyview.app.ui.components.*
import com.anonyview.app.ui.screens.*

private enum class Viewer { POST, REEL, STORY }

@Composable
fun AppRoot(repo: AnonyRepository, modifier: Modifier = Modifier, fixture: MediaLoaders? = null) {
  val context = LocalContext.current
  val loaders = remember { fixture ?: MediaLoaders(context, mediaClient()) }
  DisposableEffect(loaders) { onDispose { loaders.images.shutdown() } }
  CompositionLocalProvider(LocalMedia provides loaders) {
    Box(modifier.fillMaxSize()) { Destinations(repo) }
  }
}

/** Only compact route fields and a grid anchor survive activity or process recreation. */
@Composable
private fun Destinations(repo: AnonyRepository) {
  var username by rememberSaveable { mutableStateOf<String?>(null) }
  var tab by rememberSaveable { mutableStateOf(TabName.POSTS) }
  var viewer by rememberSaveable { mutableStateOf<Viewer?>(null) }
  var target by rememberSaveable { mutableStateOf("") }
  var ownerId by rememberSaveable { mutableStateOf<String?>(null) }
  var lastProfile by rememberSaveable { mutableStateOf<String?>(null) }

  fun openProfile(name: String, initial: TabName) {
    username = name
    tab = initial
  }
  fun openMedia(kind: Viewer, code: String, owner: Owner?) {
    viewer = kind
    target = code
    ownerId = owner?.userId
  }
  fun closeMedia() {
    viewer = null
    target = ""
    ownerId = null
  }
  fun home() { closeMedia(); username = null }

  BackHandler(enabled = viewer != null || username != null) {
    if (viewer != null) closeMedia() else home()
  }
  val name = username
  if (name == null) {
    when (viewer) {
      Viewer.POST -> PostScreen(repo, target, null, ::closeMedia)
      Viewer.REEL -> ReelsScreen(repo, listOf(target), target, null, {}, ::closeMedia)
      else -> SearchScreen(repo, lastProfile, ::openProfile, { code, reel ->
        openMedia(if (reel) Viewer.REEL else Viewer.POST, code, null)
      }, onCleared = { lastProfile = null })
    }
    return
  }

  key(name) {
    val owner = remember { object : ViewModelStoreOwner { override val viewModelStore = ViewModelStore() } }
    DisposableEffect(owner) { onDispose { owner.viewModelStore.clear() } }
    val vm = viewModel<ProfileViewModel>(viewModelStoreOwner = owner) { ProfileViewModel(repo, name, tab) }
    val state = vm.state
    val profile = state.profile
    val grid = key(state.tab) { rememberLazyGridState() }
    // Preserve the desired position while an empty grid is being revalidated after process death.
    var anchor by rememberSaveable(name, state.tab) { mutableIntStateOf(grid.firstVisibleItemIndex) }
    var offset by rememberSaveable(name, state.tab) { mutableIntStateOf(grid.firstVisibleItemScrollOffset) }
    var restored by remember(name, state.tab) { mutableStateOf(anchor == 0) }
    LaunchedEffect(state.phase, state.cursor, anchor, restored) {
      if (!restored && state.phase !in listOf(FeedPhase.INITIAL, FeedPhase.APPENDING)) {
        if (state.items.size <= anchor && state.phase == FeedPhase.READY) vm.loadMore()
        else {
          grid.scrollToItem(anchor.coerceAtMost(state.items.size + 2), offset)
          restored = true
        }
      }
    }
    LaunchedEffect(grid, restored, viewer) {
      if (restored && viewer == null) snapshotFlow { grid.firstVisibleItemIndex to grid.firstVisibleItemScrollOffset }
        .collect { (i, px) -> anchor = i; offset = px }
    }
    LaunchedEffect(viewer) {
      if (viewer == null && vm.revalidateIfExpired()) restored = anchor == 0
    }
    LaunchedEffect(profile, viewer) {
      if (viewer == null && profile?.visibility == Visibility.PUBLIC) {
        lastProfile = name
        vm.visible()
      }
    }
    val validOwner = profile?.visibility == Visibility.PUBLIC && profile.userId == ownerId
    val selected = viewer
    if (selected != null && state.phase == FeedPhase.INITIAL) {
      CircularProgressIndicator()
    } else if (selected != null && validOwner) {
      when (selected) {
        Viewer.POST -> PostScreen(repo, target, profile.owner, ::closeMedia)
        Viewer.REEL -> {
          val reels = state.items.filter { state.tab == TabName.REELS || it.kind in setOf(MediaKind.REEL, MediaKind.VIDEO) }
            .map { it.code }
          ReelsScreen(repo, if (target in reels) reels else listOf(target), target, profile.owner,
            { target = it }, ::closeMedia)
        }
        Viewer.STORY -> StoryScreen(repo, profile.owner, target.ifBlank { null }, ::closeMedia)
      }
    } else {
      if (selected != null) LaunchedEffect(selected) { closeMedia() }
      ProfileScreen(vm, grid, ::home, { selectedTab -> tab = selectedTab; vm.selectTab(selectedTab) },
        { item ->
          val reel = state.tab == TabName.REELS || item.kind == MediaKind.REEL
          openMedia(if (reel) Viewer.REEL else Viewer.POST, item.code, profile?.owner)
        }, { highlight -> openMedia(Viewer.STORY, highlight.orEmpty(), profile?.owner) })
    }
  }
}

@Composable
fun failureText(error: UpstreamException): String {
  val code = when (error.code) {
    UpstreamErrorCode.NETWORK -> R.string.network_error
    UpstreamErrorCode.TIMEOUT -> R.string.timed_out
    UpstreamErrorCode.NOT_FOUND -> R.string.removed
    UpstreamErrorCode.LOGIN_REQUIRED -> R.string.login_only
    UpstreamErrorCode.DENIED -> R.string.media_denied
    UpstreamErrorCode.UNKNOWN_OWNER -> R.string.identity_error
    UpstreamErrorCode.BAD_RESPONSE -> R.string.malformed
    UpstreamErrorCode.EMPTY -> R.string.story_empty
    UpstreamErrorCode.NO_PLAYABLE -> R.string.media_missing
    UpstreamErrorCode.UPSTREAM -> R.string.upstream_error
    UpstreamErrorCode.UNSUPPORTED -> R.string.unsupported
    UpstreamErrorCode.BUSY -> R.string.busy
    UpstreamErrorCode.RATE_LIMITED -> {
      val millis = error.retryAfterMs ?: 2_000
      val seconds = maxOf(1L, millis / 1000 + if (millis % 1000 > 0) 1L else 0L)
      return pluralStringResource(R.plurals.rate_limited, seconds.coerceAtMost(Int.MAX_VALUE.toLong()).toInt(), seconds)
    }
  }
  return stringResource(code)
}

@Composable
fun provenanceText(source: Provenance) = stringResource(when (source.source) {
  Source.STALE -> R.string.stale
  Source.CACHE -> R.string.cached
  Source.PREVIEW -> R.string.preview
  Source.NETWORK -> R.string.network
}, ((System.currentTimeMillis() - source.fetchedAt) / 60_000).coerceAtLeast(0))

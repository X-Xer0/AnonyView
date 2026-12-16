package com.anonyview.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import com.anonyview.app.R
import com.anonyview.app.data.AnonyRepository
import com.anonyview.app.domain.MediaSummary
import com.anonyview.app.domain.ProfileDTO
import com.anonyview.app.domain.TabName
import com.anonyview.app.ui.screens.PostScreen
import com.anonyview.app.ui.screens.ProfileScreen
import com.anonyview.app.ui.screens.ReelsScreen
import com.anonyview.app.ui.screens.SearchScreen
import com.anonyview.app.ui.screens.StoryScreen
import kotlinx.coroutines.launch

sealed interface Screen {
  data object Search : Screen

  data class Profile(val username: String, val tab: TabName = TabName.POSTS) : Screen

  data class Post(val code: String, val username: String, val avatar: String) : Screen

  data class Reels(val items: List<MediaSummary>, val profile: ProfileDTO, val startCode: String) : Screen
}

@Composable
fun AppRoot(repo: AnonyRepository, modifier: Modifier = Modifier) {
  val stack = remember { mutableStateListOf<Screen>(Screen.Search) }
  var storyTarget by remember { mutableStateOf<StoryTarget?>(null) }
  var lastUsername by remember { mutableStateOf<String?>(null) }
  var searchFocusTick by remember { mutableStateOf(0) }
  val snackbarHost = remember { SnackbarHostState() }
  val scope = rememberCoroutineScope()

  fun notify(message: String) {
    scope.launch {
      snackbarHost.currentSnackbarData?.dismiss()
      snackbarHost.showSnackbar(message)
    }
  }

  fun push(next: Screen) {
    stack.add(next)
    if (next is Screen.Profile) lastUsername = next.username
  }

  fun popToSearch() {
    while (stack.size > 1) stack.removeAt(stack.size - 1)
  }

  val current: Screen = stack.last()
  BackHandler(enabled = stack.size > 1 && storyTarget == null) {
    stack.removeAt(stack.size - 1)
  }

  Box(modifier.fillMaxSize()) {
    when (val screen = current) {
      is Screen.Search -> {
        Scaffold(
          snackbarHost = { SnackbarHost(snackbarHost) },
          bottomBar = {
            BottomNav(
              current = screen,
              lastUsername = lastUsername,
              repo = repo,
              onHome = { popToSearch() },
              onSearch = { searchFocusTick++ },
              onRecents = { popToSearch() },
              onReels = {
                val u = lastUsername
                if (u == null) notify("Open a profile first, then Reels shows its reels tab.")
                else push(Screen.Profile(u, TabName.REELS))
              },
              onProfile = {
                val u = repo.recents().firstOrNull() ?: lastUsername
                if (u == null) notify("No profile viewed yet. Search for one first.")
                else push(Screen.Profile(u))
              },
            )
          },
        ) { padding ->
          SearchScreen(
            repo = repo,
            onOpenProfile = { push(Screen.Profile(it)) },
            onOpenPost = { code, _ -> push(Screen.Post(code, "", "")) },
            onNotify = ::notify,
            focusTick = searchFocusTick,
            modifier = Modifier.padding(padding),
          )
        }
      }
      is Screen.Profile -> {
        Scaffold(
          snackbarHost = { SnackbarHost(snackbarHost) },
          bottomBar = {
            BottomNav(
              current = screen,
              lastUsername = lastUsername,
              repo = repo,
              onHome = { popToSearch() },
              onSearch = {
                popToSearch()
                searchFocusTick++
              },
              onRecents = { popToSearch() },
              onReels = {
                val top = stack.last() as? Screen.Profile
                if (top != null && top.tab != TabName.REELS) {
                  stack[stack.size - 1] = top.copy(tab = TabName.REELS)
                }
              },
              onProfile = {},
            )
          },
        ) { padding ->
          ProfileScreen(
            repo = repo,
            username = screen.username,
            initialTab = screen.tab,
            onOpenPost = { code, _, avatar ->
              push(Screen.Post(code, screen.username, avatar))
            },
            onOpenReels = { items, profile, startCode ->
              push(Screen.Reels(items, profile, startCode))
            },
            onStory = { storyTarget = it },
            onNotify = ::notify,
            modifier = Modifier.padding(padding),
          )
        }
      }
      is Screen.Post -> {
        PostScreen(
          repo = repo,
          code = screen.code,
          username = screen.username,
          avatar = screen.avatar,
          kind = "post",
          onClose = {
            if (stack.size > 1) stack.removeAt(stack.size - 1)
          },
          onNotify = ::notify,
        )
      }
      is Screen.Reels -> {
        ReelsScreen(
          repo = repo,
          items = screen.items,
          startCode = screen.startCode,
          profile = screen.profile,
          onClose = {
            if (stack.size > 1) stack.removeAt(stack.size - 1)
          },
          onNotify = ::notify,
        )
      }
    }

    storyTarget?.let { target ->
      StoryScreen(
        repo = repo,
        target = target,
        onClose = { storyTarget = null },
      )
    }
  }
}

@Composable
private fun BottomNav(
  current: Screen,
  lastUsername: String?,
  repo: AnonyRepository,
  onHome: () -> Unit,
  onSearch: () -> Unit,
  onRecents: () -> Unit,
  onReels: () -> Unit,
  onProfile: () -> Unit,
) {
  val onProfileScreen = current is Screen.Profile
  NavigationBar {
    NavigationBarItem(
      selected = current is Screen.Search,
      onClick = onHome,
      icon = { Icon(Icons.Filled.Home, contentDescription = "Home") },
      label = { Text("Home") },
    )
    NavigationBarItem(
      selected = false,
      onClick = onSearch,
      icon = { Icon(Icons.Filled.Search, contentDescription = "Search") },
      label = { Text("Search") },
    )
    NavigationBarItem(
      selected = onProfileScreen && (current as Screen.Profile).tab == TabName.REELS,
      onClick = onReels,
      icon = { Icon(painterResource(R.drawable.ic_reels), contentDescription = "Reels") },
      label = { Text("Reels") },
    )
    NavigationBarItem(
      selected = false,
      onClick = onRecents,
      icon = { Icon(painterResource(R.drawable.ic_history), contentDescription = "Recently viewed") },
      label = { Text("Recent") },
    )
    NavigationBarItem(
      selected = onProfileScreen,
      onClick = onProfile,
      icon = { Icon(Icons.Filled.Person, contentDescription = "Profile") },
      label = { Text("Profile") },
    )
  }
}

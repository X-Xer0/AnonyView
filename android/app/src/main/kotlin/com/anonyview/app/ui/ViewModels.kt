package com.anonyview.app.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.anonyview.app.data.AnonyRepository
import com.anonyview.app.data.QueueFullException
import com.anonyview.app.data.ResolvedPage
import com.anonyview.app.data.ResolvedProfile
import com.anonyview.app.data.TtlMs
import com.anonyview.app.data.UpstreamException
import com.anonyview.app.domain.MediaDetailDTO
import com.anonyview.app.domain.MediaSummary
import com.anonyview.app.domain.ProfileDTO
import com.anonyview.app.domain.StoryResultDTO
import com.anonyview.app.domain.TabName
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

sealed interface StoryTarget {
  val username: String
  val avatar: String

  data class UserStory(override val username: String, override val avatar: String) : StoryTarget

  data class Highlight(
    val id: String,
    val title: String,
    val cover: String,
    override val username: String,
    override val avatar: String,
  ) : StoryTarget
}

data class ProfileUiState(
  val tab: TabName = TabName.POSTS,
  val profile: ProfileDTO? = null,
  val items: List<MediaSummary> = emptyList(),
  val endCursor: String? = null,
  val hasNext: Boolean = false,
  val partial: Boolean = false,
  val sourceIsCache: Boolean = false,
  val stale: Boolean = false,
  val loadingInitial: Boolean = true,
  val loadingTab: Boolean = false,
  val loadingMore: Boolean = false,
  val loadMoreFailed: Boolean = false,
  val error: String? = null,
)

class ProfileViewModel(
  private val repo: AnonyRepository,
  val username: String,
) : ViewModel() {
  var state by mutableStateOf(ProfileUiState())
    private set

  private var loadJob: Job? = null
  private var moreJob: Job? = null
  private var seq = 0

  init {
    load(TabName.POSTS)
  }

  fun selectTab(tab: TabName) {
    if (tab == state.tab && state.profile != null) return
    load(tab)
  }

  fun retry() = load(state.tab)

  fun load(tab: TabName) {
    val mySeq = ++seq
    loadJob?.cancel()
    moreJob?.cancel()
    state =
      state.copy(
        tab = tab,
        loadingInitial = state.profile == null,
        loadingTab = state.profile != null,
        loadingMore = false,
        loadMoreFailed = false,
        error = null,
      )
    loadJob =
      viewModelScope.launch {
        try {
          if (tab == TabName.POSTS && repo.cachedNegative(username) != null) {
            if (mySeq == seq) {
              state = state.copy(loadingInitial = false, loadingTab = false, error = repo.cachedNegative(username))
            }
            return@launch
          }
          val resolved: ResolvedProfile = repo.resolveProfile(username)
          val page: ResolvedPage = repo.pageForTab(username, resolved.data, tab, after = null)
          if (mySeq != seq) return@launch
          val stale =
            System.currentTimeMillis() - resolved.fetchedAt >= TtlMs.PROFILE ||
              System.currentTimeMillis() - page.fetchedAt >= TtlMs.PAGE
          state =
            state.copy(
              profile = resolved.data.profile,
              items = page.page.items,
              endCursor = page.page.endCursor,
              hasNext = page.page.hasNextPage,
              partial = page.page.partial,
              sourceIsCache = resolved.servedFromCache || page.servedFromCache,
              stale = stale,
              loadingInitial = false,
              loadingTab = false,
              error = null,
            )
          repo.touchRecent(username)
        } catch (e: CancellationException) {
          throw e
        } catch (e: Exception) {
          if (mySeq != seq) return@launch
          val msg =
            when (e) {
              is UpstreamException -> e.message ?: "Could not load this profile."
              is QueueFullException -> e.message ?: "Busy. Try again shortly."
              else -> "Could not load this profile."
            }
          state = state.copy(loadingInitial = false, loadingTab = false, error = msg)
        }
      }
  }

  fun loadMore() {
    val s = state
    if (s.endCursor == null || !s.hasNext || s.loadingMore || s.loadingInitial || s.loadingTab) return
    val profile = s.profile ?: return
    val mySeq = seq
    val cursor = s.endCursor
    val tab = s.tab
    state = s.copy(loadingMore = true, loadMoreFailed = false)
    moreJob =
      viewModelScope.launch {
        try {
          val page = repo.pageForTab(username, ProfileCacheDataShim(profile, s.items), tab, after = cursor)
          if (mySeq != seq) return@launch
          val seen = state.items.map { it.code }.toSet()
          val fresh = page.page.items.filter { it.code !in seen }
          if (fresh.isEmpty() && page.page.items.isNotEmpty() && page.page.endCursor == cursor) {
            state = state.copy(loadingMore = false, hasNext = false)
            return@launch
          }
          state =
            state.copy(
              items = state.items + fresh,
              endCursor = page.page.endCursor,
              hasNext = page.page.hasNextPage,
              partial = page.page.partial,
              loadingMore = false,
            )
        } catch (e: CancellationException) {
          throw e
        } catch (_: Exception) {
          if (mySeq != seq) return@launch
          state = state.copy(loadingMore = false, loadMoreFailed = true, partial = true)
        }
      }
  }

  companion object {
    fun factory(repo: AnonyRepository, username: String): ViewModelProvider.Factory =
      object : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T = ProfileViewModel(repo, username) as T
      }
  }
}

// loadMore only needs profile ids from ProfileCacheData; items are ignored by pageForTab except reels fallback.
private fun ProfileCacheDataShim(profile: ProfileDTO, items: List<MediaSummary>) =
  com.anonyview.app.data.ProfileCacheData(profile, com.anonyview.app.domain.PageDTO(items, null, false, partial = false))

data class PostUiState(
  val loading: Boolean = true,
  val post: MediaDetailDTO? = null,
  val error: String? = null,
)

class PostViewModel(
  private val repo: AnonyRepository,
  private val code: String,
) : ViewModel() {
  var state by mutableStateOf(PostUiState())
    private set

  init {
    load()
  }

  fun retry() {
    state = PostUiState(loading = true)
    load()
  }

  private fun load() {
    viewModelScope.launch {
      try {
        val post = repo.postDetail(code)
        state = PostUiState(loading = false, post = post)
      } catch (e: CancellationException) {
        throw e
      } catch (e: Exception) {
        val msg =
          when (e) {
            is UpstreamException -> e.message ?: "Could not load this post."
            is QueueFullException -> e.message ?: "Busy. Try again shortly."
            else -> "Could not load this post."
          }
        state = PostUiState(loading = false, error = msg)
      }
    }
  }

  companion object {
    fun factory(repo: AnonyRepository, code: String): ViewModelProvider.Factory =
      object : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T = PostViewModel(repo, code) as T
      }
  }
}

class StoryViewModel(
  private val repo: AnonyRepository,
  private val target: StoryTarget,
) : ViewModel() {
  var result by mutableStateOf<StoryResultDTO?>(null)
    private set
  var loading by mutableStateOf(true)
    private set

  init {
    viewModelScope.launch {
      try {
        result =
          when (target) {
            is StoryTarget.UserStory -> repo.story(target.username)
            is StoryTarget.Highlight -> repo.highlightItems(target.id)
          }
      } catch (e: CancellationException) {
        throw e
      } catch (_: Exception) {
        result = StoryResultDTO.Unavailable("Story items need Instagram login in the anonymous viewer.")
      } finally {
        loading = false
      }
    }
  }

  companion object {
    fun factory(repo: AnonyRepository, target: StoryTarget): ViewModelProvider.Factory =
      object : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T = StoryViewModel(repo, target) as T
      }
  }
}

class SearchViewModel(private val repo: AnonyRepository) : ViewModel() {
  var recents by mutableStateOf<List<String>>(emptyList())
    private set

  init {
    refresh()
  }

  fun refresh() {
    recents = repo.recents()
  }

  fun clearRecents() {
    repo.clearRecents()
    recents = emptyList()
  }

  companion object {
    fun factory(repo: AnonyRepository): ViewModelProvider.Factory =
      object : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T = SearchViewModel(repo) as T
      }
  }
}

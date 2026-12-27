package com.anonyview.app.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.anonyview.app.data.*
import com.anonyview.app.domain.*
import kotlinx.coroutines.*

enum class FeedPhase { INITIAL, READY, APPENDING, PAUSED, RETRYABLE, EXHAUSTED, DENIED, INCOMPLETE }

data class ProfileUiState(
  val tab: TabName,
  val phase: FeedPhase = FeedPhase.INITIAL,
  val profile: ProfileDTO? = null,
  val items: List<MediaSummary> = emptyList(),
  val cursor: String? = null,
  val visited: Set<String> = emptySet(),
  val sources: List<Provenance> = emptyList(),
  val incomplete: Boolean = false,
  val failure: UpstreamException? = null,
) {
  fun accepted(result: FeedResult): ProfileUiState {
    val profile = result.profile.value
    val resolved = result.page
    if (profile.visibility != Visibility.PUBLIC || resolved == null) {
      return ProfileUiState(tab, FeedPhase.DENIED, profile, sources = listOf(result.profile.provenance))
    }
    val page = resolved.value
    val seen = items.mapTo(mutableSetOf()) { it.code }
    val added = page.items.filter { seen.add(it.code) }
    val used = if (cursor == null) visited else visited + cursor
    val cycle = page.endCursor in used
    val next = when {
      cycle || page.continuation == Continuation.UNKNOWN -> FeedPhase.INCOMPLETE
      page.continuation == Continuation.END -> FeedPhase.EXHAUSTED
      added.isEmpty() -> FeedPhase.PAUSED
      else -> FeedPhase.READY
    }
    return ProfileUiState(tab, next, profile, items + added, page.endCursor.takeUnless { cycle }, used,
      listOf(result.profile.provenance) + sources.drop(1) + resolved.provenance, incomplete || page.partial || cycle || page.continuation == Continuation.UNKNOWN)
  }

  fun failed(error: UpstreamException): ProfileUiState {
    if (error.code in setOf(UpstreamErrorCode.NOT_FOUND, UpstreamErrorCode.DENIED, UpstreamErrorCode.LOGIN_REQUIRED,
        UpstreamErrorCode.UNKNOWN_OWNER)) return ProfileUiState(tab, FeedPhase.DENIED, failure = error)
    return copy(phase = if (error.code.retryable) FeedPhase.RETRYABLE else FeedPhase.INCOMPLETE, failure = error)
  }
}

/** Limit automatic work in a stationary viewport, never the number of pages a reader can reach. */
internal class ScrollWindow {
  private var firstVisible = -1
  private var remaining = 0

  fun admit(first: Int): Boolean {
    if (first > firstVisible) {
      firstVisible = first
      remaining = 3
    }
    if (remaining <= 0) return false
    remaining--
    return true
  }
}

class ProfileViewModel(
  private val repo: AnonyRepository,
  val username: String,
  initialTab: TabName,
) : ViewModel() {
  var state by mutableStateOf(ProfileUiState(initialTab))
    private set
  private var job: Job? = null
  private var generation = 0
  private var window = ScrollWindow()
  private val visitEpoch = repo.history.generation
  private var recorded = false

  init { load(initialTab, false) }

  fun selectTab(tab: TabName) {
    if (tab != state.tab) load(tab, false)
  }

  fun refresh() = load(state.tab, true)
  fun revalidateIfExpired(): Boolean {
    val stamp = state.sources.firstOrNull() ?: return false
    if (!repo.expired(stamp)) return false
    load(state.tab, false)
    return true
  }
  fun retry() {
    if (state.phase != FeedPhase.RETRYABLE) return
    if (state.cursor == null) load(state.tab, false) else loadMore(manual = true)
  }

  private fun load(tab: TabName, refresh: Boolean) {
    window = ScrollWindow()
    val profile = state.profile.takeUnless { refresh }
    state = ProfileUiState(tab, profile = profile)
    request(refresh)
  }

  fun loadMore(manual: Boolean = false, firstVisible: Int? = null) {
    if (state.cursor == null || state.profile == null) return
    if (state.phase != FeedPhase.READY && !(manual && state.phase in listOf(FeedPhase.RETRYABLE, FeedPhase.PAUSED))) return
    if (manual) window = ScrollWindow()
    if (!manual && firstVisible != null && !window.admit(firstVisible)) return
    state = state.copy(phase = FeedPhase.APPENDING, failure = null)
    request(false)
  }

  private fun request(refresh: Boolean) {
    val requestId = ++generation
    job?.cancel()
    val before = state
    job = viewModelScope.launch {
      val updated = try {
        val result = repo.feed(username, before.tab, before.profile?.owner, before.cursor, refresh)
        before.accepted(result)
      } catch (e: CancellationException) { throw e }
      catch (e: UpstreamException) { before.failed(e) }
      catch (_: Exception) { before.failed(UpstreamException(UpstreamErrorCode.BAD_RESPONSE)) }
      if (generation == requestId) state = updated
    }
  }

  suspend fun visible() {
    if (!recorded && state.profile?.visibility == Visibility.PUBLIC) {
      repo.history.visit(username, visitEpoch)
      recorded = true
    }
  }
}

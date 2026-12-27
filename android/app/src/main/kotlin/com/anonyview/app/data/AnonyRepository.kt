package com.anonyview.app.data

import com.anonyview.app.domain.*
import kotlinx.coroutines.*
import org.json.JSONObject

data class Resolved<T>(val value: T, val provenance: Provenance)
data class FeedResult(val profile: Resolved<ProfileDTO>, val page: Resolved<PageDTO>?)
private data class ProfileBundle(val profile: Resolved<ProfileDTO>, val embedded: PageDTO?)
private fun Owner.prefix() = "owner:$username:$userId:$pageId:"
private fun Owner.pageKey(tab: TabName, cursor: String?) =
  "${prefix()}v1:$tab:" + if (cursor == null) "initial" else "after:$cursor"

private val transient = setOf(UpstreamErrorCode.TIMEOUT, UpstreamErrorCode.NETWORK,
  UpstreamErrorCode.RATE_LIMITED, UpstreamErrorCode.UPSTREAM)
private fun UpstreamException.transient() = code in transient

/** No Android dependency. The application supplies a store, clock, dispatchers and a paced client. */
class AnonyRepository(
  private val client: InstagramClient,
  private val cache: FileCache,
  val history: History,
  private val now: () -> Long = System::currentTimeMillis,
  private val io: CoroutineDispatcher = Dispatchers.IO,
  private val deadline: Long = 45_000L,
  private val trace: (String, String) -> Unit = { _, _ -> },
) {
  private suspend fun <T : Any> action(block: suspend () -> T): T = withContext(io) {
    withTimeoutOrNull(deadline) { block() } ?: throw UpstreamException(UpstreamErrorCode.TIMEOUT)
  }

  // The shared gate waits for short cooldowns. A long deadline is shown for deliberate retry.
  private suspend fun <T> fetch(block: suspend () -> T): T = try { block() }
    catch (e: UpstreamException) {
      if (e.code != UpstreamErrorCode.RATE_LIMITED || (e.retryAfterMs ?: 0) > RateGate.MAX_AUTO_WAIT_MS) throw e
      currentCoroutineContext().ensureActive()
      block()
    }

  private fun <T> cached(key: String, ttl: Long, read: (JSONObject) -> T?): Resolved<T>? {
    val operation = when (ttl) {
      TtlMs.PROFILE -> "profile"
      TtlMs.PAGE -> "page"
      60_000L -> "story"
      else -> if (key.contains(":highlight:")) "highlight" else "post"
    }
    val entry = cache.get(key)
    val value = entry?.let { read(it.data) }
    if (entry == null || value == null) {
      trace(operation, "miss")
      return null
    }
    val source = if (now() - entry.fetchedAt < ttl) Source.CACHE else Source.STALE
    trace(operation, source.name)
    return Resolved(value, Provenance(entry.fetchedAt, source))
  }
  private fun <T> fresh(value: T) = Resolved(value, Provenance(now(), Source.NETWORK))

  private fun forget(username: String, previousId: String?) {
    cache.remove("profile:$username")
    cache.removeOwner(username, previousId)
  }

  private suspend fun profile(username: String, force: Boolean = false): ProfileBundle {
    val key = "profile:$username"
    val negative = "missing:$username"
    if (!force && cache.get(negative)?.let { now() - it.fetchedAt < TtlMs.NEGATIVE && it.data.opt("missing") == true } == true) {
      throw UpstreamException(UpstreamErrorCode.NOT_FOUND)
    }
    val previous = cached(key, TtlMs.PROFILE) { profileFromJson(it, username, now()) }
    if (previous != null && !previous.provenance.stale && !force) return ProfileBundle(previous, null)
    try {
      val (profile, first) = fetch { client.profile(username) }
      currentCoroutineContext().ensureActive()
      cache.remove(negative)
      if (profile.visibility != Visibility.PUBLIC || profile.owner != previous?.value?.owner) {
        forget(username, previous?.value?.userId ?: profile.userId.takeIf { profile.visibility != Visibility.PUBLIC })
      } else {
        val removed = previous.value.highlights.map { it.id } - profile.highlights.map { it.id }.toSet()
        removed.forEach { cache.remove("${profile.owner.prefix()}highlight:$it") }
      }
      if (profile.visibility != Visibility.UNKNOWN) cache.put(key, profile.toJson())
      if (profile.visibility == Visibility.PUBLIC) {
        val initial = profile.owner.pageKey(TabName.POSTS, null)
        if (!first.partial) cache.put(initial, first.toJson()) else cache.remove(initial)
      }
      return ProfileBundle(fresh(profile), first)
    } catch (e: UpstreamException) {
      if (e.transient() && previous != null) return ProfileBundle(previous.copy(
        provenance = previous.provenance.copy(source = Source.STALE)), null)
      if (!e.transient() && e.code != UpstreamErrorCode.BUSY) forget(username, previous?.value?.userId)
      if (e.code == UpstreamErrorCode.NOT_FOUND) cache.put(negative, JSONObject().put("missing", true))
      throw e
    }
  }

  private fun verify(profile: ProfileDTO, expected: Owner) {
    if (profile.owner != expected || profile.visibility == Visibility.UNKNOWN) throw UpstreamException(UpstreamErrorCode.UNKNOWN_OWNER)
    if (profile.visibility != Visibility.PUBLIC) throw UpstreamException(UpstreamErrorCode.DENIED)
  }

  suspend fun feed(username: String, tab: TabName, expected: Owner? = null, cursor: String? = null, refresh: Boolean = false): FeedResult =
    action {
      if (tab == TabName.TAGGED) throw UpstreamException(UpstreamErrorCode.UNSUPPORTED)
      require(assertValidUsername(username) == username && (cursor == null || expected != null && validCursor(cursor)))
      val bundle = profile(username, refresh)
      val owner = bundle.profile.value
      if (expected != null) verify(owner, expected)
      if (owner.visibility != Visibility.PUBLIC) return@action FeedResult(bundle.profile, null)
      val key = owner.owner.pageKey(tab, cursor)
      val first = if (cursor == null && tab == TabName.POSTS) bundle.embedded else null
      if (first != null && !first.partial) return@action FeedResult(bundle.profile, fresh(first))
      val previous = cached(key, TtlMs.PAGE, ::pageFromJson)
      if (previous != null && (!previous.provenance.stale || bundle.profile.provenance.stale) && !refresh) {
        return@action FeedResult(bundle.profile, previous)
      }
      if (bundle.profile.provenance.stale) throw UpstreamException(UpstreamErrorCode.NETWORK)
      try {
        val page = fetch { client.page(owner.owner, tab, cursor) }
        currentCoroutineContext().ensureActive()
        if (!page.partial) cache.put(key, page.toJson())
        val result = if (page.partial && page.items.isEmpty() && first != null) first else page
        FeedResult(bundle.profile, fresh(result))
      } catch (e: UpstreamException) {
        when {
          e.code in setOf(UpstreamErrorCode.LOGIN_REQUIRED, UpstreamErrorCode.DENIED, UpstreamErrorCode.NOT_FOUND,
            UpstreamErrorCode.UNKNOWN_OWNER) -> {
            forget(username, owner.userId)
            throw e
          }
          previous != null && e.transient() -> FeedResult(bundle.profile, previous)
          first != null && first.items.isNotEmpty() -> FeedResult(bundle.profile, fresh(first))
          tab == TabName.REELS && cursor == null && (e.transient() || e.code == UpstreamErrorCode.UNSUPPORTED) -> {
            val initial = cached(owner.owner.pageKey(TabName.POSTS, null), TtlMs.PAGE, ::pageFromJson)
            val videos = initial?.value?.items?.filter { it.kind == MediaKind.REEL || it.kind == MediaKind.VIDEO }.orEmpty()
            if (videos.isEmpty() || initial == null || initial.provenance.stale) throw e
            FeedResult(bundle.profile, Resolved(PageDTO(videos, null, Continuation.UNKNOWN, true),
              initial.provenance.copy(source = Source.PREVIEW)))
          }
          else -> throw e
        }
      }
    }

  suspend fun post(code: String, owner: Owner?, refresh: Boolean = false): Resolved<MediaDetailDTO> = action {
    parseCode(code)
    if (owner != null) verify(profile(owner.username).profile.value, owner)
    val key = (owner?.prefix() ?: "direct:") + "post:$code"
    val previous = cached(key, TtlMs.POST) { mediaDetailFromJson(it, code) }
      ?.takeIf { owner == null || it.value.ownerId == null || it.value.ownerId == owner.userId }
    if (previous != null && !previous.provenance.stale && !refresh) return@action previous
    try {
      val detail = fetch { client.post(code, owner) }
      if (owner != null && detail.ownerId != null && detail.ownerId != owner.userId) {
        throw UpstreamException(UpstreamErrorCode.UNKNOWN_OWNER)
      }
      currentCoroutineContext().ensureActive()
      if (!detail.partial) cache.put(key, detail.toJson()) else cache.remove(key)
      fresh(detail)
    } catch (e: UpstreamException) {
      if (!e.transient()) {
        cache.remove(key)
        cache.remove("direct:post:$code")
      }
      if (!refresh && previous != null && owner != null && previous.value.ownerId == owner.userId && e.transient()) previous
      else throw e
    }
  }

  suspend fun stories(owner: Owner, highlight: String?, refresh: Boolean = false): Resolved<StoryCollection> = action {
    val resolved = profile(owner.username).profile
    verify(resolved.value, owner)
    if (highlight != null && (decimalId(highlight, 5) == null || resolved.value.highlights.none { it.id == highlight })) {
      throw UpstreamException(UpstreamErrorCode.NOT_FOUND)
    }
    val id = if (highlight == null) owner.userId else "highlight:$highlight"
    val key = owner.prefix() + id
    val ttl = if (highlight == null) 60_000L else 600_000L
    val previous = cached(key, ttl, ::storiesFromJson)?.takeIf { copy ->
      highlight != null || copy.value.items.all { it.takenAt == null || now() / 1000 - it.takenAt in 0 until 86_400 }
    }
    if (previous != null && !previous.provenance.stale && !refresh) return@action previous
    if (resolved.provenance.stale) throw UpstreamException(UpstreamErrorCode.NETWORK)
    try {
      val result = storyCollection(fetch { client.stories(id) }, id, owner.userId)
      currentCoroutineContext().ensureActive()
      if (!result.partial && result.status in setOf(Availability.AVAILABLE, Availability.EMPTY)) cache.put(key, result.toJson())
      else cache.remove(key)
      fresh(result)
    } catch (e: UpstreamException) {
      if (!e.transient()) cache.remove(key)
      if (!refresh && previous != null && previous.value.status == Availability.AVAILABLE && e.transient() &&
        (highlight != null || now() - previous.provenance.fetchedAt < 900_000L && previous.value.items.all { it.takenAt != null })) previous
      else throw e
    }
  }

  internal fun expired(provenance: Provenance) = now() - provenance.fetchedAt !in 0 until TtlMs.PROFILE

  suspend fun clearCache() = withContext(io) { cache.clear() }
}

package com.anonyview.app.data

import android.content.Context
import com.anonyview.app.domain.MediaDetailDTO
import com.anonyview.app.domain.PageDTO
import com.anonyview.app.domain.ProfileDTO
import com.anonyview.app.domain.StoryItemDTO
import com.anonyview.app.domain.StoryResultDTO
import com.anonyview.app.domain.TabName
import com.anonyview.app.domain.findMediaObject
import com.anonyview.app.domain.iphoneStoryItems
import com.anonyview.app.domain.toMediaDetail
import com.anonyview.app.domain.toProfile
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

data class ProfileCacheData(val profile: ProfileDTO, val firstPage: PageDTO)

data class ResolvedProfile(val data: ProfileCacheData, val fetchedAt: Long, val servedFromCache: Boolean)

data class ResolvedPage(val page: PageDTO, val fetchedAt: Long, val servedFromCache: Boolean)

/**
 * Cache-aware repository mirroring server/index.ts semantics:
 * fresh TTLs, stale-on-transient-error (never after a login wall),
 * negative cache only for genuine 404s, synthetic fallbacks never cached.
 */
class AnonyRepository(context: Context) {
  private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val gate = RateGate(appScope)
  private val client = InstagramClient(gate)
  private val cache = FileCache(File(context.cacheDir, "anonyview-cache"))
  private val prefs = context.getSharedPreferences("anonyview", Context.MODE_PRIVATE)

  private fun isFresh(fetchedAt: Long, ttl: Long) = System.currentTimeMillis() - fetchedAt < ttl
  private fun isStaleUsable(fetchedAt: Long, staleMax: Long = TtlMs.STALE_MAX) =
    System.currentTimeMillis() - fetchedAt < staleMax

  private fun emptyPage() = PageDTO(emptyList(), null, false, partial = true)

  private fun profileToCacheJson(data: ProfileCacheData): JSONObject =
    JSONObject().apply {
      put("profile", data.profile.toJson())
      put("firstPage", data.firstPage.toJson())
    }

  private fun profileFromCacheJson(o: JSONObject?): ProfileCacheData? {
    if (o == null) return null
    val profile = profileFromJson(o.optJSONObject("profile")) ?: return null
    val page = pageFromJson(o.optJSONObject("firstPage")) ?: return null
    return ProfileCacheData(profile, page)
  }

  suspend fun resolveProfile(username: String): ResolvedProfile = withContext(Dispatchers.IO) {
    val existing = cache.get("profile:$username")?.let { it.fetchedAt to profileFromCacheJson(it.data) }
    val existingUsable = existing?.second?.let { existing.first to it }
    if (existingUsable != null && isFresh(existingUsable.first, TtlMs.PROFILE)) {
      return@withContext ResolvedProfile(existingUsable.second, existingUsable.first, servedFromCache = true)
    }
    try {
      val bundle = withRetryOnce(onRateLimited = { client.invalidateWebTokens() }) { client.getProfileBundle(username) }
      var profile = toProfile(bundle.user)
      if (profile.isPrivate && profile.highlights.isNotEmpty()) {
        profile = profile.copy(highlights = emptyList())
      }
      val data = ProfileCacheData(profile, if (profile.isPrivate) emptyPage() else client.firstPostsPage(bundle))
      cache.setObject("profile:$username", profileToCacheJson(data))
      saveRecent(username)
      ResolvedProfile(data, System.currentTimeMillis(), servedFromCache = false)
    } catch (e: UpstreamException) {
      if (existingUsable != null && isStaleUsable(existingUsable.first) && e.code != UpstreamErrorCode.LOGIN_REQUIRED) {
        return@withContext ResolvedProfile(existingUsable.second, existingUsable.first, servedFromCache = true)
      }
      if (e.code == UpstreamErrorCode.NOT_FOUND) cache.setNegative(username, e.message ?: "Not found.")
      throw e
    }
  }

  fun cachedNegative(username: String): String? = cache.getNegative(username)

  suspend fun pageForTab(username: String, data: ProfileCacheData, tab: TabName, after: String?): ResolvedPage =
    withContext(Dispatchers.IO) {
      if (data.profile.isPrivate) return@withContext ResolvedPage(emptyPage(), System.currentTimeMillis(), false)
      if (tab == TabName.POSTS && after == null) {
        if (data.firstPage.partial && data.firstPage.items.isEmpty() && Regex("""^\d{1,32}$""").matches(data.profile.pageId)) {
          try {
            val recovered = withRetryOnce(onRateLimited = { client.invalidateWebTokens() }) {
              client.postsPage(data.profile.pageId, username, null)
            }
            if (!recovered.partial) {
              cache.setObject("profile:$username", profileToCacheJson(ProfileCacheData(data.profile, recovered)))
              return@withContext ResolvedPage(recovered, System.currentTimeMillis(), false)
            }
          } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            // fall through to the bundle page
          }
        }
        return@withContext ResolvedPage(data.firstPage, System.currentTimeMillis(), false)
      }

      val pageKey = "page:$username:${tab.name.lowercase()}:${after ?: "first"}"
      val cached = cache.get(pageKey)?.let { it.fetchedAt to pageFromJson(it.data) }
      val cachedUsable = cached?.second?.let { cached.first to it }
      if (cachedUsable != null && isFresh(cachedUsable.first, TtlMs.PAGE)) {
        return@withContext ResolvedPage(cachedUsable.second, cachedUsable.first, servedFromCache = true)
      }
      try {
        val page =
          when (tab) {
            TabName.POSTS -> withRetryOnce(onRateLimited = { client.invalidateWebTokens() }) { client.postsPage(data.profile.pageId, username, after) }
            TabName.REELS -> withRetryOnce(onRateLimited = { client.invalidateWebTokens() }) { client.reelsPage(data.profile.userId, username, after) }
            TabName.TAGGED -> throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "Tagged tab uses the legacy query hash, which logged-out sessions refuse.")
          }
        cache.setObject(pageKey, page.toJson())
        ResolvedPage(page, System.currentTimeMillis(), servedFromCache = false)
      } catch (e: Exception) {
        if (e is kotlinx.coroutines.CancellationException) throw e
        if (e is QueueFullException) throw e
        if (cachedUsable != null && isStaleUsable(cachedUsable.first)) {
          return@withContext ResolvedPage(cachedUsable.second.copy(partial = true), cachedUsable.first, servedFromCache = true)
        }
        if (tab == TabName.REELS) {
          val fallback =
            data.firstPage.items
              .filter { it.kind == com.anonyview.app.domain.MediaKind.REEL || it.kind == com.anonyview.app.domain.MediaKind.VIDEO }
              .map { if (it.kind == com.anonyview.app.domain.MediaKind.VIDEO) it.copy(kind = com.anonyview.app.domain.MediaKind.REEL) else it }
          return@withContext ResolvedPage(PageDTO(fallback, null, false, partial = true), System.currentTimeMillis(), false)
        }
        ResolvedPage(emptyPage(), System.currentTimeMillis(), false)
      }
    }

  suspend fun postDetail(code: String): MediaDetailDTO = withContext(Dispatchers.IO) {
    val cached = cache.get("post2:$code")?.let { it.fetchedAt to mediaDetailFromJson(it.data) }
    val cachedUsable = cached?.second?.let { cached.first to it }
    if (cachedUsable != null && isFresh(cachedUsable.first, TtlMs.POST)) return@withContext cachedUsable.second
    try {
      val datas = withRetryOnce(onRateLimited = { client.invalidateWebTokens() }) { client.getPostData(code) }
      val media = findMediaObject(datas, code) ?: throw UpstreamException(UpstreamErrorCode.NOT_FOUND, "That post contained no media. It may be private or removed.")
      val detail = toMediaDetail(media)
      if (detail.code != code) throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "That post page contained media for a different post.")
      if (detail.items.isEmpty()) throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "That post contained no playable media in its page data.")
      cache.setObject("post2:$code", detail.toJson())
      detail
    } catch (e: UpstreamException) {
      if (cachedUsable != null && isStaleUsable(cachedUsable.first) && e.code != UpstreamErrorCode.LOGIN_REQUIRED) {
        return@withContext cachedUsable.second
      }
      throw e
    }
  }

  private suspend fun reelsResult(
    cacheKey: String,
    reelId: String,
    ttlMs: Long,
    staleMaxMs: Long,
    emptyReason: String,
  ): StoryResultDTO = withContext(Dispatchers.IO) {
    fun toResult(items: List<StoryItemDTO>): StoryResultDTO =
      if (items.isNotEmpty()) StoryResultDTO.Available(items) else StoryResultDTO.Unavailable(emptyReason)

    val cached = cache.getArray(cacheKey)?.let { it.fetchedAt to storyItemsFromJson(it.data) }
    val cachedUsable = cached?.second?.let { cached.first to it }
    if (cachedUsable != null && isFresh(cachedUsable.first, ttlMs)) return@withContext toResult(cachedUsable.second)
    try {
      val payload = withRetryOnce(onRateLimited = { client.invalidateWebTokens() }) { client.getReelsMedia(reelId) }
      val items = iphoneStoryItems(payload, reelId)
      if (items.isEmpty() && cachedUsable != null && cachedUsable.second.isNotEmpty() && isStaleUsable(cachedUsable.first, staleMaxMs)) {
        return@withContext StoryResultDTO.Available(cachedUsable.second)
      }
      cache.setArray(cacheKey, storyItemsToJson(items))
      toResult(items)
    } catch (e: Exception) {
      if (e is kotlinx.coroutines.CancellationException) throw e
      if (cachedUsable != null && cachedUsable.second.isNotEmpty() && isStaleUsable(cachedUsable.first, staleMaxMs)) {
        return@withContext StoryResultDTO.Available(cachedUsable.second)
      }
      val detail = (e as? UpstreamException)?.message ?: "Instagram did not return story items."
      StoryResultDTO.Unavailable("$emptyReason ($detail)")
    }
  }

  suspend fun story(username: String): StoryResultDTO {
    val resolved =
      try {
        resolveProfile(username)
      } catch (e: UpstreamException) {
        return StoryResultDTO.Unavailable("$STORY_EMPTY_REASON (${e.message})")
      }
    val profile = resolved.data.profile
    if (profile.isPrivate) {
      return StoryResultDTO.Unavailable("This profile is private. Its story is not accessible without login.")
    }
    if (!Regex("""^\d{1,32}$""").matches(profile.userId)) return StoryResultDTO.Unavailable(STORY_EMPTY_REASON)
    return reelsResult("story:${profile.userId}", profile.userId, 60_000L, 15 * 60_000L, STORY_EMPTY_REASON)
  }

  suspend fun highlightItems(id: String): StoryResultDTO =
    reelsResult(
      "highlight:$id",
      "highlight:$id",
      10 * 60_000L,
      TtlMs.STALE_MAX,
      "Highlight items are not accessible right now. The cover came from the public profile page.",
    )

  // ---- recents (SharedPreferences, newest first, max 8, deduped) ----

  fun recents(): List<String> {
    val raw = prefs.getString(KEY_RECENTS, "") ?: ""
    return raw.split(",").filter { it.isNotEmpty() }
  }

  fun touchRecent(username: String) = saveRecent(username)

  private fun saveRecent(username: String) {
    val next = (listOf(username) + recents().filter { it != username }).take(8)
    prefs.edit().putString(KEY_RECENTS, next.joinToString(",")).apply()
  }

  fun clearRecents() {
    prefs.edit().remove(KEY_RECENTS).apply()
  }

  companion object {
    const val STORY_EMPTY_REASON =
      "No public story is accessible right now. Live stories often need login; highlights usually work without it."
    private const val KEY_RECENTS = "recents"
  }
}

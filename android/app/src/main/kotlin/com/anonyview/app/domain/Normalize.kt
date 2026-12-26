package com.anonyview.app.domain

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.net.URI

private fun JSONObject?.str(key: String) = this?.opt(key) as? String ?: ""
private fun JSONObject?.obj(key: String) = this?.optJSONObject(key)
private fun JSONObject?.arr(key: String) = this?.optJSONArray(key)
private fun JSONObject?.number(key: String): Long? =
  this?.opt(key)?.toString()?.toLongOrNull()?.takeIf { it in 0..MAX_EXACT }

const val FIRST_DATE = 1_000_000_000L
const val LAST_DATE = 4_102_444_800L
private fun JSONObject.time(key: String): Long? =
  number(key)?.let { if (it >= 1_000_000_000_000L) it / 1000 else it }?.takeIf { it in FIRST_DATE..LAST_DATE }

fun validMediaUrl(raw: String): Boolean {
  if (raw.length !in 1..8_192) return false
  val uri = try { URI(raw) } catch (_: java.net.URISyntaxException) { return false }
  val host = uri.host?.lowercase() ?: return false
  return uri.scheme == "https" && uri.port in listOf(-1, 443) && uri.rawUserInfo == null &&
    uri.rawFragment == null && listOf("cdninstagram.com", "fbcdn.net").any { host == it || host.endsWith(".$it") }
}

private fun JSONObject.media(vararg fields: String) = fields.firstNotNullOfOrNull { str(it).takeIf(::validMediaUrl) }.orEmpty()

// org.json recursively constructs the tree before traversal. Check depth and size ahead of it.
private fun bounded(raw: String): Boolean {
  var depth = 0
  var inString = false
  var escape = false
  var elements = 0
  for (c in raw) {
    if (inString) {
      if (escape) escape = false else if (c == '\\') escape = true else if (c == '"') inString = false
    } else when (c) {
      '"' -> inString = true
      '[', '{' -> if (++depth > 64) return false
      ']', '}' -> if (--depth < 0) return false
      ',' -> if (++elements > 100_000) return false
      '/', '\'' -> return false // Avoid lenient parser extensions that change bracket interpretation.
    }
  }
  return depth == 0 && !inString
}

fun boundedObject(raw: String): JSONObject? =
  if (bounded(raw)) try { JSONObject(raw) } catch (_: JSONException) { null } else null

private class Walk {
  private var remaining = 100_000
  val exhausted get() = remaining <= 0
  fun visit(node: Any?, fn: (JSONObject) -> Unit, depth: Int = 0) {
    if (depth > 64 || --remaining < 0) return
    when (node) {
      is JSONArray -> for (i in 0 until minOf(remaining, node.length())) {
        if (remaining <= 0) return
        visit(node.opt(i), fn, depth + 1)
      }
      is JSONObject -> {
        fn(node)
        val keys = node.keys()
        while (remaining > 0 && keys.hasNext()) visit(node.opt(keys.next()), fn, depth + 1)
      }
    }
  }
}

private val script = Regex("""<script[^>]*type\s*=\s*["']application/json["'][^>]*>(.*?)</script\s*>""",
  setOf(RegexOption.DOT_MATCHES_ALL, RegexOption.IGNORE_CASE))

fun extractPageData(html: String): List<JSONObject> {
  val out = mutableListOf<JSONObject>()
  val walk = Walk()
  var remaining = 10 * 1024 * 1024
  var scripts = 0
  for (match in script.findAll(html)) {
    if (++scripts > 256) return emptyList()
    val group = match.groups[1] ?: continue
    if (group.range.last - group.range.first >= remaining) return emptyList()
    val body = group.value.trim()
    remaining -= body.toByteArray().size
    if (remaining < 0) return emptyList()
    if (!bounded(body)) return emptyList()
    try {
      val root = if (body.startsWith("[")) JSONArray(body) else JSONObject(body)
      walk.visit(root, { node -> node.obj("__bbox").obj("result").obj("data")?.let(out::add) })
      if (walk.exhausted) return emptyList()
    } catch (_: JSONException) { continue }
  }
  return out
}

private fun JSONObject.id(field: String) = decimalId(opt(field))
private fun JSONObject.owners() = setOfNotNull(id("id"), id("pk"))
private fun visibility(v: Any?) = when (v) {
  true, 1, 1L, "true", "1" -> Visibility.PRIVATE
  false, 0, 0L, "false", "0" -> Visibility.PUBLIC
  else -> Visibility.UNKNOWN
}

private fun completeness(v: Any?): Int = when (v) {
  is JSONObject -> v.arr("edges")?.let { 1 + minOf(100, it.length()) } ?: 0
  is JSONArray -> v.length()
  is String -> if (v.isBlank()) 0 else v.length
  null, JSONObject.NULL -> 0
  else -> 1
}

private fun JSONObject.matchesOwner(name: String, pk: String?, id: String?): Boolean {
  if (str("username").isNotEmpty() && !str("username").equals(name, true)) return false
  val user = id("pk")
  val page = id("id")
  return (user != null || page != null) && (user == null || user == (pk ?: id)) && (page == null || page == (id ?: pk))
}

fun mergeUserBlocks(datas: List<JSONObject>, expectedUsername: String? = null): JSONObject {
  val blocks = datas.flatMap { listOfNotNull(it.obj("xig_user_by_username"), it.obj("node").obj("xig_user_by_username")) }
  val name = expectedUsername?.lowercase() ?: blocks.firstOrNull { it.str("username").isNotBlank() }?.str("username")?.lowercase()
    ?: return JSONObject()
  val named = blocks.filter { it.str("username").lowercase() == name }
  val pks = named.mapNotNull { it.id("pk") }.distinct()
  val ids = named.mapNotNull { it.id("id") }.distinct()
  if (pks.size > 1 || ids.size > 1 || (pks + ids).isEmpty()) return JSONObject()
  val userId = pks.firstOrNull()
  val pageId = ids.firstOrNull()
  if (userId != null && pageId != null && userId != pageId &&
      named.none { it.id("pk") == userId && it.id("id") == pageId }) return JSONObject()
  val verified = blocks.filter { it.matchesOwner(name, userId, pageId) }
  val merged = JSONObject().put("username", name).put("id", ids.firstOrNull()).put("pk", pks.firstOrNull())
  val flags = verified.filter { it.has("is_private") }.map { visibility(it.opt("is_private")) }
  // A named denial always takes priority even if a supplemental block omitted the ID.
  when {
    (named + verified).any { visibility(it.opt("is_private")) == Visibility.PRIVATE } -> merged.put("is_private", true)
    flags.isNotEmpty() && flags.all { it == Visibility.PUBLIC } -> merged.put("is_private", false)
  }
  for (field in listOf("full_name", "biography", "profile_pic_url_hd", "profile_pic_url", "follower_count",
      "following_count", "media_count", "all_media_count", "is_verified", "latest_reel_media",
      "lox_highlights_connection", "polaris_ordered_timeline_connection")) {
    verified.maxByOrNull { completeness(it.opt(field)) }?.opt(field)?.let { merged.put(field, it) }
  }
  return merged
}

fun timelineConnection(datas: List<JSONObject>, user: JSONObject): JSONObject? {
  val key = "polaris_ordered_timeline_connection"
  fun matches(candidate: JSONObject) = candidate.matchesOwner(user.str("username"), user.id("pk"), user.id("id"))
  val connections = mutableListOf<JSONObject>()
  user.obj(key)?.let(connections::add)
  for (data in datas) {
    for (block in listOfNotNull(data, data.obj("node"))) {
      val enclosed = block.obj("xig_user_by_username")
      if (block.owners().isNotEmpty()) {
        if (!matches(block)) continue
      } else if (enclosed == null || !matches(enclosed)) continue
      block.obj(key)?.let(connections::add)
    }
  }
  return connections.maxByOrNull(::completeness)
}

fun storyHint(visibility: Visibility, latest: Long?, nowMs: Long): StoryStatus = when {
  visibility == Visibility.PRIVATE || latest == 0L -> StoryStatus.ABSENT
  visibility != Visibility.PUBLIC || latest == null || latest > nowMs / 1000 + 300 -> StoryStatus.UNKNOWN
  nowMs / 1000 - latest >= 86_400 -> StoryStatus.ABSENT
  else -> StoryStatus.REPORTED
}

fun toProfile(user: JSONObject, nowMs: Long): ProfileDTO {
  val visibility = visibility(user.opt("is_private"))
  val lox = user.obj("lox_highlights_connection")
  val edges = lox.arr("edges")
  val highlights = linkedMapOf<String, HighlightDTO>()
  var partial = (edges?.length() ?: 0) > 100 || lox.obj("page_info")?.opt("has_next_page") == true
  if (visibility == Visibility.PUBLIC && edges != null) {
    for (i in 0 until minOf(edges.length(), 100)) {
      val node = edges.optJSONObject(i).obj("node")
      val id = decimalId(node?.opt("id"), 5)
      if (id == null || node == null) { partial = true; continue }
      val cover = node.media("cover_media_cropped_thumbnail_url", "cover_media_thumbnail_url")
      if (cover.isEmpty()) partial = true
      if (id !in highlights || (highlights[id]?.coverUrl.isNullOrEmpty() && cover.isNotEmpty())) {
        highlights[id] = HighlightDTO(id, node.str("title").take(200).ifBlank { "Highlight" }, cover)
      }
    }
  }
  val latest = if (user.number("latest_reel_media") == 0L) 0L else user.time("latest_reel_media")
  return ProfileDTO(
    username = user.str("username").lowercase(), fullName = user.str("full_name").take(512),
    biography = user.str("biography").take(4096), profilePicUrl = user.media("profile_pic_url_hd", "profile_pic_url"),
    followers = user.number("follower_count"), following = user.number("following_count"),
    mediaCount = user.number("media_count") ?: user.number("all_media_count"),
    visibility = visibility, isVerified = user.opt("is_verified") == true, storyStatus = storyHint(visibility, latest, nowMs),
    highlights = highlights.values.toList(), pageId = user.id("id") ?: user.id("pk").orEmpty(),
    userId = user.id("pk") ?: user.id("id").orEmpty(), highlightsPartial = partial, latestStory = latest,
  )
}

private fun mediaKind(node: JSONObject): MediaKind {
  val name = node.str("__typename")
  val type = node.number("media_type")
  return when {
    name.contains("Carousel") || name.contains("Sidecar") || type == 8L || node.has("carousel_media") ||
      (node.number("carousel_media_count") ?: 0) > 1 -> MediaKind.CAROUSEL
    node.str("product_type") in setOf("clips", "reels") -> MediaKind.REEL
    type == 2L || name.contains("Video") || node.has("video_url") || node.has("video_versions") -> MediaKind.VIDEO
    else -> MediaKind.IMAGE
  }
}

private fun stpOf(url: String) = Regex("""[?&]stp=([^&]+)""").find(url)?.groupValues?.get(1).orEmpty()
fun candidateWidth(url: String, explicit: Double?): Int? {
  if (explicit != null) return explicit.toInt().takeIf { it in 1..16384 && it.toDouble() == explicit }
  return Regex("""(\d{2,5})x\d{2,5}""").find(stpOf(url))?.groupValues?.get(1)?.toIntOrNull()?.takeIf { it in 1..16384 }
}

private data class Candidate(val url: String, val width: Int?, val height: Int?)

private fun candidate(list: JSONArray?, tile: Boolean): Candidate? {
  if (list == null) return null
  return (0 until minOf(list.length(), 64)).mapNotNull { i ->
    val c = list.optJSONObject(i) ?: return@mapNotNull null
    val url = c.media("url").ifEmpty { return@mapNotNull null }
    val width = if (c.has("width")) c.number("width")?.takeIf { it in 1..16384 }?.toInt() else candidateWidth(url, null)
    val height = c.number("height")?.takeIf { it in 1..16384 }?.toInt()
    if (c.has("width") && width == null || c.has("height") && height == null) return@mapNotNull null
    Candidate(url, width, height)
  }.maxWithOrNull(compareBy<Candidate> {
    val width = it.width
    val target = if (tile) 360 else 1080
    when {
      !tile && width == null && stpOf(it.url).startsWith("dst-") -> 50_000
      width == null -> -1
      width >= target -> 20_000 - width
      else -> width
    }
  }.thenBy { !Regex("^c[0-9]").containsMatchIn(stpOf(it.url)) })
}

private fun JSONObject.code(): String? {
  val code = str("code").ifEmpty { str("shortcode") }
  if (has("code") && str("code") != code || has("shortcode") && str("shortcode") != code) return null
  return code.takeIf(CODE_RE::matches)
}

fun permalink(kind: MediaKind, code: String) = "https://www.instagram.com/${if (kind == MediaKind.REEL) "reel" else "p"}/$code/"

fun toMediaSummary(rawNode: Any?): MediaSummary? {
  val obj = rawNode as? JSONObject ?: return null
  val node = obj.obj("media") ?: obj
  val code = node.code() ?: return null
  val kind = mediaKind(node)
  val thumbnail = candidate(node.obj("image_versions2").arr("candidates"), true)?.url
    ?: node.media("display_uri", "display_url", "thumbnail_url")
  return MediaSummary(code, kind, thumbnail, permalink(kind, code), node.time("taken_at"),
    node.number("like_count"), node.number("comment_count"), node.number("carousel_media_count"))
}

fun toPage(connection: JSONObject?): PageDTO {
  val edges = connection.arr("edges") ?: return PageDTO(emptyList(), null, Continuation.UNKNOWN, true)
  val items = linkedMapOf<String, MediaSummary>()
  val count = minOf(edges.length(), 100)
  var rejected = edges.length() - count
  for (i in 0 until count) {
    val item = toMediaSummary(edges.optJSONObject(i).obj("node"))
    if (item == null) rejected++ else items.putIfAbsent(item.code, item)
  }
  val info = connection.obj("page_info")
  val next = info?.opt("has_next_page")
  val cursor = info.str("end_cursor").takeIf { next == true && validCursor(it) && edges.length() <= count }
  val continuation = when {
    cursor != null -> Continuation.MORE
    next == false && edges.length() == count -> Continuation.END
    else -> Continuation.UNKNOWN
  }
  val partial = continuation == Continuation.UNKNOWN || rejected > 0 || items.values.any { it.thumbnailUrl.isBlank() }
  return PageDTO(items.values.toList(), cursor, continuation, partial, rejected)
}

private val missing = MediaItemDTO("missing", "", null, null)
private fun item(node: JSONObject?): MediaItemDTO {
  if (node == null) return missing
  val image = candidate(node.obj("image_versions2").arr("candidates"), false)
  val poster = image?.url ?: node.media("display_uri", "display_url", "thumbnail_url")
  val video = candidate(node.arr("video_versions"), false)
  val src = video?.url ?: node.media("video_url")
  if (src.isNotBlank()) return MediaItemDTO("video", src, video?.width, video?.height, poster)
  if (poster.isBlank()) return missing
  val type = if (mediaKind(node) in listOf(MediaKind.VIDEO, MediaKind.REEL)) "poster" else "image"
  return MediaItemDTO(type, poster, image?.width, image?.height)
}

fun storyCollection(payload: JSONObject, reelId: String, ownerId: String? = null): StoryCollection {
  val unavailable = StoryCollection(Availability.UNAVAILABLE)
  if (payload.has("error") || payload.has("errors") || payload.has("status") && payload.opt("status") != "ok") return unavailable
  val reel = payload.obj("reels").obj(reelId) ?: return unavailable
  if (reel.has("id") && reel.opt("id")?.toString() != reelId) return unavailable
  val owner = reel.obj("user")
  if (ownerId != null && owner != null && ownerId != (owner.id("pk") ?: owner.id("id"))) return unavailable
  if (owner?.has("is_private") == true && visibility(owner.opt("is_private")) != Visibility.PUBLIC) return unavailable
  val items = reel.arr("items") ?: return unavailable
  if (items.length() == 0) return StoryCollection(Availability.EMPTY)
  val out = (0 until minOf(100, items.length())).map { index ->
    val raw = items.optJSONObject(index)
    val best = item(raw)
    StoryItemDTO(best.type, best.url, raw?.time("taken_at"), best.poster)
  }
  val status = if (out.any { it.type == "image" || it.type == "video" }) Availability.AVAILABLE else Availability.UNSUPPORTED
  return StoryCollection(status, out, items.length() > 100 || out.any { it.type == "missing" || it.type == "poster" })
}

fun findMediaObject(datas: List<JSONObject>, expectedCode: String): JSONObject? {
  var best: JSONObject? = null
  var score = -1
  val walk = Walk()
  for (data in datas) walk.visit(data, { node ->
    if (node.code() == expectedCode) {
      val detail = toMediaDetail(node)
      val rank = detail.items.count { it.playable } * 100 + detail.items.count { it.type != "missing" }
      if (rank > score && rank > 0) { score = rank; best = node }
    }
  })
  return best.takeUnless { walk.exhausted }
}

fun toMediaDetail(node: JSONObject): MediaDetailDTO {
  val kind = mediaKind(node)
  val carousel = node.arr("carousel_media")
  val total = if (kind == MediaKind.CAROUSEL)
    maxOf(1L, node.number("carousel_media_count") ?: 0, (carousel?.length() ?: 0).toLong()).coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
    else 1
  val items = if (kind == MediaKind.CAROUSEL)
    List(minOf(50, total)) { if (carousel == null && it == 0) item(node) else item(carousel?.optJSONObject(it)) } else listOf(item(node))
  val missingCount = total - items.count { it.playable }
  val author = node.obj("user") ?: node.obj("owner")
  return MediaDetailDTO(node.code().orEmpty(), kind, node.str("caption").ifEmpty { node.obj("caption").str("text") }.take(16_384),
    node.number("like_count"), node.number("comment_count"), node.time("taken_at"), items,
    missingCount > 0 || (kind == MediaKind.CAROUSEL && carousel == null), missingCount, author?.id("pk") ?: author?.id("id"))
}

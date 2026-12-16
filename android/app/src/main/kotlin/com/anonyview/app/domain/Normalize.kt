package com.anonyview.app.domain

import org.json.JSONArray
import org.json.JSONObject

/**
 * Port of domain/normalize.ts (post-audit version). Works on org.json trees.
 * Every function is total: malformed shapes degrade to empty/null, never throw.
 */

private fun JSONObject?.str(key: String): String {
  if (this == null) return ""
  val v = opt(key) ?: return ""
  return if (v is String) v else ""
}

private fun JSONObject?.num(key: String): Double? {
  if (this == null || !has(key) || isNull(key)) return null
  return when (val v = opt(key)) {
    is Number -> v.toDouble().takeIf { it.isFinite() }
    is String -> v.trim().toDoubleOrNull()?.takeIf { it.isFinite() }
    else -> null
  }
}

private fun JSONObject?.obj(key: String): JSONObject? {
  if (this == null || !has(key) || isNull(key)) return null
  return optJSONObject(key)
}

private fun JSONObject?.arr(key: String): JSONArray? {
  if (this == null || !has(key) || isNull(key)) return null
  return optJSONArray(key)
}

private fun asUnixSeconds(v: Double?): Long? {
  if (v == null) return null
  val n = v.toLong()
  return if (n > 1_000_000_000_000L) n / 1000 else n
}

private const val MAX_WALK_DEPTH = 64

fun extractPageData(html: String): List<JSONObject> {
  val out = mutableListOf<JSONObject>()
  val scriptRe = Regex("""<script[^>]*type\s*=\s*["']application/json["'][^>]*>(.*?)</script\s*>""", setOf(RegexOption.DOT_MATCHES_ALL, RegexOption.IGNORE_CASE))
  for (match in scriptRe.findAll(html)) {
    val body = match.groupValues.getOrNull(1) ?: continue
    try {
      walkEmbedded(tryParse(body), out)
    } catch (_: Exception) {
      // A malformed script block must not sink the whole page.
    }
  }
  return out
}

private fun tryParse(body: String): Any? =
  try {
    val trimmed = body.trim()
    when {
      trimmed.startsWith("{") -> JSONObject(trimmed)
      trimmed.startsWith("[") -> JSONArray(trimmed)
      else -> null
    }
  } catch (_: Exception) {
    null
  }

private fun walkEmbedded(root: Any?, out: MutableList<JSONObject>) {
  val stack = mutableListOf<Pair<Any?, Int>>(root to 0)
  while (stack.isNotEmpty()) {
    val (node, depth) = stack.removeAt(stack.size - 1)
    if (depth > MAX_WALK_DEPTH) continue
    when (node) {
      is JSONArray -> {
        for (i in node.length() - 1 downTo 0) stack.add(node.opt(i) to depth + 1)
      }
      is JSONObject -> {
        val data = node.obj("__bbox")?.obj("result")?.obj("data")
        if (data != null) out.add(data)
        val keys = node.keys()
        val values = mutableListOf<Any?>()
        while (keys.hasNext()) values.add(node.opt(keys.next()))
        for (i in values.size - 1 downTo 0) stack.add(values[i] to depth + 1)
      }
      else -> Unit
    }
  }
}

/**
 * Merge user blocks for one identity only. Blocks naming a different user are
 * ignored when [expectedUsername] is given; later blocks only fill empty fields.
 */
fun mergeUserBlocks(datas: List<JSONObject>, expectedUsername: String? = null): JSONObject {
  val merged = JSONObject()
  val want = expectedUsername?.lowercase()
  fun apply(u: JSONObject) {
    val name = u.str("username").lowercase()
    if (want != null && name.isNotEmpty() && name != want) return
    val keys = u.keys()
    while (keys.hasNext()) {
      val k = keys.next()
      val v = u.opt(k) ?: continue
      val cur = merged.opt(k)
      val curEmpty = cur == null || cur == JSONObject.NULL || (cur is String && cur.isEmpty())
      val newEmpty = v == JSONObject.NULL || (v is String && v.isEmpty())
      if (merged.opt(k) == null || (curEmpty && !newEmpty)) merged.put(k, v)
    }
  }
  for (d in datas) {
    d.obj("xig_user_by_username")?.let { apply(it) }
    d.obj("node")?.obj("xig_user_by_username")?.let { apply(it) }
  }
  return merged
}

private fun findConnection(datas: List<JSONObject>, user: JSONObject, key: String): JSONObject? {
  user.obj(key)?.let { return it }
  for (d in datas) {
    d.obj("node")?.obj(key)?.let { return it }
    d.obj(key)?.let { return it }
  }
  return null
}

fun toProfile(user: JSONObject): ProfileDTO {
  val highlights = mutableListOf<HighlightDTO>()
  val lox = user.obj("lox_highlights_connection")
  val edges = lox?.arr("edges")
  if (edges != null) {
    for (i in 0 until edges.length()) {
      val node = edges.optJSONObject(i)?.obj("node") ?: continue
      val idNum = node.num("id")
      val id = node.str("id").ifEmpty { idNum?.let { it.toLong().toString() } ?: "" }
      val cover = node.str("cover_media_cropped_thumbnail_url").ifEmpty { node.str("cover_media_thumbnail_url") }
      if (id.isNotEmpty() && cover.isNotEmpty()) {
        highlights.add(HighlightDTO(id, node.str("title").ifEmpty { "Highlight" }, cover))
      }
    }
  }
  val latestReel = user.num("latest_reel_media")
  val privateRaw = if (user.has("is_private") && !user.isNull("is_private")) user.opt("is_private") else null
  val isPrivate = privateRaw == true || privateRaw == 1 || privateRaw == "true"
  return ProfileDTO(
    username = user.str("username"),
    fullName = user.str("full_name"),
    biography = user.str("biography"),
    profilePicUrl = user.str("profile_pic_url_hd").ifEmpty { user.str("profile_pic_url") },
    followers = user.num("follower_count")?.toLong(),
    following = user.num("following_count")?.toLong(),
    mediaCount = user.num("media_count")?.toLong() ?: user.num("all_media_count")?.toLong(),
    isPrivate = isPrivate,
    isVerified = user.opt("is_verified") == true,
    hasStory = latestReel != null && latestReel > 0,
    highlights = highlights,
    pageId = user.str("id").ifEmpty { user.str("pk") },
    userId = user.str("pk").ifEmpty { user.str("id") },
  )
}

private fun mediaKind(node: JSONObject): MediaKind {
  val typename = node.str("__typename")
  val product = node.str("product_type")
  val mediaType = node.num("media_type")?.toInt()
  val carouselCount = node.num("carousel_media_count")?.toInt()
  val carouselArr = node.arr("carousel_media")
  if (
    typename.contains("Carousel") || typename.contains("Sidecar") ||
    (carouselCount != null && carouselCount > 1) ||
    (carouselArr != null && carouselArr.length() > 1)
  ) {
    return MediaKind.CAROUSEL
  }
  if (product == "clips" || product == "reels" || mediaType == 2 || typename.contains("Video")) {
    return if (product == "clips" || product == "reels") MediaKind.REEL else MediaKind.VIDEO
  }
  return MediaKind.IMAGE
}

private fun stpOf(url: String): String =
  Regex("""[?&]stp=([^&]+)""").find(url)?.groupValues?.getOrNull(1) ?: ""

/** Width lives in the `stp` size segment when the field is absent; null means original rendition. */
fun candidateWidth(url: String, explicit: Double?): Int? {
  if (explicit != null && explicit.isFinite()) return explicit.toInt()
  val m = Regex("""(\d{2,5})x\d{2,5}""").find(stpOf(url))
  return m?.groupValues?.getOrNull(1)?.toIntOrNull()
}

private fun isCropVariant(url: String): Boolean = stpOf(url).startsWith("c") && stpOf(url).length > 1 && stpOf(url)[1].isDigit()

private data class Candidate(val url: String, val width: Int?, val height: Int?)

private fun toCandidates(list: JSONArray?): List<Candidate> {
  if (list == null) return emptyList()
  val out = mutableListOf<Candidate>()
  for (i in 0 until list.length()) {
    val c = list.optJSONObject(i) ?: continue
    val url = c.str("url")
    if (url.isEmpty()) continue
    out.add(
      Candidate(
        url = url,
        width = c.num("width")?.toInt() ?: candidateWidth(url, null),
        height = c.num("height")?.toInt(),
      ),
    )
  }
  return out
}

private fun pickLargest(cands: List<Candidate>): Candidate? {
  if (cands.isEmpty()) return null
  fun rank(c: Candidate): Double = c.width?.toDouble() ?: Double.POSITIVE_INFINITY
  return cands.reduce { best, cand ->
    val cw = rank(cand)
    val bw = rank(best)
    if (cw > bw || (cw == bw && isCropVariant(best.url) && !isCropVariant(cand.url))) cand else best
  }
}

private fun deepThumbnail(node: JSONObject): String {
  val direct = node.str("display_uri").ifEmpty { node.str("display_url") }.ifEmpty { node.str("thumbnail_url") }
  if (direct.isNotEmpty()) return direct
  val images = node.obj("image_versions2") ?: return ""
  val cands = toCandidates(images.arr("candidates"))
  val sized = cands.filter { it.width != null }.sortedBy { it.width }
  val pool = sized.ifEmpty { cands }
  return pool.getOrNull(pool.size / 2)?.url ?: ""
}

private val CODE_RE = Regex("^[A-Za-z0-9_-]{1,64}$")

fun toMediaSummary(rawNode: Any?): MediaSummary? {
  val obj = rawNode as? JSONObject ?: return null
  val node = obj.obj("media") ?: obj
  val code = node.str("code").ifEmpty { node.str("shortcode") }
  val thumb = deepThumbnail(node)
  if (!CODE_RE.matches(code) || thumb.isEmpty()) return null
  val kind = mediaKind(node)
  return MediaSummary(
    code = code,
    kind = kind,
    thumbnailUrl = thumb,
    permalink = if (kind == MediaKind.REEL) "https://www.instagram.com/reel/$code/" else "https://www.instagram.com/p/$code/",
    takenAt = asUnixSeconds(node.num("taken_at")),
    likeCount = node.num("like_count")?.toLong(),
    commentCount = node.num("comment_count")?.toLong(),
    carouselCount = node.num("carousel_media_count")?.toLong(),
  )
}

fun toPage(connection: JSONObject?): PageDTO {
  if (connection == null) return PageDTO(emptyList(), null, false, partial = true)
  val edges = connection.arr("edges") ?: return PageDTO(emptyList(), null, false, partial = true)
  val items = mutableListOf<MediaSummary>()
  val limit = minOf(edges.length(), 100)
  for (i in 0 until limit) {
    val edge = edges.optJSONObject(i) ?: continue
    toMediaSummary(edge.optJSONObject("node"))?.let { items.add(it) }
  }
  val pageInfo = connection.obj("page_info")
  val cursorRaw = pageInfo?.str("end_cursor") ?: ""
  val endCursor = cursorRaw.ifEmpty { null }
  val hasNext = pageInfo?.opt("has_next_page") == true && endCursor != null
  return PageDTO(items, endCursor, hasNext, partial = false)
}

fun timelineConnection(datas: List<JSONObject>, user: JSONObject): JSONObject? =
  findConnection(datas, user, "polaris_ordered_timeline_connection")

private fun imageItem(node: JSONObject): MediaItemDTO? {
  val cand = node.obj("image_versions2")?.let { pickLargest(toCandidates(it.arr("candidates"))) }
  if (cand != null) return MediaItemDTO("image", cand.url, cand.width, cand.height)
  val direct = node.str("display_uri").ifEmpty { node.str("display_url") }
  if (direct.isNotEmpty()) return MediaItemDTO("image", direct, null, null)
  return null
}

private fun videoItem(node: JSONObject): MediaItemDTO? {
  val cand = pickLargest(toCandidates(node.arr("video_versions")))
  if (cand != null) return MediaItemDTO("video", cand.url, cand.width, cand.height)
  val direct = node.str("video_url")
  if (direct.isNotEmpty()) return MediaItemDTO("video", direct, null, null)
  return null
}

/** Normalise items from the mobile reels_media payload. Never throws. */
fun iphoneStoryItems(payload: Any?, reelId: String): List<StoryItemDTO> {
  val root = payload as? JSONObject ?: return emptyList()
  val reel = root.obj("reels")?.obj(reelId) ?: return emptyList()
  val items = reel.arr("items") ?: return emptyList()
  val out = mutableListOf<StoryItemDTO>()
  val limit = minOf(items.length(), 100)
  for (i in 0 until limit) {
    val raw = items.optJSONObject(i) ?: continue
    val mt = raw.num("media_type")?.toInt()
    val best = if (mt == 1) (imageItem(raw) ?: videoItem(raw)) else (videoItem(raw) ?: imageItem(raw))
    if (best != null) out.add(StoryItemDTO(best.type, best.url, asUnixSeconds(raw.num("taken_at"))))
  }
  return out
}

fun findMediaObject(datas: List<JSONObject>): JSONObject? = findMediaObject(datas, null)

fun findMediaObject(datas: List<JSONObject>, expectedCode: String?): JSONObject? {
  fun isMedia(o: JSONObject): Boolean =
    o.str("code").isNotEmpty() &&
      (o.has("__typename") || o.has("media_type")) &&
      (o.has("display_uri") || o.has("image_versions2") || o.has("carousel_media"))

  var firstMatch: JSONObject? = null
  fun visit(o: Any?, depth: Int): JSONObject? {
    if (depth > 32) return null
    return when (o) {
      is JSONArray -> {
        for (i in 0 until o.length()) {
          val found = visit(o.opt(i), depth + 1)
          if (found != null) return found
        }
        null
      }
      is JSONObject -> {
        if (isMedia(o)) {
          if (expectedCode != null && (o.str("code") == expectedCode || o.str("shortcode") == expectedCode)) return o
          if (firstMatch == null) firstMatch = o
          if (expectedCode == null) return o
        }
        val keys = o.keys()
        while (keys.hasNext()) {
          val found = visit(o.opt(keys.next()), depth + 1)
          if (found != null) return found
        }
        null
      }
      else -> null
    }
  }
  for (d in datas) {
    val found = visit(d, 0)
    if (found != null) return found
  }
  return if (expectedCode == null) firstMatch else null
}

fun toMediaDetail(node: JSONObject): MediaDetailDTO {
  val kind = mediaKind(node)
  val items = mutableListOf<MediaItemDTO>()
  val carousel = node.arr("carousel_media")
  if (carousel != null) {
    val limit = minOf(carousel.length(), 50)
    for (i in 0 until limit) {
      val child = carousel.optJSONObject(i) ?: continue
      val item = videoItem(child) ?: imageItem(child)
      if (item != null) items.add(item)
    }
  }
  if (items.isEmpty()) {
    val single = videoItem(node) ?: imageItem(node)
    if (single != null) items.add(single)
  }
  val captionRaw = node.opt("caption")
  val caption =
    when (captionRaw) {
      is String -> captionRaw
      is JSONObject -> captionRaw.str("text")
      else -> ""
    }
  return MediaDetailDTO(
    code = node.str("code").ifEmpty { node.str("shortcode") },
    kind = kind,
    caption = caption,
    likeCount = node.num("like_count")?.toLong(),
    commentCount = node.num("comment_count")?.toLong(),
    takenAt = asUnixSeconds(node.num("taken_at")),
    items = items,
  )
}

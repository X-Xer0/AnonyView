package com.anonyview.app.data

import com.anonyview.app.domain.HighlightDTO
import com.anonyview.app.domain.MediaDetailDTO
import com.anonyview.app.domain.MediaItemDTO
import com.anonyview.app.domain.MediaKind
import com.anonyview.app.domain.MediaSummary
import com.anonyview.app.domain.PageDTO
import com.anonyview.app.domain.ProfileDTO
import com.anonyview.app.domain.StoryItemDTO
import org.json.JSONArray
import org.json.JSONObject

/** Manual DTO <-> JSON mapping for the disk cache (org.json, no serialization lib). */

private fun JSONObject.putLong(key: String, v: Long?) {
  if (v == null) put(key, JSONObject.NULL) else put(key, v)
}

private fun JSONObject?.long(key: String): Long? {
  if (this == null || !has(key) || isNull(key)) return null
  return optLong(key).takeIf { has(key) }
}

private fun JSONObject?.intOrNull(key: String): Int? {
  if (this == null || !has(key) || isNull(key)) return null
  return optInt(key)
}

private fun JSONObject?.s(key: String): String = this?.optString(key, "") ?: ""

fun ProfileDTO.toJson(): JSONObject {
  val o = JSONObject()
  o.put("username", username)
  o.put("fullName", fullName)
  o.put("biography", biography)
  o.put("profilePicUrl", profilePicUrl)
  o.putLong("followers", followers)
  o.putLong("following", following)
  o.putLong("mediaCount", mediaCount)
  o.put("isPrivate", isPrivate)
  o.put("isVerified", isVerified)
  o.put("hasStory", hasStory)
  val hl = JSONArray()
  highlights.forEach {
    hl.put(JSONObject().apply { put("id", it.id); put("title", it.title); put("coverUrl", it.coverUrl) })
  }
  o.put("highlights", hl)
  o.put("pageId", pageId)
  o.put("userId", userId)
  return o
}

fun profileFromJson(o: JSONObject?): ProfileDTO? {
  if (o == null) return null
  val highlights = mutableListOf<HighlightDTO>()
  val arr = o.optJSONArray("highlights")
  if (arr != null) {
    for (i in 0 until arr.length()) {
      val h = arr.optJSONObject(i) ?: continue
      highlights.add(HighlightDTO(h.s("id"), h.s("title"), h.s("coverUrl")))
    }
  }
  return ProfileDTO(
    username = o.s("username"),
    fullName = o.s("fullName"),
    biography = o.s("biography"),
    profilePicUrl = o.s("profilePicUrl"),
    followers = o.long("followers"),
    following = o.long("following"),
    mediaCount = o.long("mediaCount"),
    isPrivate = o.optBoolean("isPrivate"),
    isVerified = o.optBoolean("isVerified"),
    hasStory = o.optBoolean("hasStory"),
    highlights = highlights,
    pageId = o.s("pageId"),
    userId = o.s("userId"),
  )
}

fun MediaSummary.toJson(): JSONObject {
  val o = JSONObject()
  o.put("code", code)
  o.put("kind", kind.name)
  o.put("thumbnailUrl", thumbnailUrl)
  o.put("permalink", permalink)
  o.putLong("takenAt", takenAt)
  o.putLong("likeCount", likeCount)
  o.putLong("commentCount", commentCount)
  o.putLong("carouselCount", carouselCount)
  return o
}

fun mediaSummaryFromJson(o: JSONObject?): MediaSummary? {
  if (o == null) return null
  val kind = runCatching { MediaKind.valueOf(o.s("kind")) }.getOrDefault(MediaKind.IMAGE)
  return MediaSummary(o.s("code"), kind, o.s("thumbnailUrl"), o.s("permalink"), o.long("takenAt"), o.long("likeCount"), o.long("commentCount"), o.long("carouselCount"))
}

fun PageDTO.toJson(): JSONObject {
  val o = JSONObject()
  val arr = JSONArray()
  items.forEach { arr.put(it.toJson()) }
  o.put("items", arr)
  o.put("endCursor", endCursor ?: JSONObject.NULL)
  o.put("hasNextPage", hasNextPage)
  o.put("partial", partial)
  return o
}

fun pageFromJson(o: JSONObject?): PageDTO? {
  if (o == null) return null
  val items = mutableListOf<MediaSummary>()
  val arr = o.optJSONArray("items")
  if (arr != null) {
    for (i in 0 until arr.length()) mediaSummaryFromJson(arr.optJSONObject(i))?.let { items.add(it) }
  }
  val cursor = if (o.has("endCursor") && !o.isNull("endCursor")) o.optString("endCursor") else null
  return PageDTO(items, cursor, o.optBoolean("hasNextPage"), o.optBoolean("partial"))
}

fun MediaItemDTO.toJson(): JSONObject =
  JSONObject().apply {
    put("type", type)
    put("url", url)
    put("width", width ?: JSONObject.NULL)
    put("height", height ?: JSONObject.NULL)
  }

fun MediaDetailDTO.toJson(): JSONObject {
  val o = JSONObject()
  o.put("code", code)
  o.put("kind", kind.name)
  o.put("caption", caption)
  o.putLong("likeCount", likeCount)
  o.putLong("commentCount", commentCount)
  o.putLong("takenAt", takenAt)
  val arr = JSONArray()
  items.forEach { arr.put(it.toJson()) }
  o.put("items", arr)
  return o
}

fun mediaDetailFromJson(o: JSONObject?): MediaDetailDTO? {
  if (o == null) return null
  val kind = runCatching { MediaKind.valueOf(o.s("kind")) }.getOrDefault(MediaKind.IMAGE)
  val items = mutableListOf<MediaItemDTO>()
  val arr = o.optJSONArray("items")
  if (arr != null) {
    for (i in 0 until arr.length()) {
      val it = arr.optJSONObject(i) ?: continue
      items.add(MediaItemDTO(it.s("type"), it.s("url"), it.intOrNull("width"), it.intOrNull("height")))
    }
  }
  return MediaDetailDTO(o.s("code"), kind, o.s("caption"), o.long("likeCount"), o.long("commentCount"), o.long("takenAt"), items)
}

fun StoryItemDTO.toJson(): JSONObject =
  JSONObject().apply {
    put("type", type)
    put("url", url)
    putLong("takenAt", takenAt)
  }

fun storyItemsToJson(items: List<StoryItemDTO>): JSONArray {
  val arr = JSONArray()
  items.forEach { arr.put(it.toJson()) }
  return arr
}

fun storyItemsFromJson(arr: JSONArray?): List<StoryItemDTO> {
  if (arr == null) return emptyList()
  val out = mutableListOf<StoryItemDTO>()
  for (i in 0 until arr.length()) {
    val o = arr.optJSONObject(i) ?: continue
    out.add(StoryItemDTO(o.s("type"), o.s("url"), o.long("takenAt")))
  }
  return out
}

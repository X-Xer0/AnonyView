package com.anonyview.app.data

import com.anonyview.app.domain.*
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

// Cache v3 is closed over complete records. Failed validation is always a miss.
private fun JSONObject.string(key: String): String = (opt(key) as? String) ?: error("string")
private fun JSONObject.flag(key: String): Boolean = (opt(key) as? Boolean) ?: error("flag")
private fun JSONObject.url(key: String, optional: Boolean = true) =
  string(key).also { require((optional && it.isEmpty()) || validMediaUrl(it)) }
private fun JSONObject.id(key: String, min: Int = 1) = decimalId(string(key), min) ?: error("identifier")
private fun JSONObject.count(key: String, max: Long = MAX_EXACT): Long? {
  require(has(key))
  if (isNull(key)) return null
  val v = opt(key)
  require(v is Int || v is Long)
  return (v as Number).toLong().also { require(it in 0..max) }
}
private fun JSONObject.date() = count("takenAt", LAST_DATE)?.also { require(it >= FIRST_DATE) }
private fun JSONObject.putNullable(key: String, value: Any?) = put(key, value ?: JSONObject.NULL)
private fun <T> JSONObject.array(field: String, limit: Int, convert: (JSONObject) -> T): List<T> {
  val array = getJSONArray(field)
  require(array.length() <= limit)
  return List(array.length()) { convert(array.getJSONObject(it)) }
}
private fun <T> List<T>.encoded(encode: (T) -> JSONObject) = JSONArray().also { out -> forEach { out.put(encode(it)) } }

internal inline fun <T> decode(read: () -> T): T? =
  try { read() }
  catch (_: IllegalArgumentException) { null }
  catch (_: IllegalStateException) { null }
  catch (_: JSONException) { null }
  catch (_: InputError) { null }

fun ProfileDTO.toJson(): JSONObject = JSONObject()
  .put("username", username).put("fullName", fullName).put("biography", biography).put("profilePicUrl", profilePicUrl)
  .putNullable("followers", followers).putNullable("following", following).putNullable("mediaCount", mediaCount)
  .put("visibility", visibility.name).put("isVerified", isVerified).putNullable("latestStory", latestStory)
  .put("highlightsPartial", highlightsPartial).put("pageId", pageId).put("userId", userId)
  .put("highlights", highlights.encoded { JSONObject().put("id", it.id).put("title", it.title).put("coverUrl", it.coverUrl) })

fun profileFromJson(o: JSONObject, username: String, now: Long): ProfileDTO? = decode {
  require(o.string("username") == username && assertValidUsername(username) == username)
  val visibility = Visibility.valueOf(o.string("visibility"))
  require(visibility != Visibility.UNKNOWN)
  val latest = o.count("latestStory", LAST_DATE)
  val highlights = o.array("highlights", 100) {
    HighlightDTO(it.id("id", 5), it.string("title"), it.url("coverUrl"))
  }
  require(highlights.distinctBy { it.id }.size == highlights.size)
  require(visibility == Visibility.PUBLIC || highlights.isEmpty())
  ProfileDTO(username, o.string("fullName"), o.string("biography"), o.url("profilePicUrl"),
    o.count("followers"), o.count("following"), o.count("mediaCount"), visibility, o.flag("isVerified"),
    storyHint(visibility, latest, now), highlights, o.id("pageId"), o.id("userId"), o.flag("highlightsPartial"), latest)
}

fun PageDTO.toJson(): JSONObject = JSONObject()
  .putNullable("cursor", endCursor).put("continuation", continuation.name).put("partial", partial)
  .put("items", items.encoded {
    JSONObject().put("code", it.code).put("kind", it.kind.name).put("thumbnailUrl", it.thumbnailUrl)
      .putNullable("takenAt", it.takenAt).putNullable("likeCount", it.likeCount).putNullable("commentCount", it.commentCount)
      .putNullable("carouselCount", it.carouselCount)
  })

fun pageFromJson(o: JSONObject): PageDTO? = decode {
  require(!o.flag("partial") && o.has("cursor"))
  val items = o.array("items", 100) {
    val kind = MediaKind.valueOf(it.string("kind"))
    val code = parseCode(it.string("code"))
    MediaSummary(code, kind, it.url("thumbnailUrl", false), permalink(kind, code), it.date(),
      it.count("likeCount"), it.count("commentCount"), it.count("carouselCount"))
  }
  require(items.distinctBy { it.code }.size == items.size)
  val cursor = if (o.isNull("cursor")) null else o.string("cursor").also { require(validCursor(it)) }
  PageDTO(items, cursor, Continuation.valueOf(o.string("continuation")), false)
}

private fun JSONObject.type() = string("type").also { require(it == "image" || it == "video") }
private fun JSONObject.dimension(field: String) = count(field, 16384)?.toInt()?.also { require(it > 0) }

fun MediaDetailDTO.toJson(): JSONObject = JSONObject()
  .put("code", code).put("kind", kind.name).put("caption", caption).putNullable("ownerId", ownerId)
  .putNullable("takenAt", takenAt).putNullable("likeCount", likeCount).putNullable("commentCount", commentCount)
  .put("partial", partial).put("items", items.encoded {
    JSONObject().put("type", it.type).put("url", it.url).put("poster", it.poster)
      .putNullable("width", it.width).putNullable("height", it.height)
  })

fun mediaDetailFromJson(o: JSONObject, code: String): MediaDetailDTO? = decode {
  require(!o.flag("partial") && parseCode(o.string("code")) == code && o.has("ownerId"))
  val items = o.array("items", 50) {
    MediaItemDTO(it.type(), it.url("url", false), it.dimension("width"), it.dimension("height"), it.url("poster"))
  }
  require(items.isNotEmpty())
  val owner = if (o.isNull("ownerId")) null else o.id("ownerId")
  MediaDetailDTO(code, MediaKind.valueOf(o.string("kind")), o.string("caption"), o.count("likeCount"),
    o.count("commentCount"), o.date(), items, ownerId = owner)
}

fun StoryCollection.toJson(): JSONObject = JSONObject().put("status", status.name).put("partial", partial)
  .put("items", items.encoded {
    JSONObject().put("type", it.type).put("url", it.url).put("poster", it.poster).putNullable("takenAt", it.takenAt)
  })

fun storiesFromJson(o: JSONObject): StoryCollection? = decode {
  require(!o.flag("partial"))
  val items = o.array("items", 100) { StoryItemDTO(it.type(), it.url("url", false), it.date(), it.url("poster")) }
  val status = Availability.valueOf(o.string("status"))
  require(status == if (items.isEmpty()) Availability.EMPTY else Availability.AVAILABLE)
  StoryCollection(status, items)
}

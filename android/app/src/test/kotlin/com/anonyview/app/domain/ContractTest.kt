package com.anonyview.app.domain

import com.anonyview.app.data.*
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File

class ContractTest {
  private val contract = JSONObject(File("../../tests/fixtures/contract-v1.json").readText())
  private val now = contract.getLong("now")
  private fun JSONArray.strings() = List(length()) { getString(it) }
  private fun cases(group: String, verify: (JSONObject) -> Unit) {
    require(contract.getInt("version") == 1)
    val array = contract.getJSONArray(group)
    assertTrue(array.length() > 0)
    repeat(array.length()) { verify(array.getJSONObject(it)) }
  }

  @Test fun inputGrammar() = cases("inputs") {
    val expected = when (it.getString("kind")) {
      "post" -> ParsedInput.Post(it.getString("value"))
      "reel" -> ParsedInput.Reel(it.getString("value"))
      "profile" -> ParsedInput.Profile(it.getString("value"))
      "invalid" -> null
      else -> error("Unknown fixture")
    }
    val parsed = try { parseInput(it.getString("raw")) } catch (_: InputError) { null }
    assertEquals(it.toString(), expected, parsed)
  }

  @Test fun profileCases() = cases("profiles") {
    val profile = toProfile(it.getJSONObject("raw"), now)
    assertEquals(it.getString("visibility"), profile.visibility.name.lowercase())
    assertEquals(it.getString("userId"), profile.userId)
    assertEquals(it.getString("pageId"), profile.pageId)
    assertEquals(it.getString("storyStatus"), profile.storyStatus.name.lowercase())
    assertEquals(it.getJSONArray("highlightIds").strings(), profile.highlights.map { h -> h.id })
    val decoded = profileFromJson(profile.toJson(), profile.username, now)
    if (profile.visibility == Visibility.UNKNOWN) assertNull(decoded) else assertEquals(profile, decoded)
  }

  @Test fun pageCases() = cases("pages") {
    val page = toPage(it.getJSONObject("raw"))
    assertEquals(it.getJSONArray("codes").strings(), page.items.map { p -> p.code })
    assertEquals(it.getBoolean("partial"), page.partial)
    assertEquals(it.getString("continuation"), page.continuation.name.lowercase())
    assertEquals(if (it.isNull("cursor")) null else it.getString("cursor"), page.endCursor)
    assertEquals(if (page.partial) null else page, pageFromJson(page.toJson()))
  }

  @Test fun storyCases() = cases("stories") {
    val collection = storyCollection(it.getJSONObject("raw"), it.getString("reelId"))
    assertEquals(it.getString("status"), collection.status.name.lowercase())
    val valid = collection.status in listOf(Availability.EMPTY, Availability.AVAILABLE) && !collection.partial
    assertEquals(if (valid) collection else null, storiesFromJson(collection.toJson()))
  }

  @Test fun detailCases() = cases("posts") {
    val code = it.getString("code")
    val node = requireNotNull(findMediaObject(listOf(it.getJSONObject("raw")), code))
    val detail = toMediaDetail(node)
    assertEquals(it.getJSONArray("types").strings(), detail.items.map { media -> media.type })
    assertEquals(it.getBoolean("partial"), detail.partial)
    assertEquals(if (detail.partial) null else detail, mediaDetailFromJson(detail.toJson(), code))
  }

  @Test fun mixedOwnersPrivacyAndExactIdentifiers() {
    fun user(json: String) = JSONObject().put("xig_user_by_username", JSONObject(json))
    val a = user("""{"username":"a","id":"1","is_private":false,"lox_highlights_connection":{}}""")
    val b = user("""{"username":"b","id":"2","is_private":false}""").put("polaris_ordered_timeline_connection", JSONObject())
    val richer = user("""{"id":"1","lox_highlights_connection":{"edges":[{"node":{"id":"12345"}}]}}""")
    val wrong = user("""{"id":"2","is_private":true,"biography":"unexpected"}""")
    for (batch in listOf(listOf(a,b,richer,wrong), listOf(wrong,richer,b,a))) {
      val merged = mergeUserBlocks(batch, "a")
      val profile = toProfile(merged, now)
      assertEquals("", profile.biography)
      assertEquals(Visibility.PUBLIC, profile.visibility)
      assertEquals(listOf("12345"), profile.highlights.map { it.id })
      assertNull(timelineConnection(batch, merged))
      val denied = mergeUserBlocks(batch + user("""{"id":"1","is_private":1}"""), "a")
      assertEquals(Visibility.PRIVATE, toProfile(denied, now).visibility)
      assertTrue(toProfile(denied, now).highlights.isEmpty())
    }
    assertNull(decimalId(17900000000000001L))
    assertEquals("17900000000000001", decimalId("17900000000000001"))
    assertNull(decimalId("00000"))
  }

  @Test fun carouselCompletenessAndBounds() {
    val thin = JSONObject("""{"code":"post","display_uri":"https://cdninstagram.com/cover"}""")
    val wrong = JSONObject(thin.toString()).put("shortcode", "wrong")
    assertNull(findMediaObject(listOf(wrong), "post"))
    val rich = JSONObject(thin.toString()).put("carousel_media", JSONArray().put(thin).put(JSONObject()).put(thin))
    val post = toMediaDetail(requireNotNull(findMediaObject(listOf(thin, rich), "post")))
    assertEquals(listOf("image","missing","image"), post.items.map { it.type })
    assertEquals(1, post.missing)
    val many = JSONArray()
    repeat(101) { many.put(JSONObject().put("node", thin)) }
    val page = toPage(JSONObject().put("edges", many).put("page_info", JSONObject().put("has_next_page", false)))
    assertTrue(page.partial)
    assertEquals(Continuation.UNKNOWN, page.continuation)
    assertNull(boundedObject("[".repeat(256) + "]".repeat(256)))
    assertNull(candidateWidth("https://cdninstagram.com/a", -1.0))
    assertNull(toMediaSummary(thin.put("like_count", -1))?.likeCount)
    assertFalse(assertThrows(InputError::class.java) { parseInput("MARKER" + "a".repeat(2048)) }.message!!.contains("MARKER"))
  }
}

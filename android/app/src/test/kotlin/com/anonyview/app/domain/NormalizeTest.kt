package com.anonyview.app.domain

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class NormalizeTest {
  private val timelineNode =
    JSONObject(
      """{"__typename":"XIGPolarisImageMedia","code":"ABC123","display_uri":"https://scontent.cdninstagram.com/x.jpg","media_type":1,"product_type":"feed","like_count":7,"comment_count":2,"taken_at":1760000000}""",
    )
  private val reelNode =
    JSONObject(
      """{"__typename":"XIGPolarisVideoMedia","code":"REEL1","display_uri":"https://scontent.cdninstagram.com/y.jpg","media_type":2,"product_type":"clips","video_versions":[{"url":"https://scontent.cdninstagram.com/small.mp4","width":360,"height":640},{"url":"https://scontent.cdninstagram.com/big.mp4","width":1080,"height":1920}]}""",
    )
  private val userBlock =
    JSONObject(
      """{"xig_user_by_username":{"id":"528817151","pk":"528817151","username":"nasa","full_name":"NASA","biography":"Space agency","profile_pic_url":"https://scontent.cdninstagram.com/avatar.jpg","follower_count":1000,"following_count":10,"media_count":500,"is_private":false,"is_verified":true,"latest_reel_media":1796837765,"lox_highlights_connection":{"edges":[{"node":{"id":"1790001","title":"Trips","cover_media_cropped_thumbnail_url":"https://scontent.cdninstagram.com/cover.jpg","__typename":"XIGHighlightReel"}}]}}}""",
    )

  private fun bbox(data: JSONObject): String {
    val payload = JSONObject().put("__bbox", JSONObject().put("result", JSONObject().put("data", data)))
    return """<html><head><script type="application/json" data-sjs="1">${payload}</script></head></html>"""
  }

  @Test fun extractAndMerge() {
    val datas = extractPageData(bbox(userBlock))
    assertEquals(1, datas.size)
    assertEquals("nasa", mergeUserBlocks(datas)["username"])
    assertEquals("nasa", mergeUserBlocks(datas, "nasa")["username"])
  }

  @Test fun singleQuotedScriptsExtract() {
    val payload = JSONObject().put("__bbox", JSONObject().put("result", JSONObject().put("data", userBlock)))
    val html = "<script type='application/json'>$payload</script>"
    assertEquals(1, extractPageData(html).size)
  }

  @Test fun malformedScriptsIgnored() {
    assertTrue(extractPageData("""<script type="application/json">{not json</script>""").isEmpty())
  }

  @Test fun profileMapping() {
    val profile = toProfile(mergeUserBlocks(listOf(userBlock), "nasa"), 1796837770000L)
    assertEquals("nasa", profile.username)
    assertEquals(1000L, profile.followers)
    assertTrue(profile.hasStory)
    assertEquals(1, profile.highlights.size)
    assertEquals("1790001", profile.highlights[0].id)
    assertEquals("528817151", profile.pageId)
  }

  @Test fun pkOnlyFallbacksAndNumericStrings() {
    val profile =
      toProfile(
        JSONObject(
          """{"pk":"123","username":"someone","follower_count":"4500","is_private":1,"profile_pic_url":"https://scontent.cdninstagram.com/sd.jpg","profile_pic_url_hd":"https://scontent.cdninstagram.com/hd.jpg"}""",
        ),
        1796837770000L,
      )
    assertEquals("123", profile.pageId)
    assertEquals(4500L, profile.followers)
    assertTrue(profile.isPrivate)
    assertTrue(profile.profilePicUrl.endsWith("hd.jpg"))
  }

  @Test fun pageMappingAndReelPermalink() {
    val conn =
      JSONObject()
        .put("edges", JSONArray().put(JSONObject().put("node", timelineNode)).put(JSONObject().put("node", reelNode)).put(JSONObject().put("node", JSONObject().put("code", "NOPE"))))
        .put("page_info", JSONObject().put("end_cursor", "CURSOR1").put("has_next_page", true))
    val page = toPage(conn)
    assertEquals(3, page.items.size)
    assertTrue(page.partial)
    assertEquals(MediaKind.IMAGE, page.items[0].kind)
    assertEquals(MediaKind.REEL, page.items[1].kind)
    assertEquals("CURSOR1", page.endCursor)
    assertEquals("https://www.instagram.com/reel/REEL1/", page.items[1].permalink)
  }

  @Test fun malformedConnectionIsPartial() {
    assertTrue(toPage(JSONObject()).partial)
    assertTrue(toPage(null).partial)
  }

  @Test fun mediaDetailPicksLargestVideo() {
    val detail = toMediaDetail(reelNode)
    assertEquals(MediaKind.REEL, detail.kind)
    assertEquals("https://scontent.cdninstagram.com/big.mp4", detail.items[0].url)
  }

  @Test fun originalRenditionWinsOverSized() {
    fun cdn(stp: String) = "https://scontent.cdninstagram.com/x.jpg?stp=$stp&_nc_cat=1"
    val node =
      JSONObject(
        """{"__typename":"XIGPolarisImageMedia","code":"IMG1","media_type":1,"image_versions2":{"candidates":[{"url":"${cdn("dst-jpg_e35_tt6")}"},{"url":"${cdn("dst-jpg_e35_s1080x1080_tt6")}"},{"url":"${cdn("dst-jpg_e35_s150x150_tt6")}"}]}}""",
      )
    val detail = toMediaDetail(node)
    assertEquals(cdn("dst-jpg_e35_tt6"), detail.items[0].url)
    assertEquals(null, candidateWidth(cdn("dst-jpg_e35_tt6"), null))
    assertEquals(1080, candidateWidth(cdn("dst-jpg_e35_s1080x1080_tt6"), null))
  }

  @Test fun cropVariantLosesTieBreak() {
    fun cdn(stp: String) = "https://scontent.cdninstagram.com/x.jpg?stp=$stp&_nc_cat=1"
    val node =
      JSONObject(
        """{"__typename":"XIGPolarisImageMedia","code":"IMG2","media_type":1,"image_versions2":{"candidates":[{"url":"${cdn("dst-jpg_e35_s320x320_tt6")}"},{"url":"${cdn("c0.138.1074.1074a_dst-jpg_e35_s1080x1080_tt6")}"},{"url":"${cdn("dst-jpg_e35_s1080x1080_tt6")}"}]}}""",
      )
    assertEquals(cdn("dst-jpg_e35_s1080x1080_tt6"), toMediaDetail(node).items[0].url)
  }

  @Test fun findMediaObjectPrefersExactCodeAndDeepNesting() {
    val wrong = JSONObject(reelNode.toString()).put("code", "WRONG1")
    var deep: Any = reelNode
    repeat(12) { deep = JSONObject().put("layer", JSONArray().put(deep)) }
    val datas = listOf(JSONObject().put("wrong", wrong), JSONObject().put("deep", deep))
    assertEquals("REEL1", findMediaObject(datas, "REEL1")?.optString("code"))
    assertEquals(null, findMediaObject(datas, "MISSING99"))
  }

  @Test fun millisecondTimestampsNormalizeToSeconds() {
    val node = JSONObject(timelineNode.toString()).put("taken_at", 1760000000000L)
    assertEquals(1760000000L, toMediaDetail(node).takenAt)
  }

  @Test fun mergeIgnoresOtherUsers() {
    val victim = JSONObject("""{"xig_user_by_username":{"id":"1","pk":"1","username":"victim","follower_count":5}}""")
    val other = JSONObject("""{"xig_user_by_username":{"id":"2","pk":"2","username":"other","is_private":true}}""")
    val merged = mergeUserBlocks(listOf(victim, other), "victim")
    assertEquals("victim", merged.optString("username"))
    assertEquals("1", merged.optString("id"))
  }

  @Test fun iphoneStoryItemsRespectMediaType() {
    val payload =
      JSONObject(
        """{"reels":{"highlight:42":{"items":[{"pk":"1","media_type":2,"taken_at":1760000000,"image_versions2":{"candidates":[{"url":"https://scontent.cdninstagram.com/p.jpg","width":640,"height":1136}]},"video_versions":[{"url":"https://scontent.cdninstagram.com/v.mp4","width":720,"height":1280}]},{"pk":"2","media_type":1,"taken_at":1760000100,"image_versions2":{"candidates":[{"url":"https://scontent.cdninstagram.com/i.jpg","width":1080,"height":1920}]}}]}}}""",
      )
    val items = storyCollection(payload, "highlight:42").items
    assertEquals(2, items.size)
    assertEquals("video", items[0].type)
    assertEquals("image", items[1].type)
  }

  @Test fun noCrashOnMutatedShapes() {
    val seeds = listOf(timelineNode, reelNode, userBlock, JSONObject(), JSONObject("""{"a":[null]}"""))
    for (s in seeds) {
      toMediaDetail(s)
      toProfile(s, 1796837770000L)
      toPage(s)
      extractPageData("""<script type="application/json">${s}</script>""")
    }
  }
}

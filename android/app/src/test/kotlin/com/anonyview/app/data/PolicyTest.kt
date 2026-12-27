package com.anonyview.app.data

import com.anonyview.app.domain.*
import com.anonyview.app.ui.*
import okhttp3.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import org.json.JSONObject
import org.junit.*
import org.junit.Assert.*
import org.junit.rules.TemporaryFolder
import java.io.IOException
import java.util.concurrent.Executors

class PolicyTest {
  @get:Rule val folder = TemporaryFolder()

  @Test fun atomicFailureRetainsOldRecordAndConcurrentReadersSeeNoTornData() {
    val dir = folder.newFolder()
    val store = FileCache(dir)
    val key = "same"
    val first = JSONObject().put("id", 1)
    store.put(key, first)
    val failed = FileCache(dir, replace = { _, _ -> throw IOException("atomic move failed") })
    assertFalse(failed.put(key, JSONObject().put("id", 2)))
    assertEquals(1, failed.get(key)?.data?.getInt("id"))
    assertEquals(listOf("json"), dir.listFiles()!!.map { it.extension })
    val pool = Executors.newFixedThreadPool(3)
    try {
      val writer = pool.submit { repeat(32) { store.put(key, JSONObject().put("id", it)) } }
      val readers = List(2) { pool.submit {
        val independent = FileCache(dir)
        repeat(100) { assertTrue(requireNotNull(independent.get(key)).data.getInt("id") in 0..31) }
      } }
      writer.get()
      readers.forEach { it.get() }
    } finally { pool.shutdownNow() }
  }

  @Test fun invalidPayloadVersionAndTimeAreMisses() {
    val dir = folder.newFolder()
    var time = System.currentTimeMillis()
    val cache = FileCache(dir, { time })
    val key = "profile:sample"
    val profile = toProfile(JSONObject("""{"username":"sample","id":"42","is_private":false}"""), time)
    val data = profile.toJson()
    cache.put(key, data)
    assertEquals(profile, profileFromJson(cache.get(key)!!.data, "sample", time))
    assertNull(profileFromJson(data, "other", time))
    data.remove("visibility")
    assertNull(profileFromJson(data, "sample", time))
    val file = dir.listFiles()!!.single()
    file.writeText(JSONObject(file.readText()).put("v", 999).toString())
    assertNull(cache.get(key))
    cache.put(key, profile.toJson())
    time += TtlMs.STALE_MAX
    assertNull(cache.get(key))
    val page = toPage(JSONObject("""{"edges":[],"page_info":{"has_next_page":false}}""")).toJson()
    assertNull(pageFromJson(page.put("cursor","oops")))
  }

  @Test fun exactThrottleDeadlineAndStructuredErrors() {
    assertEquals(600_000L, retryAfterMs("600", 0))
    assertEquals(600_000L, retryAfterMs("Thu, 1 Jan 1970 00:10:00 GMT", 0))
    assertNull(retryAfterMs("-1", 0))
    assertNull(retryAfterMs("no", 0))
    assertEquals(Long.MAX_VALUE, retryAfterMs(Long.MAX_VALUE.toString(), 0))
    assertEquals(Long.MAX_VALUE, retryAfterMs("9".repeat(2048), 0))
    assertEquals(UpstreamErrorCode.BAD_RESPONSE,
      payloadError(JSONObject("""{"data":{"node":{}},"errors":[{"message":"separate"}]}""")))
    assertEquals(UpstreamErrorCode.RATE_LIMITED,
      payloadError(JSONObject("""{"data":{"node":{}},"errors":[{"extensions":{"code":"RATE_LIMITED"}}]}""")))
  }

  @Test fun credentialsOriginAndAnonymousCookieFiltering() {
    val origin = "https://www.instagram.com/".toHttpUrl()
    val headers = Headers.headersOf("Set-Cookie", "other=secret; Secure", "Set-Cookie", "csrftoken=fake; Secure; Path=/")
    assertEquals("fake", anonymousCookie(headers, origin, System.currentTimeMillis())?.value)
    val erased = headers.newBuilder().add("Set-Cookie", "csrftoken=x; Max-Age=0; Path=/").build()
    assertNull(anonymousCookie(erased, origin, System.currentTimeMillis()))
    assertNull(anonymousCookie(headers, "https://example.com".toHttpUrl(), 1))
    assertNull(anonymousCookie(headers, "http://www.instagram.com/".toHttpUrl(), 1))
    assertNull(anonymousCookie(headers, "https://www.instagram.com:444/".toHttpUrl(), 1))
    assertEquals("instagram.com", redirect(origin, "https://instagram.com/home/").host)
    for (target in listOf("http://www.instagram.com/", "https://www.instagram.com:444/", "//example.com/",
      "https://user@instagram.com/", "/accounts/login/")) {
      assertThrows(UpstreamException::class.java) { redirect(origin, target) }
    }
  }

  @Test fun bothMediaLoadersRejectUntrustedInitialAndRedirectDestinations() {
    for (url in listOf("https://cdninstagram.com.example/", "file:///x", "https://user@fbcdn.net/",
      "http://cdninstagram.com/", "https://fbcdn.net:8443/", "https://evilfbcdn.net")) assertFalse(validMediaUrl(url))
    assertTrue(validMediaUrl("https://scontent.cdninstagram.com/a.jpg?x=1"))
    val visited = mutableListOf<String>()
    val client = mediaClient { chain ->
      val request = chain.request()
      visited.add(request.url.host)
      Response.Builder().protocol(Protocol.HTTP_1_1).message("fixture").request(request)
        .code(302).header("Location", "https://example.net/blocked").body("".toResponseBody()).build()
    }
    val request = Request.Builder().url("https://cdninstagram.com/a").build()
    assertThrows(IOException::class.java) { client.newCall(request).execute().close() }
    assertEquals(listOf("cdninstagram.com"), visited)
    assertThrows(IOException::class.java) { client.newCall(request.newBuilder().url("https://example.net/b").build()).execute().close() }
    assertEquals(1, visited.size)
  }

  @Test fun mediaRangeAndStreamLease() {
    val client = mediaClient { chain ->
      Response.Builder().protocol(Protocol.HTTP_1_1).message("fixture").request(chain.request())
        .code(206).header("Content-Range", "bytes 1-2/3").body("xx".toResponseBody("video/mp4".toMediaType())).build()
    }
    val request = Request.Builder().url("https://cdninstagram.com/video").header("Range","bytes=1-").build()
    repeat(8) { assertEquals(206, client.newCall(request).execute().use { it.code }) }
    val wrong = request.newBuilder().header("Range", "bytes=0-").build()
    assertThrows(IOException::class.java) { client.newCall(wrong).execute().close() }
  }

  @Test fun cursorCyclesSparseAndStaleAccumulation() {
    val profile = toProfile(JSONObject("""{"username":"sample","id":"42","is_private":false}"""), 1000)
    val stamp = Provenance(1000, Source.NETWORK)
    fun page(cursor: String, stale: Boolean = false) = FeedResult(Resolved(profile, stamp),
      Resolved(PageDTO(emptyList(), cursor, Continuation.MORE, false), stamp.copy(source = if (stale) Source.STALE else Source.NETWORK)))
    val initial = ProfileUiState(TabName.POSTS).accepted(page("a", true))
    assertEquals(FeedPhase.PAUSED, initial.phase)
    assertEquals(FeedPhase.INCOMPLETE, initial.accepted(page("a")).phase)
    val cycle = initial.accepted(page("b")).accepted(page("a"))
    assertNull(cycle.cursor)
    assertTrue(cycle.sources.any { it.stale })
    assertEquals(FeedPhase.INCOMPLETE, cycle.phase)
    val denied = cycle.failed(UpstreamException(UpstreamErrorCode.DENIED))
    assertNull(denied.profile)
    assertTrue(denied.items.isEmpty())
  }
}

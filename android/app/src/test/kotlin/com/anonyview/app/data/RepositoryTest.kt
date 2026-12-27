package com.anonyview.app.data

import com.anonyview.app.domain.*
import com.anonyview.app.ui.*
import kotlinx.coroutines.*
import kotlinx.coroutines.test.*
import okhttp3.*
import org.json.JSONObject
import org.junit.*
import org.junit.Assert.*
import org.junit.rules.TemporaryFolder
import java.io.IOException
import java.io.InterruptedIOException

@OptIn(ExperimentalCoroutinesApi::class)
class RepositoryTest {
  @get:Rule val folder = TemporaryFolder()
  private val owner = Owner("sample", "42", "42")
  private val log = mutableListOf<Request>()
  private val replies = mutableListOf<Reply>()
  private var time = 1_760_000_000_000L
  private var history = HistoryState()
  private lateinit var cache: FileCache
  private val initial = """{"edges":[{"node":{"code":"P1","display_uri":"https://cdninstagram.com/i"}}],"page_info":{"has_next_page":true,"end_cursor":"first"}}"""
  private val final = """{"edges":[{"node":{"code":"P2","display_uri":"https://cdninstagram.com/i"}},{"node":{"code":"P2","display_uri":"https://cdninstagram.com/i"}}],"page_info":{"has_next_page":false}}"""
  private fun graph(next: String = final) = Reply(200, """{"data":{"node":{"id":"42","polaris_ordered_timeline_connection":$next}}}""")
  private fun profile(id: String = "42", private: String = "false", page: String = initial, highlights: String = """{"node":{"id":"12345"}}""") =
    Reply(200, """<script type="application/json">{"__bbox":{"result":{"data":{"xig_user_by_username":{"username":"sample","id":"$id","is_private":$private,"polaris_ordered_timeline_connection":$page,"lox_highlights_connection":{"edges":[$highlights]}}}}}}</script>""")
  private val home = Reply(200, "bootstrap", Headers.headersOf("Set-Cookie","csrftoken=abc; Path=/; Secure"))
  private val story = Reply(200, """{"reels":{"42":{"items":[{"media_type":1,"display_uri":"https://cdninstagram.com/i","taken_at":1760000000}]}}}""")
  private val script = Transport { request, _ ->
    log.add(request)
    check(replies.isNotEmpty()) { "Unexpected unmocked metadata request" }
    replies.removeAt(0)
  }

  private fun TestScope.repository(transport: Transport = script, budget: Long = 45_000L): AnonyRepository {
    val io = StandardTestDispatcher(testScheduler)
    cache = FileCache(folder.newFolder(), { time })
    val gate = RateGate<Reply>(backgroundScope, elapsed = { testScheduler.currentTime })
    return AnonyRepository(InstagramClient(gate, transport, { time }), cache, History({history},{history=it}, io), {time}, io, budget)
  }

  private suspend fun failure(code: UpstreamErrorCode, run: suspend () -> Unit) {
    try { run(); fail("Expected $code") } catch (e: UpstreamException) { assertEquals(code, e.code) }
  }

  @Test fun failSecondPageThenRetrySameCursorWithNoAutomaticRepeat() = runTest {
    Dispatchers.setMain(StandardTestDispatcher(testScheduler))
    try {
      replies.addAll(listOf(profile(), home, Reply(503), graph()))
      val repo = repository()
      val vm = ProfileViewModel(repo, "sample", TabName.POSTS)
      runCurrent()
      assertEquals("first", vm.state.cursor)
      vm.loadMore()
      vm.loadMore()
      advanceTimeBy(5000)
      assertEquals(FeedPhase.RETRYABLE, vm.state.phase)
      assertEquals("first", vm.state.cursor)
      assertEquals(listOf("P1"), vm.state.items.map { it.code })
      vm.loadMore()
      advanceTimeBy(5000)
      assertEquals(3, log.size)
      vm.retry()
      advanceTimeBy(5000)
      assertEquals(FeedPhase.EXHAUSTED, vm.state.phase)
      assertEquals(listOf("P1", "P2"), vm.state.items.map { it.code })
      for (request in log.takeLast(2)) {
        assertEquals("first", JSONObject((request.body as FormBody).value(0)).getString("after"))
        assertEquals("application/json", request.header("Accept"))
        assertEquals("empty", request.header("Sec-Fetch-Dest"))
        assertEquals("same-origin", request.header("Sec-Fetch-Site"))
        assertEquals("cors", request.header("Sec-Fetch-Mode"))
        assertEquals("csrftoken=abc; ig_pr=1; ig_vw=1920", request.header("Cookie"))
      }
      assertEquals(0, replies.size)
    } finally { Dispatchers.resetMain() }
  }

  @Test fun rejectUnmockedTrafficAtTheTransportBoundary() = runTest {
    val failure = runCatching { repository().feed("sample", TabName.POSTS) }.exceptionOrNull()
    assertEquals("Unexpected unmocked metadata request", failure?.message)
  }

  @Test fun verifiedChangesClearOldContentBeforeAnyContinuation() = runTest {
    for ((newProfile, code) in listOf(
      profile(private = "true") to UpstreamErrorCode.DENIED,
      profile("52") to UpstreamErrorCode.UNKNOWN_OWNER,
      profile(private = "null") to UpstreamErrorCode.UNKNOWN_OWNER,
      Reply(404) to UpstreamErrorCode.NOT_FOUND,
      Reply(403) to UpstreamErrorCode.DENIED,
      Reply(302, headers = Headers.headersOf("Location", "/accounts/login/")) to UpstreamErrorCode.LOGIN_REQUIRED,
    )) {
      val repo = repository()
      replies.addAll(listOf(profile(), newProfile))
      repo.feed("sample", TabName.POSTS)
      time += TtlMs.PROFILE
      failure(code) { repo.feed("sample", TabName.POSTS, owner, "first") }
      assertTrue(replies.isEmpty())
      assertNull(cache.get("owner:sample:42:42:v1:POSTS:initial"))
    }
  }

  @Test fun missingCacheExpiresAndRecoveryDoesNotRenewProfileTime() = runTest {
    replies.addAll(listOf(Reply(404), profile(), home, graph()))
    val repo = repository()
    repeat(2) { failure(UpstreamErrorCode.NOT_FOUND) { repo.feed("sample", TabName.POSTS) } }
    assertEquals(1, log.size)
    time += TtlMs.NEGATIVE
    val first = repo.feed("sample", TabName.POSTS)
    time += TtlMs.PAGE
    val refreshed = repo.feed("sample", TabName.POSTS)
    assertEquals(first.profile.provenance.fetchedAt, refreshed.profile.provenance.fetchedAt)
    assertEquals(time, refreshed.page!!.provenance.fetchedAt)
    assertNull(cache.get("missing:sample"))
  }

  @Test fun storyTransientEmptyAndUnknownAreDifferent() = runTest {
    replies.addAll(listOf(profile(), home, story, Reply(503), Reply(200, """{"reels":{"42":{"items":[]}}}"""),
      Reply(200, "{}"), story))
    val repo = repository()
    assertEquals(Availability.AVAILABLE, repo.stories(owner, null).value.status)
    time += 60_000
    assertEquals(Source.STALE, repo.stories(owner, null).provenance.source)
    assertEquals(Availability.EMPTY, repo.stories(owner, null).value.status)
    assertEquals(Source.CACHE, repo.stories(owner, null).provenance.source)
    time += 60_000
    assertEquals(Availability.UNAVAILABLE, repo.stories(owner, null).value.status)
    assertEquals(Availability.AVAILABLE, repo.stories(owner, null).value.status)
  }

  @Test fun membershipWithdrawalInvalidatesAStillFreshHighlight() = runTest {
    val highlight = story.copy(body = story.body.replace("\"42\"", "\"highlight:12345\""))
    replies.addAll(listOf(profile(), home, highlight, profile(highlights = "")))
    val repo = repository()
    assertEquals(Availability.AVAILABLE, repo.stories(owner, "12345").value.status)
    time += TtlMs.PROFILE
    failure(UpstreamErrorCode.NOT_FOUND) { repo.stories(owner, "12345") }
    assertNull(cache.get("owner:sample:42:42:highlight:12345"))
    assertEquals(4, log.size)
  }

  @Test fun cooldownPersistsAcrossUnrelatedRequestsWithoutPrematureDispatch() = runTest {
    val wait = Reply(429, headers = Headers.headersOf("Retry-After", "600"))
    replies.addAll(listOf(wait, profile()))
    val repo = repository()
    failure(UpstreamErrorCode.RATE_LIMITED) { repo.feed("sample", TabName.POSTS) }
    failure(UpstreamErrorCode.RATE_LIMITED) { repo.feed("sample", TabName.REELS) }
    assertEquals(1, log.size)
    advanceTimeBy(600_000)
    assertEquals(Visibility.PUBLIC, repo.feed("sample", TabName.POSTS).profile.value.visibility)
  }

  @Test fun queuedContinuationNeverSendsInvalidatedAnonymousState() = runTest {
    val gate = RateGate<Reply>(backgroundScope, elapsed = { testScheduler.currentTime })
    val client = InstagramClient(gate, script) { time }
    replies.addAll(listOf(home, Reply(403)))
    val first = async { failure(UpstreamErrorCode.DENIED) { client.page(owner, TabName.POSTS, "a") } }
    runCurrent()
    val second = async { failure(UpstreamErrorCode.BUSY) { client.page(owner, TabName.POSTS, "b") } }
    first.await()
    second.await()
    assertEquals(listOf("/", "/api/graphql"), log.map { it.url.encodedPath })
    replies.addAll(listOf(home, graph()))
    assertEquals(Continuation.END, client.page(owner, TabName.POSTS, "b").continuation)
    assertEquals(2, log.count { it.url.encodedPath == "/" })
  }

  @Test fun allPhysicalDispatchesPacedAndFinalThrottleDiscardsAnonymousState() = runTest {
    val starts = mutableListOf<Long>()
    val repo = repository(Transport { req, cap -> starts.add(testScheduler.currentTime); script.execute(req, cap) })
    replies.addAll(listOf(Reply(302, headers = Headers.headersOf("Location","/sample/")), profile(), home,
      Reply(429), home, Reply(429), home, Reply(403), home, story))
    failure(UpstreamErrorCode.RATE_LIMITED) { repo.stories(owner, null) }
    failure(UpstreamErrorCode.DENIED) { repo.stories(owner, null) }
    assertEquals(Availability.AVAILABLE, repo.stories(owner, null).value.status)
    assertEquals(10, starts.size)
    assertTrue(starts.zipWithNext().all { (a,b) -> b-a >= 700 })
    assertEquals(4, log.count { it.url.encodedPath == "/" })
  }

  @Test fun expiredDeadlineAndBodyReadsClassifiedWithoutRetries() = runTest {
    val slow = repository(Transport { _,_ -> delay(10_000); profile() }, 200)
    failure(UpstreamErrorCode.TIMEOUT) { slow.feed("sample", TabName.POSTS) }
    assertEquals(200, testScheduler.currentTime)
    val midBody = repository(Transport { _,_ -> throw IOException("PRIVATE MARKER") })
    failure(UpstreamErrorCode.NETWORK) { midBody.feed("sample", TabName.POSTS) }
    val interrupted = repository(Transport { _,_ -> throw InterruptedIOException() })
    failure(UpstreamErrorCode.TIMEOUT) { interrupted.feed("sample", TabName.POSTS) }
    replies.add(Reply(204))
    val unexpected = repository()
    failure(UpstreamErrorCode.BAD_RESPONSE) { unexpected.feed("sample", TabName.POSTS) }
    assertEquals(1, log.size)
  }

  @Test fun taggedLocalAndSerializedHistory() = runTest {
    val repo = repository()
    failure(UpstreamErrorCode.UNSUPPORTED) { repo.feed("sample", TabName.TAGGED) }
    assertTrue(log.isEmpty())
    val before = repo.history.generation
    for (name in listOf("one","two","one")) repo.history.visit(name, before)
    assertEquals(listOf("one","two"), history.names)
    repo.history.clear(true)
    repo.history.visit("one", before)
    assertTrue(history.names.isEmpty())
    repo.history.clear(false)
    repo.history.visit("two", repo.history.generation)
    assertTrue(history.names.isEmpty())
  }

  @Test fun switchDuringAppendCancelsOldGenerationAndDoesNotReuseThePostsCursor() = runTest {
    Dispatchers.setMain(StandardTestDispatcher(testScheduler))
    try {
      var abandoned = false
      val repo = repository(Transport { request, _ ->
        val path = request.url.encodedPath
        when (path) {
          "/sample/" -> profile()
          "/" -> home
          "/api/graphql" -> {
            val variables = JSONObject((request.body as FormBody).value(0))
            if (variables.has("data")) {
              assertFalse(variables.has("after"))
              Reply(200, """{"data":{"xdt_api__v1__clips__user__connection_v2":$final}}""")
            } else {
              try { awaitCancellation() } finally { abandoned = true }
            }
          }
          else -> error("Unexpected operation")
        }
      })
      val vm = ProfileViewModel(repo, "sample", TabName.POSTS)
      runCurrent()
      vm.loadMore()
      advanceTimeBy(1600)
      assertEquals(FeedPhase.APPENDING, vm.state.phase)
      vm.selectTab(TabName.REELS)
      assertTrue(vm.state.items.isEmpty())
      assertNull(vm.state.cursor)
      advanceTimeBy(2000)
      assertTrue(abandoned)
      assertEquals(TabName.REELS, vm.state.tab)
      assertEquals(FeedPhase.EXHAUSTED, vm.state.phase)
      assertEquals(listOf("P2"), vm.state.items.map { it.code })
      vm.selectTab(TabName.POSTS)
      runCurrent()
      assertEquals(FeedPhase.READY, vm.state.phase)
      assertEquals("first", vm.state.cursor)
    } finally { Dispatchers.resetMain() }
  }

  @Test fun staleOnlyOnSameOwnerAndTransientHttpFailure() = runTest {
    val repo = repository()
    replies.addAll(listOf(profile(), Reply(503), Reply(404)))
    val first = repo.feed("sample", TabName.POSTS)
    time += TtlMs.PROFILE
    val stale = repo.feed("sample", TabName.POSTS)
    assertTrue(stale.profile.provenance.stale)
    assertEquals(first.profile.provenance.fetchedAt, stale.profile.provenance.fetchedAt)
    assertTrue(stale.page!!.provenance.stale)
    failure(UpstreamErrorCode.NOT_FOUND) { repo.feed("sample", TabName.POSTS) }
    assertNull(cache.get("profile:sample"))
  }

  @Test fun incompatibleConnectionDoesNotRepeatAndGraphErrorsNeverBecomeFinalPages() = runTest {
    val repo = repository()
    replies.addAll(listOf(profile(), home, Reply(200, """{"data":{"node":{"id":"42","renamed":$final}}}""")))
    repo.feed("sample", TabName.POSTS)
    repeat(2) {
      failure(UpstreamErrorCode.UNSUPPORTED) { repo.feed("sample", TabName.POSTS, owner, "first") }
    }
    assertEquals(3, log.size)
  }
}

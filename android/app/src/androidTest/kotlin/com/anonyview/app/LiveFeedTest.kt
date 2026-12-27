package com.anonyview.app

import android.os.Bundle
import androidx.test.platform.app.InstrumentationRegistry
import com.anonyview.app.data.*
import com.anonyview.app.domain.*
import kotlinx.coroutines.*
import org.junit.Assume.assumeTrue
import org.junit.Test

/** Explicit driver diagnostic only. No cache, history, or direct HTTP outside the Android client. */
class LiveFeedTest {
  private fun report(stage: String, detail: String) {
    InstrumentationRegistry.getInstrumentation().sendStatus(2, Bundle().apply {
      putString("avResult", "$stage $detail")
    })
  }

  @Test fun verifyContinuation() {
    val args = InstrumentationRegistry.getArguments()
    assumeTrue(args.getString("avDriver") == "live")
    val name = assertValidUsername(args.getString("avProfile") ?: error("Missing profile"))
    val count = args.getString("avPages")?.toInt() ?: 2
    require(count in 1..3)
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    val http = OkHttpTransport()
    val wire = Transport { request, cap ->
      val reply = http.execute(request, cap)
      val stage = when (request.url.encodedPath) {
        "/" -> "bootstrap"
        "/api/graphql" -> "continuation"
        else -> "document"
      }
      report(stage, "status=${reply.status} bytes=${reply.body.length}")
      if (stage == "continuation" && reply.status == 200) {
        val obj = boundedObject(reply.body)
        val node = obj?.optJSONObject("data")?.optJSONObject("node")
        val edges = node?.optJSONObject("polaris_ordered_timeline_connection")?.optJSONArray("edges")
        val html = reply.body.trimStart().startsWith("<")
        val login = reply.body.contains("action=\"/accounts/login")
        report("format", "html=$html loginForm=$login json=${obj != null} errors=${obj?.optJSONArray("errors")?.length() ?: 0} node=${node != null} edges=${edges?.length() ?: 0}")
      }
      reply
    }
    try {
      runBlocking {
        val client = InstagramClient(RateGate(scope), wire)
        val (profile, first) = withTimeout(45_000) { client.profile(name) }
        check(profile.visibility == Visibility.PUBLIC) { "Profile is unavailable" }
        var page = first
        val codes = mutableSetOf<String>()
        val cursors = mutableSetOf<String>()
        for (index in 1..count) {
          val fresh = page.items.count { codes.add(it.code) }
          report("page", "number=$index unique=$fresh total=${codes.size} rejected=${page.rejected} state=${page.continuation} partial=${page.partial}")
          check(fresh > 0 || page.continuation == Continuation.END)
          if (index == count || page.continuation == Continuation.END) break
          val after = checkNotNull(page.endCursor)
          check(cursors.add(after))
          page = withTimeout(45_000) { client.page(profile.owner, TabName.POSTS, after) }
        }
      }
    } catch (error: UpstreamException) {
      report("failure", error.code.name)
      throw error
    } finally {
      scope.cancel()
    }
  }
}

package com.anonyview.app.data

import com.anonyview.app.domain.*
import com.anonyview.app.ui.ScrollWindow
import com.anonyview.app.ui.FeedPhase
import com.anonyview.app.ui.ProfileUiState
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class FeedContinuationTest {
  private val stamp = Provenance(1000, Source.NETWORK)
  private val profile = Resolved(toProfile(JSONObject("""{"username":"sample","id":"42","is_private":false}"""), 1000), stamp)

  @Test fun stationaryViewportIsBoundedAndScrollingRearmsIt() {
    val window = ScrollWindow()
    for (firstVisible in 0..120 step 6) {
      repeat(3) { assertEquals(true, window.admit(firstVisible)) }
      assertEquals(false, window.admit(firstVisible))
      assertEquals(false, window.admit((firstVisible - 1).coerceAtLeast(0)))
    }
  }

  @Test fun nullGraphErrorsDoNotHideValidPages() {
    assertEquals(null, payloadError(JSONObject("""{"data":{"node":{}},"errors":null,"error":null}""")))
    assertEquals(UpstreamErrorCode.BAD_RESPONSE, payloadError(JSONObject("""{"errors":"unexpected"}""")))
  }

  @Test fun denialOverridesPartialDataAndAnUnrelatedThrottle() {
    val mixed = JSONObject("""{"data":{"node":{}},"error":{"code":403},"errors":[{"code":429}]}""")
    assertEquals(UpstreamErrorCode.DENIED, payloadError(mixed))
    assertEquals(UpstreamErrorCode.LOGIN_REQUIRED, payloadError(JSONObject("""{"error":{"message":"login required"}}""")))
    assertEquals(UpstreamErrorCode.NOT_FOUND, payloadError(JSONObject("""{"errors":[{"extensions":{"code":"NOT_FOUND"}}]}""")))
  }

  @Test fun advancingThroughMoreThanSixPagesKeepsScrolling() {
    var state = ProfileUiState(TabName.POSTS)
    repeat(10) { batch ->
      val items = List(12) { n ->
        val code = "P${batch * 12 + n}"
        MediaSummary(code, MediaKind.IMAGE, "https://cdninstagram.com/i", permalink(MediaKind.IMAGE, code),
          null, null, null, null)
      }
      val page = PageDTO(items, "after$batch", Continuation.MORE, false)
      state = state.accepted(FeedResult(profile, Resolved(page, stamp)))
      assertEquals("page ${batch + 1} still has a verified cursor", FeedPhase.READY, state.phase)
    }
    assertEquals(120, state.items.size)
    assertEquals(9, state.visited.size)
  }
}

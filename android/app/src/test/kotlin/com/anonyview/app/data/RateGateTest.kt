package com.anonyview.app.data

import kotlinx.coroutines.*
import kotlinx.coroutines.test.*
import org.junit.Assert.*
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class RateGateTest {
  @Test fun rejectedStoryAndRejectedRetryCannotPoisonTheQueue() = runTest {
    val gate = RateGate<String>(backgroundScope, minIntervalMs = 0)
    val calls = mutableListOf<String>()
    for (key in listOf("story", "story", "page2", "highlight", "otherProfile")) {
      val result = runCatching {
        gate.run(key) {
          calls.add(key)
          if (key == "story") error("synthetic failure")
          key
        }
      }
      if (key == "story") assertTrue(result.isFailure) else assertEquals(key, result.getOrNull())
    }
    assertEquals(listOf("story", "story", "page2", "highlight", "otherProfile"), calls)
  }

  @Test fun instantWorkCannotRemainRegistered() = runTest {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    try {
      val gate = RateGate<Int>(scope, minIntervalMs = 0, maxInflight = 1)
      repeat(20) { value -> assertEquals(value, gate.run("same") { value }) }
    } finally {
      scope.cancel()
    }
  }

  @Test fun leaveSurvivingListenerAttachedAndCancelAbandonedWork() = runTest {
    val gate = RateGate<String>(backgroundScope, minIntervalMs = 0)
    val started = mutableListOf<String>()
    val stopped = mutableListOf<String>()
    fun listen(key: String) = launch {
      gate.run(key) {
        started.add(key)
        try { awaitCancellation() } finally { stopped.add(key) }
      }
    }
    val first = listen("shared")
    val second = listen("shared")
    val queued = listen("abandoned")
    runCurrent()
    first.cancelAndJoin()
    queued.cancelAndJoin()
    runCurrent()
    assertEquals(listOf("shared"), started)
    assertTrue(stopped.isEmpty())
    second.cancelAndJoin()
    runCurrent()
    assertEquals(listOf("shared"), stopped)
    assertEquals("replacement", gate.run("shared") { "replacement" })
    assertEquals(listOf("shared"), started)
  }
}

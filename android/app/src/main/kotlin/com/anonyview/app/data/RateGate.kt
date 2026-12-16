package com.anonyview.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

class QueueFullException(message: String = "Upstream request queue is full. Try again shortly.") :
  Exception(message)

/**
 * Port of infra/scheduler.ts RateGate: serializes whole tasks, starts at least
 * [minIntervalMs] apart, joins duplicate in-flight work by key, bounded queue.
 * Non-reentrant: a gate task must not call run() again.
 * Tasks run in the supplied (app-lifetime) scope, so cancelling one caller
 * detaches only that caller; the paced upstream call still completes.
 */
class RateGate(
  private val scope: CoroutineScope,
  private val minIntervalMs: Long = 700L,
  private val maxInflight: Int = 48,
) {
  private val mutex = Mutex()
  private var chain: Deferred<*>? = null
  private var lastStart = 0L
  private val inflight = mutableMapOf<String, Deferred<*>>()

  suspend fun <T> run(key: String, task: suspend () -> T): T {
    val deferred: Deferred<T> = mutex.withLock {
      @Suppress("UNCHECKED_CAST")
      val existing = inflight[key] as? Deferred<T>
      if (existing != null) {
        existing
      } else {
        if (inflight.size >= maxInflight) throw QueueFullException()
        val previous = chain
        val created = scope.async {
          try {
            previous?.await()
            val wait = minIntervalMs - (System.currentTimeMillis() - lastStart)
            if (wait > 0) delay(wait)
            lastStart = System.currentTimeMillis()
            task()
          } finally {
            synchronized(this@RateGate) { inflight.remove(key) }
          }
        }
        chain = created
        inflight[key] = created
        created
      }
    }
    return deferred.await()
  }
}

suspend fun <T> withRetryOnce(onRateLimited: () -> Unit = {}, task: suspend () -> T): T {
  try {
    return task()
  } catch (e: UpstreamException) {
    if (e.code == UpstreamErrorCode.RATE_LIMITED) {
      onRateLimited()
      val backoff = maxOf(e.retryAfterMs ?: 2000L, 1000L) + kotlin.random.Random.nextLong(0, 250)
      try {
        delay(backoff)
      } catch (ce: CancellationException) {
        throw ce
      }
      return task()
    }
    throw e
  }
}

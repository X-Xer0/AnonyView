package com.anonyview.app.data

import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException

enum class UpstreamErrorCode(val retryable: Boolean = false) {
  NOT_FOUND, DENIED, LOGIN_REQUIRED, BAD_RESPONSE, UNKNOWN_OWNER, UNSUPPORTED, EMPTY, NO_PLAYABLE,
  NETWORK(true), TIMEOUT(true), RATE_LIMITED(true), UPSTREAM(true), BUSY(true)
}

class UpstreamException(
  val code: UpstreamErrorCode,
  val retryAfterMs: Long? = null,
) : Exception(code.name)

fun retryAfterMs(raw: String?, now: Long): Long? {
  val value = raw?.trim()?.takeIf { it.isNotEmpty() } ?: return null
  if (value.all { it in '0'..'9' }) {
    val seconds = value.toLongOrNull() ?: return Long.MAX_VALUE
    return if (seconds > Long.MAX_VALUE / 1000) Long.MAX_VALUE else seconds * 1000
  }
  return try {
    (ZonedDateTime.parse(value, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant().toEpochMilli() - now)
      .coerceAtLeast(0)
  } catch (_: DateTimeParseException) { null }
}

/**
 * A fair mutex serializes actual dispatches, so a rejected task has no result
 * chain to poison. All registry access uses a separate, short-lived monitor.
 * This gate has one concrete response type and never retains a completed task.
 */
class RateGate<T>(
  private val scope: CoroutineScope,
  private val minIntervalMs: Long = 700L,
  private val maxInflight: Int = 48,
  private val elapsed: () -> Long = { System.nanoTime() / 1_000_000L },
) {
  private class Registration<T>(val job: Deferred<Result<T>>, var listeners: Int = 0)
  private val registry = mutableMapOf<String, Registration<T>>()
  private val dispatch = Mutex()
  private var lastStart: Long? = null
  private var cooledAt = 0L
  private var cooldown = 0L
  internal val size get() = synchronized(registry) { registry.size }

  suspend fun run(key: String, task: suspend () -> T): T {
    currentCoroutineContext().ensureActive()
    val entry = synchronized(registry) {
      val existing = registry[key]
      val registration = existing ?: run {
        if (registry.size >= maxInflight) throw UpstreamException(UpstreamErrorCode.BUSY)
        val job = scope.async(start = CoroutineStart.LAZY) {
          // The scheduler owns work, while only the listeners own its outcome.
          // A failed operation must never fail the scheduler's parent scope.
          try { Result.success(dispatch.withLock { paced(task) }) }
          catch (cancelled: CancellationException) { throw cancelled }
          catch (failure: Exception) { Result.failure(failure) }
        }
        val fresh = Registration(job)
        registry[key] = fresh
        job.invokeOnCompletion {
          synchronized(registry) { if (registry[key] === fresh) registry.remove(key) }
        }
        fresh
      }
      registration.listeners++
      registration
    }
    try {
      return entry.job.await().getOrThrow()
    } finally {
      synchronized(registry) {
        entry.listeners--
        if (entry.listeners == 0 && registry[key] === entry) {
          registry.remove(key)
          entry.job.cancel()
        }
      }
    }
  }

  private suspend fun paced(task: suspend () -> T): T {
    val now = elapsed()
    val remaining = cooldown - (now - cooledAt).coerceAtLeast(0)
    if (remaining > MAX_AUTO_WAIT_MS) throw UpstreamException(UpstreamErrorCode.RATE_LIMITED, remaining)
    val spacing = lastStart?.let { minIntervalMs - (now - it) } ?: 0L
    delay(maxOf(spacing, remaining))
    currentCoroutineContext().ensureActive()
    lastStart = elapsed()
    try {
      return task()
    } catch (failure: UpstreamException) {
      if (failure.code == UpstreamErrorCode.RATE_LIMITED || failure.retryAfterMs != null) {
        cooledAt = elapsed()
        cooldown = maxOf(1_000, failure.retryAfterMs ?: 2_000)
      }
      throw failure
    }
  }

  companion object { const val MAX_AUTO_WAIT_MS = 10_000L }
}

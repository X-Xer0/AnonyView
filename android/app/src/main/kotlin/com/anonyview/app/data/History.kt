package com.anonyview.app.data

import com.anonyview.app.domain.InputError
import com.anonyview.app.domain.assertValidUsername
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.util.concurrent.atomic.AtomicLong

data class HistoryState(val names: List<String> = emptyList(), val enabled: Boolean = true)

/** Edits are serialized. A visit begun before clear/disable cannot reinsert an old name. */
class History(
  private val load: () -> HistoryState,
  private val save: (HistoryState) -> Unit,
  private val io: CoroutineDispatcher = Dispatchers.IO,
) {
  private val epoch = AtomicLong()
  private val edits = Mutex()
  val generation get() = epoch.get()
  private fun sanitized(): HistoryState {
    val raw = load()
    if (!raw.enabled) return HistoryState(enabled = false)
    return HistoryState(raw.names.mapNotNull {
      try { assertValidUsername(it) } catch (_: InputError) { null }
    }.distinct().take(8))
  }
  suspend fun read() = withContext(io) { edits.withLock { sanitized() } }
  suspend fun visit(username: String, generation: Long) = withContext(io) {
    edits.withLock {
      val state = sanitized()
      if (state.enabled && generation == epoch.get()) save(HistoryState((listOf(username) + state.names).distinct().take(8)))
    }
  }
  suspend fun clear(enabled: Boolean) {
    epoch.incrementAndGet()
    withContext(io) { edits.withLock { save(HistoryState(enabled = enabled)) } }
  }
}

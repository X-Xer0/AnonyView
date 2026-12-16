package com.anonyview.app.data

import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.util.UUID

object TtlMs {
  const val PROFILE = 5 * 60 * 1000L
  const val PAGE = 2 * 60 * 1000L
  const val POST = 10 * 60 * 1000L
  const val NEGATIVE = 60 * 1000L
  const val STALE_MAX = 24 * 60 * 60 * 1000L
}

data class CacheEntry<T>(val fetchedAt: Long, val data: T)

/**
 * Disk cache mirroring infra/cache.ts: sha256-hex filenames, versioned
 * key-bound entries, atomic tmp+rename writes, best-effort set.
 * This cache stores DTO JSON (see ModelsJson), never serialized HTML.
 */
class FileCache(private val dir: File) {
  private var lastSweepAt = 0L

  private fun keyFile(key: String): File {
    val digest = MessageDigest.getInstance("SHA-256").digest(key.toByteArray(Charsets.UTF_8))
    val hex = digest.joinToString("") { "%02x".format(it) }.take(32)
    return File(dir, "$hex.json")
  }

  fun get(key: String): CacheEntry<JSONObject>? {
    return try {
      val parsed = JSONObject(keyFile(key).readText(Charsets.UTF_8))
      if (parsed.optInt("v", -1) != CACHE_VERSION || parsed.optString("key") != key) return null
      val fetchedAt = parsed.optLong("fetchedAt", Long.MIN_VALUE)
      if (fetchedAt == Long.MIN_VALUE || fetchedAt > System.currentTimeMillis() + FUTURE_SKEW_MS) return null
      val data = parsed.optJSONObject("data") ?: return null
      CacheEntry(fetchedAt, data)
    } catch (_: Exception) {
      null
    }
  }

  fun getArray(key: String): CacheEntry<org.json.JSONArray>? {
    return try {
      val parsed = JSONObject(keyFile(key).readText(Charsets.UTF_8))
      if (parsed.optInt("v", -1) != CACHE_VERSION || parsed.optString("key") != key) return null
      val fetchedAt = parsed.optLong("fetchedAt", Long.MIN_VALUE)
      if (fetchedAt == Long.MIN_VALUE || fetchedAt > System.currentTimeMillis() + FUTURE_SKEW_MS) return null
      val data = parsed.optJSONArray("data") ?: return null
      CacheEntry(fetchedAt, data)
    } catch (_: Exception) {
      null
    }
  }

  /** Best-effort by design: a cache failure must never fail a request. */
  @Synchronized
  fun setObject(key: String, data: JSONObject) {
    try {
      dir.mkdirs()
      val entry = JSONObject().apply {
        put("v", CACHE_VERSION)
        put("key", key)
        put("fetchedAt", System.currentTimeMillis())
        put("data", data)
      }
      writeAtomic(keyFile(key), entry.toString())
      maybeSweep()
    } catch (_: Exception) {
      // swallow — cache is an optimization, not a requirement
    }
  }

  @Synchronized
  fun setArray(key: String, data: org.json.JSONArray) {
    try {
      dir.mkdirs()
      val entry = JSONObject().apply {
        put("v", CACHE_VERSION)
        put("key", key)
        put("fetchedAt", System.currentTimeMillis())
        put("data", data)
      }
      writeAtomic(keyFile(key), entry.toString())
      maybeSweep()
    } catch (_: Exception) {
    }
  }

  private fun writeAtomic(target: File, text: String) {
    val tmp = File(dir, "${target.name}.${UUID.randomUUID()}.tmp")
    tmp.writeText(text, Charsets.UTF_8)
    if (!tmp.renameTo(target)) {
      // renameTo can fail across odd filesystems; fall back to copy+delete.
      tmp.copyTo(target, overwrite = true)
      tmp.delete()
    }
  }

  private fun maybeSweep() {
    val now = System.currentTimeMillis()
    if (now - lastSweepAt < SWEEP_INTERVAL_MS) return
    lastSweepAt = now
    val cutoff = now - TtlMs.STALE_MAX
    dir.listFiles()?.forEach { f ->
      if (f.name.endsWith(".json") && f.lastModified() < cutoff) f.delete()
    }
  }

  fun getNegative(key: String): String? {
    val entry = get("neg:$key") ?: return null
    if (System.currentTimeMillis() - entry.fetchedAt > TtlMs.NEGATIVE) return null
    val msg = entry.data.optString("message", "")
    return msg.ifEmpty { null }
  }

  fun setNegative(key: String, message: String) {
    setObject("neg:$key", JSONObject().put("message", message))
  }

  fun recentUsernames(limit: Int): List<String> {
    val files =
      dir.listFiles()?.filter { it.name.endsWith(".json") }?.sortedByDescending { it.lastModified() }?.take(64)
        ?: return emptyList()
    val cutoff = System.currentTimeMillis() - TtlMs.STALE_MAX
    val seen = linkedSetOf<String>()
    val found = mutableListOf<Pair<Long, String>>()
    for (f in files) {
      try {
        val parsed = JSONObject(f.readText(Charsets.UTF_8))
        val key = parsed.optString("key", "")
        val fetchedAt = parsed.optLong("fetchedAt", 0L)
        if (key.startsWith("profile:") && fetchedAt >= cutoff) {
          val username = key.removePrefix("profile:")
          if (seen.add(username)) found.add(fetchedAt to username)
        }
      } catch (_: Exception) {
        continue
      }
    }
    return found.sortedByDescending { it.first }.take(limit).map { it.second }
  }

  companion object {
    private const val CACHE_VERSION = 2
    private const val SWEEP_INTERVAL_MS = 60 * 60 * 1000L
    private const val FUTURE_SKEW_MS = 60_000L
  }
}

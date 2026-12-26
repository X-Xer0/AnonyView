package com.anonyview.app.data

import com.anonyview.app.domain.boundedObject
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest

object TtlMs {
  const val PROFILE = 5 * 60_000L
  const val PAGE = 2 * 60_000L
  const val POST = 10 * 60_000L
  const val NEGATIVE = 60_000L
  const val STALE_MAX = 24 * 60 * 60_000L
}

data class CacheEntry<T>(val fetchedAt: Long, val data: T)

/** One bounded store. Every reader sees the old or new file and never a copy in progress. */
class FileCache(
  private val dir: File,
  private val now: () -> Long = System::currentTimeMillis,
  private val replace: (File, File) -> Unit = { temp, target ->
    Files.move(temp.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
  },
) {
  private var nextSweep = 0L
  private var writes = 0
  private val invalidated = mutableSetOf<String>()

  private fun file(key: String): File {
    val digest = MessageDigest.getInstance("SHA-256").digest(key.toByteArray())
    return File(dir, digest.take(16).joinToString("") { "%02x".format(it) } + ".json")
  }

  private fun read(file: File): JSONObject? = try {
    if (!file.isFile || file.length() !in 1..MAX_ENTRY) null else boundedObject(file.readText())
  } catch (_: IOException) { null }

  @Synchronized fun get(key: String): CacheEntry<JSONObject>? {
    sweep()
    if (key in invalidated) return null
    val envelope = read(file(key)) ?: return null
    if (envelope.opt("v") != VERSION || envelope.opt("key") != key) return null
    val stamp = envelope.opt("fetchedAt")
    if (stamp !is Long && stamp !is Int) return null
    val fetched = (stamp as Number).toLong()
    if (fetched < 0 || now() - fetched !in 0 until TtlMs.STALE_MAX) return null
    return CacheEntry(fetched, envelope.optJSONObject("data") ?: return null)
  }

  @Synchronized fun put(key: String, data: JSONObject, fetched: Long = now()): Boolean {
    val text = JSONObject().put("v", VERSION).put("key", key).put("fetchedAt", fetched).put("data", data).toString()
    if (text.toByteArray().size > MAX_ENTRY) return false
    return try {
      dir.mkdirs()
      val tmp = File.createTempFile("dto", ".tmp", dir)
      try {
        tmp.writeText(text)
        replace(tmp, file(key))
        invalidated.remove(key)
      } finally { tmp.delete() }
      writes++
      sweep()
      true
    } catch (_: IOException) { false }
  }

  @Synchronized fun remove(key: String) {
    val file = file(key)
    if (file.exists() && !file.delete()) invalidated.add(key)
  }

  @Synchronized fun removeOwner(username: String, previousId: String?) {
    dir.listFiles()?.filter { it.name.endsWith(".json") }?.forEach { target ->
      val envelope = read(target) ?: return@forEach
      val key = envelope.opt("key") as? String ?: return@forEach
      val direct = key.startsWith("direct:post:") && previousId != null &&
        envelope.optJSONObject("data")?.opt("ownerId") == previousId
      if (key.startsWith("owner:$username:") || direct) remove(key)
    }
  }

  @Synchronized fun clear() {
    dir.listFiles()?.forEach { if (it.extension == "json" || it.extension == "tmp") it.delete() }
  }

  private fun sweep() {
    val time = now()
    if (time < nextSweep && writes < 12) return
    nextSweep = time + 15 * 60_000
    writes = 0
    var bytes = 0L
    var count = 0
    dir.listFiles()?.sortedByDescending { it.lastModified() }?.forEach {
      val age = time - it.lastModified()
      if (it.extension == "tmp" && age > 60_000) it.delete()
      if (it.extension == "json") {
        bytes += it.length()
        if (++count > 512 || bytes > 32L * 1024 * 1024 || age >= TtlMs.STALE_MAX) it.delete()
      }
    }
  }

  companion object {
    const val VERSION = 3
    private const val MAX_ENTRY = 2L * 1024 * 1024
  }
}

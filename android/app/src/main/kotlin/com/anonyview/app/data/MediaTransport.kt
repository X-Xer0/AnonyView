package com.anonyview.app.data

import com.anonyview.app.domain.validMediaUrl
import okhttp3.*
import okio.BufferedSource
import okio.ForwardingSource
import okio.buffer
import java.io.IOException
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/** The same destination, timeout and stream budget protects Coil and Media3. */
fun mediaClient(fixture: Interceptor? = null): OkHttpClient {
  val streams = Semaphore(4, true)
  return OkHttpClient.Builder()
    .connectTimeout(15, TimeUnit.SECONDS)
    .readTimeout(35, TimeUnit.SECONDS)
    .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
    .addInterceptor { chain ->
      val admitted = try { streams.tryAcquire(15, TimeUnit.SECONDS) }
        catch (_: InterruptedException) { throw IOException("Media cancelled") }
      if (!admitted) throw IOException("Media busy")
      try {
        val response = followMedia(chain)
        val body = response.body ?: throw IOException("Empty media")
        val bounded = object : ResponseBody() {
          private val released = AtomicBoolean()
          private val stream = object : ForwardingSource(body.source()) {
            override fun close() {
              try { super.close() } finally { if (released.compareAndSet(false, true)) streams.release() }
            }
          }.buffer()
          override fun source() = stream
          override fun contentLength() = body.contentLength()
          override fun contentType() = body.contentType()
        }
        response.newBuilder().body(bounded).build()
      } catch (e: Exception) {
        streams.release()
        throw e
      }
    }.apply { fixture?.let { addInterceptor(it) } }.build()
}

private fun followMedia(chain: Interceptor.Chain): Response {
  var request = chain.request()
  repeat(4) {
    if (!validMediaUrl(request.url.toString())) throw IOException("Unsupported media destination")
    val response = chain.proceed(request)
    if (response.code !in listOf(301, 302, 303, 307, 308)) {
      if (response.isSuccessful && (response.code !in listOf(200, 206) ||
          response.body?.contentType()?.type !in setOf("image", "video") ||
          response.code == 206 && !validRange(request.header("Range"), response))) {
        response.close()
        throw IOException("Unexpected media response")
      }
      return response
    }
    val location = response.use { it.header("Location") } ?: throw IOException("Missing destination")
    val next = request.url.resolve(location) ?: throw IOException("Invalid destination")
    request = request.newBuilder().url(next).build()
  }
  throw IOException("Too many redirects")
}

private fun validRange(range: String?, response: Response): Boolean {
  val requested = Regex("bytes=([0-9]+)-([0-9]*)").matchEntire(range ?: return false)?.groupValues ?: return false
  val parts = Regex("bytes ([0-9]+)-([0-9]+)/([0-9]+)").matchEntire(response.header("Content-Range") ?: return false)
    ?.groupValues ?: return false
  val start = parts[1].toLongOrNull() ?: return false
  val end = parts[2].toLongOrNull() ?: return false
  val size = parts[3].toLongOrNull() ?: return false
  val last = if (requested[2].isEmpty()) size - 1 else requested[2].toLongOrNull() ?: return false
  return start == requested[1].toLongOrNull() && end in start until size && end <= last &&
    response.body?.contentLength() in listOf(-1L, end - start + 1)
}

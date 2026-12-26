package com.anonyview.app.data

import kotlinx.coroutines.*
import okhttp3.*
import okio.Buffer
import okio.Source
import okio.Timeout
import okio.buffer
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Application interceptors return or throw directly, before DNS or connection acquisition. */
class TransportTest {
  private val request = Request.Builder().url("https://fixture.invalid/").build()

  @Test fun cancelledListenerCancelsOkHttpWhileReadingTheResponse() = runBlocking {
    val start = CompletableDeferred<Call>()
    val closed = CountDownLatch(1)
    val release = CountDownLatch(1)
    val client = OkHttpClient.Builder().addInterceptor { chain ->
      val source = object : Source {
        override fun read(sink: Buffer, byteCount: Long): Long {
          start.complete(chain.call())
          release.await(5, TimeUnit.SECONDS)
          throw IOException("cancelled")
        }
        override fun timeout() = Timeout.NONE
        override fun close() = closed.countDown()
      }
      val body = object : ResponseBody() {
        private val buffered = source.buffer()
        override fun contentLength() = -1L
        override fun contentType(): MediaType? = null
        override fun source() = buffered
      }
      Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(200).message("test").body(body).build()
    }.build()
    try {
      val job = launch { OkHttpTransport(client).fetch(request, 1024) }
      val call = withTimeout(5000) { start.await() }
      job.cancelAndJoin()
      assertTrue(call.isCanceled())
      release.countDown()
      assertTrue(closed.await(5, TimeUnit.SECONDS))
    } finally {
      release.countDown()
      client.dispatcher.executorService.shutdownNow()
    }
  }

  @Test fun truncatedBodyClosesAndNeverExposesTransportText() = runBlocking {
    var closed = false
    val client = OkHttpClient.Builder().addInterceptor { chain ->
      val source = object : Source {
        var first = true
        override fun read(sink: Buffer, byteCount: Long): Long {
          if (!first) throw IOException("SENSITIVE-MARKER")
          first = false
          sink.writeUtf8("partial")
          return 7
        }
        override fun timeout() = Timeout.NONE
        override fun close() { closed = true }
      }
      val body = object : ResponseBody() {
        private val buffered = source.buffer()
        override fun contentLength() = -1L
        override fun contentType(): MediaType? = null
        override fun source() = buffered
      }
      Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(200).message("test").body(body).build()
    }.build()
    try {
      val error = runCatching { OkHttpTransport(client).fetch(request, 1024) }.exceptionOrNull()
      assertEquals(UpstreamErrorCode.NETWORK, (error as UpstreamException).code)
      assertFalse(error.message.orEmpty().contains("SENSITIVE-MARKER"))
      assertTrue(closed)
    } finally { client.dispatcher.executorService.shutdownNow() }
  }
}

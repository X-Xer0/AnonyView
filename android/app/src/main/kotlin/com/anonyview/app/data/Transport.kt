package com.anonyview.app.data

import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.*
import java.io.IOException
import java.io.InterruptedIOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

data class Reply(val status: Int, val body: String = "", val headers: Headers = Headers.headersOf())

fun interface Transport {
  suspend fun execute(request: Request, cap: Long): Reply
}

/** Keep the cancellation hook active until the entire bounded body is closed. */
class OkHttpTransport(
  private val client: OkHttpClient = OkHttpClient.Builder()
    .connectTimeout(15, TimeUnit.SECONDS)
    .readTimeout(35, TimeUnit.SECONDS)
    .writeTimeout(15, TimeUnit.SECONDS)
    .callTimeout(45, TimeUnit.SECONDS)
    .retryOnConnectionFailure(false)
    .followRedirects(false)
    .followSslRedirects(false)
    .build(),
) : Transport {
  override suspend fun execute(request: Request, cap: Long): Reply = suspendCancellableCoroutine { continuation ->
    val call = client.newCall(request)
    continuation.invokeOnCancellation { call.cancel() }
    call.enqueue(object : Callback {
      override fun onFailure(call: Call, e: IOException) {
        continuation.resumeWithException(e)
      }

      override fun onResponse(call: Call, response: Response) {
        try {
          val reply = response.use {
            val text = if (it.code != 200) "" else {
              val source = it.body?.source() ?: throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE)
              if (source.request(cap + 1)) throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE)
              source.readUtf8()
            }
            Reply(it.code, text, it.headers)
          }
          continuation.resume(reply)
        } catch (e: Exception) {
          continuation.resumeWithException(e)
        }
      }
    })
  }
}

internal suspend fun Transport.fetch(request: Request, cap: Long): Reply =
  try { execute(request, cap) }
  catch (_: InterruptedIOException) { throw UpstreamException(UpstreamErrorCode.TIMEOUT) }
  catch (_: IOException) { throw UpstreamException(UpstreamErrorCode.NETWORK) }

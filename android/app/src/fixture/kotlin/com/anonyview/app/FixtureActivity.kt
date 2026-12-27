package com.anonyview.app

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.FrameMetrics
import android.view.Window
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.material3.Surface
import androidx.compose.runtime.remember
import com.anonyview.app.data.*
import com.anonyview.app.ui.AppRoot
import com.anonyview.app.ui.components.MediaLoaders
import com.anonyview.app.ui.theme.AnonyViewTheme
import kotlinx.coroutines.*
import okhttp3.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import org.json.JSONObject
import java.io.File
import java.util.UUID
import java.util.concurrent.atomic.AtomicLong

/** Included only in debug and personal builds. Neither HTTP path can ever open a socket. */
class FixtureActivity : ComponentActivity() {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private var visits = HistoryState()
  private var runId = UUID.randomUUID().toString()
  private val offline = OfflineTransport()
  private var frames = 0L
  private var totalFrameNanos = 0L
  private var worstFrameNanos = 0L
  private val mediaBytes = AtomicLong()
  private val frameListener = Window.OnFrameMetricsAvailableListener { _, metrics, _ ->
    val duration = metrics.getMetric(FrameMetrics.TOTAL_DURATION)
    if (duration > 0) {
      frames++
      totalFrameNanos += duration
      worstFrameNanos = maxOf(worstFrameNanos, duration)
    }
  }
  private val fixture by lazy {
    val history = History({ visits }, { visits = it })
    val store = FileCache(File(cacheDir, "fixtures/$runId"))
    val gate = RateGate<Reply>(scope)
    val transport = Transport { request, cap ->
      val start = SystemClock.elapsedRealtimeNanos()
      val reply = offline.execute(request, cap)
      val duration = SystemClock.elapsedRealtimeNanos() - start
      Log.i("AVFixture", "metadata status=${reply.status} bytes=${reply.body.toByteArray().size} ns=$duration depth=${gate.size}")
      reply
    }
    AnonyRepository(InstagramClient(gate, transport), store, history, trace = { operation, source ->
      Log.i("AVFixture", "cache operation=$operation result=$source")
    })
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    savedInstanceState?.getString("run")?.takeIf { runCatching { UUID.fromString(it) }.isSuccess }?.let { runId = it }
    offline.failOnce = savedInstanceState?.getBoolean("failOnce") ?: true
    enableEdgeToEdge()
    window.addOnFrameMetricsAvailableListener(frameListener, Handler(Looper.getMainLooper()))
    setContent {
      val media = remember { MediaLoaders(this, mediaClient { chain -> localMedia(chain.request()) }) }
      AnonyViewTheme { Surface { AppRoot(fixture, fixture = media) } }
    }
  }
  override fun onSaveInstanceState(outState: Bundle) {
    outState.putString("run", runId)
    outState.putBoolean("failOnce", offline.failOnce)
    super.onSaveInstanceState(outState)
  }

  override fun onStop() {
    val heap = Runtime.getRuntime().let { it.totalMemory() - it.freeMemory() }
    Log.i("AVFixture", "frames=$frames totalNs=$totalFrameNanos worstNs=$worstFrameNanos heapBytes=$heap mediaBytes=${mediaBytes.get()}")
    super.onStop()
  }

  override fun onDestroy() {
    window.removeOnFrameMetricsAvailableListener(frameListener)
    scope.cancel()
    super.onDestroy()
  }

  private fun localMedia(request: Request): Response {
    check(request.url.host == "fixture.cdninstagram.com")
    val movie = request.url.encodedPath == "/sample.mp4"
    val bytes = resources.openRawResource(if (movie) R.raw.sample else R.raw.still).use { it.readBytes() }
    val type = if (movie) "video/mp4" else "image/jpeg"
    val response = Response.Builder().request(request).protocol(Protocol.HTTP_1_1).message("Fixture")
      .header("Content-Type", type)
    val start = request.header("Range")?.substringAfter("bytes=")?.substringBefore("-")?.toIntOrNull()
    val body = if (start != null && start in bytes.indices) {
      response.code(206).header("Content-Range", "bytes $start-${bytes.lastIndex}/${bytes.size}")
      bytes.copyOfRange(start, bytes.size)
    } else {
      response.code(200)
      bytes
    }
    mediaBytes.addAndGet(body.size.toLong())
    return response.body(body.toResponseBody(type.toMediaType())).build()
  }
}

private const val STILL = "https://fixture.cdninstagram.com/still.jpg"
private const val MOVIE = "https://fixture.cdninstagram.com/sample.mp4"

internal class OfflineTransport : Transport {
  @Volatile var failOnce = true
  private fun html(payload: String) =
    Reply(200, """<script type="application/json">{"__bbox":{"result":{"data":$payload}}}</script>""")
  private fun connection(page: Int, reels: Boolean = false): String {
    val rows = (1..12).joinToString(",") {
      val index = (page - 1) * 12 + it
      val reel = reels || index % 3 == 2
      val code = if (reel) "R$index" else "P$index"
      val type = if (reel) 2 else if (index % 3 == 0) 8 else 1
      val kind = if (reel) "clips" else "feed"
      """{"node":{"code":"$code","media_type":$type,"product_type":"$kind","display_uri":"$STILL","taken_at":1760000000}}"""
    }
    return """{"edges":[$rows],"page_info":{"has_next_page":${page < 8},"end_cursor":"${page + 1}"}}"""
  }

  override suspend fun execute(request: Request, cap: Long): Reply {
    val path = request.url.encodedPath
    return when {
      path == "/" -> Reply(200, "anonymous", Headers.headersOf("Set-Cookie", "csrftoken=fixture; Path=/; Secure"))
      path == "/api/graphql" -> {
        val body = request.body as FormBody
        val variables = JSONObject(body.value(0))
        val next = variables.optString("after").toIntOrNull() ?: 1
        if (next == 2 && failOnce) { failOnce = false; return Reply(503) }
        if (variables.has("data")) Reply(200, """{"data":{"xdt_api__v1__clips__user__connection_v2":${connection(next, true)}}}""")
        else Reply(200, """{"data":{"node":{"id":"42","polaris_ordered_timeline_connection":${connection(next)}}}}""")
      }
      path == "/api/v1/feed/reels_media/" -> {
        val reel = request.url.queryParameter("reel_ids")
        if (reel !in listOf("42", "highlight:12345")) return Reply(404)
        Reply(200, """{"reels":{"$reel":{"items":[{"media_type":2,"video_url":"$MOVIE"},{"media_type":1,"display_uri":"$STILL"}]}}}""")
      }
      path.startsWith("/reel/") -> {
        val code = path.removePrefix("/reel/").removeSuffix("/")
        if (!code.matches(Regex("[PR][0-9]{1,2}"))) return Reply(404)
        val fields = when {
          code.startsWith("R") -> """"media_type":2,"product_type":"clips","video_url":"$MOVIE""""
          code.drop(1).toInt() % 3 == 0 -> """"media_type":8,"carousel_media":[{"display_uri":"$STILL"},{"video_url":"$MOVIE"}]"""
          else -> """"display_uri":"$STILL""""
        }
        html("""{"media":{"code":"$code","user":{"pk":"42"},"caption":"Offline sample • A local media fixture for the Android viewer.","like_count":1,"comment_count":2,$fields}}""")
      }
      path == "/sample/" || path == "/private/" || path == "/empty/" -> {
        val name = path.trim('/')
        val conn = if (name == "empty") """{"edges":[],"page_info":{"has_next_page":false}}""" else connection(1)
        html("""{"xig_user_by_username":{"username":"$name","id":"42","is_private":${name == "private"},"profile_pic_url":"$STILL","full_name":"Offline sample","is_verified":true,"media_count":96,"follower_count":1400,"following_count":8,"latest_reel_media":${System.currentTimeMillis()/1000},"lox_highlights_connection":{"edges":[{"node":{"id":"12345","title":"Local video","cover_media_thumbnail_url":"$STILL"}}]},"polaris_ordered_timeline_connection":$conn}}""")
      }
      else -> Reply(404)
    }
  }
}

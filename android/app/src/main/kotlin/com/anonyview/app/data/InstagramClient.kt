package com.anonyview.app.data

import com.anonyview.app.domain.extractPageData
import com.anonyview.app.domain.mergeUserBlocks
import com.anonyview.app.domain.timelineConnection
import com.anonyview.app.domain.toPage
import okhttp3.FormBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.concurrent.TimeUnit

enum class UpstreamErrorCode { NOT_FOUND, RATE_LIMITED, LOGIN_REQUIRED, BAD_RESPONSE }

class UpstreamException(
  val code: UpstreamErrorCode,
  message: String,
  val retryAfterMs: Long? = null,
) : Exception(message)

/**
 * Port of infra/instagram.ts: logged-out page fetches, GraphQL doc_id
 * pagination, anonymous web tokens, mobile reels_media.
 * All calls are paced through [RateGate]; bodies are size-capped; redirects
 * are followed only within instagram.com.
 */
class InstagramClient(
  private val gate: RateGate,
  private val okHttp: OkHttpClient = defaultClient(),
) {
  companion object {
    const val HOST = "https://www.instagram.com"
    private const val USER_AGENT =
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36"
    private const val EMPTY_COOKIES = "sessionid=; mid=; ig_pr=1; ig_vw=1920; csrftoken=; s_network=; ds_user_id="
    private const val HTML_CAP = 25 * 1024 * 1024
    private const val JSON_CAP = 10 * 1024 * 1024
    // doc_id constants recorded from the maintained Instaloader 4.16.1 source (Phase 0 spike).
    private const val DOC_POSTS_LOGGED_OUT = "28904005159232689"
    private const val DOC_REELS_TAB = "7845543455542541"

    fun defaultClient(): OkHttpClient =
      OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(35, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .callTimeout(45, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()
  }

  private fun readCapped(res: Response, label: String, capBytes: Int): String {
    val body = res.body ?: return ""
    return body.source().use { source ->
      val out = ByteArrayOutputStream()
      val buf = ByteArray(8192)
      var total = 0
      while (true) {
        val read = source.read(buf)
        if (read == -1) break
        total += read
        if (total > capBytes) {
          throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "$label response exceeded the size limit.")
        }
        out.write(buf, 0, read)
      }
      out.toString("UTF-8")
    }
  }

  private fun retryAfterMs(res: Response): Long? {
    val raw = res.header("Retry-After") ?: return null
    val secs = raw.toLongOrNull()
    if (secs != null && secs >= 0) return minOf(secs * 1000, 120_000L)
    val whenMs = runCatching { java.util.Date(raw).time }.getOrNull() ?: return null
    return maxOf(0L, minOf(whenMs - System.currentTimeMillis(), 120_000L))
  }

  private fun assertOk(res: Response, label: String) {
    if (res.code == 429) {
      throw UpstreamException(UpstreamErrorCode.RATE_LIMITED, "Instagram rate-limited this address.", retryAfterMs(res))
    }
    if (!res.isSuccessful) {
      throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "$label returned HTTP ${res.code}.")
    }
  }

  private fun execute(request: Request, label: String): Response {
    try {
      return okHttp.newCall(request).execute()
    } catch (e: Exception) {
      throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "$label request failed: ${e.message}")
    }
  }

  private fun jsonObject(res: Response, label: String): JSONObject {
    val text = readCapped(res, label, JSON_CAP)
    val json =
      try {
        JSONObject(text)
      } catch (_: Exception) {
        throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "$label returned a non-object payload.")
      }
    return json
  }

  private fun isLoginLocation(location: String, base: String): Boolean =
    try {
      java.net.URL(java.net.URL(base), location).path.contains("/accounts/login")
    } catch (_: Exception) {
      location.contains("/accounts/login")
    }

  private fun fetchInstagramPage(initialPath: String): String {
    var path = initialPath
    for (hop in 0..3) {
      val url = "$HOST/$path"
      val request =
        Request.Builder()
          .url(url)
          .header("User-Agent", USER_AGENT)
          .header("Accept", "text/html")
          .header("Accept-Language", "en-US,en;q=0.9")
          .header("Sec-Fetch-Dest", "document")
          .header("Sec-Fetch-Mode", "navigate")
          .header("Sec-Fetch-Site", "none")
          .header("Cookie", EMPTY_COOKIES)
          .get()
          .build()
      val res = execute(request, "Instagram page")
      res.use {
        when {
          res.code == 404 ->
            throw UpstreamException(UpstreamErrorCode.NOT_FOUND, "Instagram returned 404 for that page.")
          res.code == 429 ->
            throw UpstreamException(
              UpstreamErrorCode.RATE_LIMITED,
              "Instagram rate-limited this address. Cached copies still work.",
              retryAfterMs(res),
            )
          res.code in 300..399 -> {
            val location = res.header("Location") ?: ""
            if (location.isNotEmpty() && isLoginLocation(location, url)) {
              throw UpstreamException(UpstreamErrorCode.LOGIN_REQUIRED, "Instagram requires login for that page.")
            }
            if (location.isEmpty() || hop == 3) {
              throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "Instagram redirected (${res.code}).")
            }
            val next =
              try {
                java.net.URL(java.net.URL(url), location)
              } catch (_: Exception) {
                throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "Instagram redirected (${res.code}).")
              }
            if (next.host != "www.instagram.com" && next.host != "instagram.com") {
              throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "Instagram redirected (${res.code}) off-site.")
            }
            path = next.path.trimStart('/') + if (next.query != null) "?${next.query}" else ""
          }
          res.code != 200 -> assertOk(res, "Instagram page")
          else -> return readCapped(res, "Instagram page", HTML_CAP)
        }
      }
    }
    throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "Instagram redirected too many times.")
  }

  private suspend fun fetchPageHtml(path: String): String = gate.run("page:$path") { fetchInstagramPage(path) }

  data class ProfileBundle(val user: JSONObject, val datas: List<JSONObject>)

  suspend fun getProfileBundle(username: String): ProfileBundle {
    val html = fetchPageHtml("$username/")
    val datas = extractPageData(html)
    if (datas.isEmpty()) {
      throw UpstreamException(
        UpstreamErrorCode.BAD_RESPONSE,
        "That profile page contained no embedded data. It may require login or be a challenge page.",
      )
    }
    val user = mergeUserBlocks(datas, username)
    val returnedName = user.optString("username", "").lowercase()
    fun idOk(v: Any?): Boolean = v is String && v.isNotEmpty()
    if (!idOk(user.opt("pk")) && !idOk(user.opt("id"))) {
      throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "Profile \"$username\" was not in the page data. It may require login.")
    }
    if (returnedName.isEmpty()) {
      throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "Profile \"$username\" was not in the page data. It may require login.")
    }
    if (returnedName != username) {
      throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "The profile page data was for a different account than requested.")
    }
    return ProfileBundle(user, datas)
  }

  suspend fun getPostData(code: String): List<JSONObject> {
    // WHY: logged-out /p/ pages return a shell; /reel/ pages embed full media for every type.
    val html = fetchPageHtml("reel/$code/")
    val datas = extractPageData(html)
    if (datas.isEmpty()) {
      throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "That post page contained no embedded media data.")
    }
    return datas
  }

  fun firstPostsPage(bundle: ProfileBundle) = toPage(timelineConnection(bundle.datas, bundle.user))

  // ---- anonymous web tokens (memory only, singleflight by lock, invalidated on 429) ----

  private data class WebTokens(val csrftoken: String, val cookie: String, val lsd: String?, val fbDtsg: String?, val fetchedAt: Long)

  private var tokensCache: WebTokens? = null

  fun invalidateWebTokens() {
    synchronized(this) { tokensCache = null }
  }

  private fun fetchWebTokens(): WebTokens {
    var url = "$HOST/"
    var res: Response? = null
    for (hop in 0..3) {
      val request =
        Request.Builder().url(url).header("User-Agent", USER_AGENT).header("Accept", "text/html").get().build()
      val r = execute(request, "Instagram home")
      if (r.code in 300..399) {
        val location = r.header("Location") ?: ""
        r.close()
        if (location.isEmpty() || hop == 3) throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "Instagram home redirected unexpectedly.")
        val next =
          try {
            java.net.URL(java.net.URL(url), location)
          } catch (_: Exception) {
            throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "Instagram home redirected unexpectedly.")
          }
        if (next.host != "www.instagram.com" && next.host != "instagram.com") {
          throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "Instagram home redirected off-site.")
        }
        url = next.toString()
        continue
      }
      res = r
      break
    }
    val response = res ?: throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "Instagram home request failed.")
    response.use {
      assertOk(response, "Instagram home")
      val html = readCapped(response, "Instagram home", HTML_CAP)
      val cookie =
        response.headers.values("Set-Cookie").mapNotNull { it.substringBefore(';').takeIf { s -> s.isNotBlank() } }.joinToString("; ")
      val csrf = Regex("""(?:^|;\s*)csrftoken=([^;]+)""").find(cookie)?.groupValues?.getOrNull(1) ?: ""
      if (csrf.isEmpty() || cookie.isEmpty()) {
        throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "Instagram home did not issue a usable anonymous session.")
      }
      val lsd = Regex(""""LSD",\[\],\{[^}]*"token":"([^"]+)"""").find(html)?.groupValues?.getOrNull(1)
      val dtsg = Regex(""""DTSGInitialData",\[\],\{[^}]*"token":"([^"]+)"""").find(html)?.groupValues?.getOrNull(1)
      return WebTokens(csrf, cookie, lsd, dtsg, System.currentTimeMillis())
    }
  }

  private fun webTokens(): WebTokens {
    synchronized(this) {
      val cached = tokensCache
      if (cached != null && System.currentTimeMillis() - cached.fetchedAt < 10 * 60 * 1000) return cached
      val fresh = fetchWebTokens()
      tokensCache = fresh
      return fresh
    }
  }

  private suspend fun graphqlWebApi(docId: String, variables: JSONObject, referer: String): JSONObject =
    gate.run("gql:$docId:$variables") {
      val tokens = webTokens()
      val body =
        FormBody.Builder()
          .add("variables", variables.toString())
          .add("doc_id", docId)
          .add("server_timestamps", "true")
          .apply {
            tokens.lsd?.let { add("lsd", it) }
            tokens.fbDtsg?.let { add("fb_dtsg", it) }
          }
          .build()
      val request =
        Request.Builder()
          .url("$HOST/api/graphql")
          .header("User-Agent", USER_AGENT)
          .header("Content-Type", "application/x-www-form-urlencoded")
          .header("Cookie", tokens.cookie)
          .header("X-CSRFToken", tokens.csrftoken)
          .header("X-FB-LSD", tokens.lsd ?: "")
          .header("Referer", referer)
          .header("Sec-Fetch-Dest", "empty")
          .header("Sec-Fetch-Mode", "cors")
          .header("Sec-Fetch-Site", "same-origin")
          .post(body)
          .build()
      val res = execute(request, "GraphQL")
      res.use {
        if (res.code in 300..399) throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "GraphQL redirected unexpectedly.")
        assertOk(res, "GraphQL")
        jsonObject(res, "GraphQL")
      }
    }

  private fun connectionAt(root: JSONObject, path: List<String>): JSONObject? {
    var cur: Any? = root
    for (k in path) {
      cur = (cur as? JSONObject)?.opt(k) ?: return null
    }
    return cur as? JSONObject
  }

  private fun graphqlErrorKind(payload: JSONObject): UpstreamException? {
    val errors = payload.optJSONArray("errors") ?: return null
    if (errors.length() == 0) return null
    val text = (0 until errors.length()).joinToString(" ") { errors.opt(it)?.toString() ?: "" }.lowercase()
    return if (Regex("rate|throttl|too many|try again later").containsMatchIn(text)) {
      UpstreamException(UpstreamErrorCode.RATE_LIMITED, "Instagram rate-limited this address.")
    } else {
      UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "Instagram GraphQL returned errors (the query may have rotated).")
    }
  }

  private suspend fun gqlPage(
    docId: String,
    variables: JSONObject,
    referer: String,
    path: List<String>,
    missing: String,
  ): com.anonyview.app.domain.PageDTO {
    val payload = graphqlWebApi(docId, variables, referer)
    val conn = connectionAt(payload, path) ?: throw (graphqlErrorKind(payload) ?: UpstreamException(UpstreamErrorCode.BAD_RESPONSE, missing))
    return toPage(conn)
  }

  private fun assertNumericId(id: String, label: String) {
    if (!Regex("""^\d{1,32}$""").matches(id)) {
      throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "Missing a valid numeric $label for pagination.")
    }
  }

  suspend fun postsPage(pageId: String, username: String, after: String?) = run {
    assertNumericId(pageId, "page id")
    val variables = JSONObject().apply {
      put("id", pageId)
      put("first", 12)
      put("__relay_internal__pv__PolarisSEOIsCrawlerrelayprovider", false)
      if (after != null) put("after", after)
    }
    gqlPage(DOC_POSTS_LOGGED_OUT, variables, "$HOST/$username/", listOf("data", "node", "polaris_ordered_timeline_connection"), "Logged-out posts pagination returned no timeline connection.")
  }

  suspend fun reelsPage(userId: String, username: String, after: String?) = run {
    assertNumericId(userId, "user id")
    val variables = JSONObject().apply {
      put("data", JSONObject().apply {
        put("page_size", 12)
        put("include_feed_video", true)
        put("target_user_id", userId)
      })
      put("first", 12)
      if (after != null) put("after", after)
    }
    gqlPage(DOC_REELS_TAB, variables, "$HOST/$username/reels/", listOf("data", "xdt_api__v1__clips__user__connection_v2"), "Reels tab query returned no connection.")
  }

  private fun iphoneHeaders(): Map<String, String> =
    mapOf(
      "User-Agent" to
        "Instagram 361.0.0.35.82 (iPad13,8; iOS 18_0; en_US; en-US; scale=2.00; 2048x2732; 674117118) AppleWebKit/420+",
      "x-ads-opt-out" to "1",
      "x-bloks-is-panorama-enabled" to "true",
      "x-bloks-version-id" to "16b7bd25c6c06886d57c4d455265669345a2d96625385b8ee30026ac2dc5ed97",
      "x-fb-client-ip" to "True",
      "x-fb-connection-type" to "wifi",
      "x-fb-http-engine" to "Liger",
      "x-fb-server-cluster" to "True",
      "x-fb" to "1",
      "x-ig-abr-connection-speed-kbps" to "2",
      "x-ig-app-id" to "124024574287414",
      "x-ig-app-locale" to "en-US",
      "x-ig-bandwidth-speed-kbps" to "0.000",
      "x-ig-capabilities" to "36r/F/8=",
      "x-ig-connection-speed" to "8192kbps",
      "x-ig-connection-type" to "WiFi",
      "x-ig-device-locale" to "en-US",
      "x-ig-mapped-locale" to "en-US",
      "x-ig-timezone-offset" to "0",
      "x-ig-www-claim" to "0",
      "x-pigeon-session-id" to java.util.UUID.randomUUID().toString(),
      "x-pigeon-rawclienttime" to "${System.currentTimeMillis() / 1000.0}",
      "x-tigon-is-retry" to "False",
      "x-whatsapp" to "0",
    )

  suspend fun getReelsMedia(reelId: String): JSONObject {
    if (!Regex("""^(highlight:)?\d{1,32}$""").matches(reelId)) {
      throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "Invalid reel id.")
    }
    return gate.run("reels-media:$reelId") {
      val tokens = webTokens()
      val request =
        Request.Builder()
          .url("$HOST/api/v1/feed/reels_media/?reel_ids=${java.net.URLEncoder.encode(reelId, "UTF-8")}")
          .apply {
            iphoneHeaders().forEach { (k, v) -> header(k, v) }
            header("Cookie", tokens.cookie)
          }
          .get()
          .build()
      val res = execute(request, "Reels media")
      res.use {
        if (res.code in 300..399) throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE, "Reels media redirected unexpectedly.")
        assertOk(res, "Reels media")
        jsonObject(res, "Reels media")
      }
    }
  }
}

package com.anonyview.app.data

import com.anonyview.app.domain.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.json.JSONException
import org.json.JSONObject
import java.net.URI
import java.util.concurrent.ConcurrentHashMap

private const val BROWSER =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36"
private const val HOST = "https://www.instagram.com"
private const val HTML_CAP = 25L * 1024 * 1024
private const val JSON_CAP = 10L * 1024 * 1024
private const val DISPLAY_PREFERENCES = "ig_pr=1; ig_vw=1920"
private const val TOKEN_TTL = 600_000L

/** Only the anonymous CSRF cookie, for this exact HTTPS origin and path. */
internal fun anonymousCookie(headers: Headers, origin: HttpUrl, now: Long): Cookie? {
  if (!origin.isHttps || origin.port != 443 || origin.host != "www.instagram.com") return null
  return Cookie.parseAll(origin, headers)
    .lastOrNull { it.name == "csrftoken" }
    ?.takeIf { it.value.matches(Regex("[A-Za-z0-9_-]{1,256}")) && it.expiresAt > now && it.path == "/" }
}

internal fun redirect(base: HttpUrl, location: String?): HttpUrl {
  val invalid = UpstreamException(UpstreamErrorCode.BAD_RESPONSE)
  val uri = try { URI(base.toString()).resolve(location?.takeIf { it.isNotBlank() } ?: throw invalid) }
    catch (_: IllegalArgumentException) { throw invalid }
  if (uri.scheme != "https" || uri.host !in setOf("www.instagram.com", "instagram.com") ||
    uri.port !in listOf(-1, 443) || uri.rawUserInfo != null || uri.rawFragment != null) throw invalid
  if (uri.path.startsWith("/accounts/login")) throw UpstreamException(UpstreamErrorCode.LOGIN_REQUIRED)
  return uri.toString().toHttpUrl()
}

internal fun payloadError(payload: JSONObject): UpstreamErrorCode? {
  val errors = payload.optJSONArray("errors")
  val malformed = !payload.isNull("errors") && errors == null
  if (!malformed && (errors == null || errors.length() == 0) &&
    payload.opt("status") != "fail" && payload.isNull("error")) return null
  val failures = buildList {
    add(payload)
    payload.optJSONObject("error")?.let { add(it) }
    if (errors != null) for (index in 0 until minOf(100, errors.length())) {
      errors.optJSONObject(index)?.let { add(it) }
    }
  }
  val codes = failures.flatMap {
    listOf(it.opt("code"), it.optJSONObject("extensions")?.opt("code"), it.opt("error_type"), it.opt("message"))
      .filter { code -> code is Number || code is String }
      .map { code -> code.toString().trim().lowercase() }
  }
  return when {
    codes.any { it in setOf("login_required", "login required", "unauthenticated", "401") } -> UpstreamErrorCode.LOGIN_REQUIRED
    codes.any { it in setOf("forbidden", "permission_denied", "403") } -> UpstreamErrorCode.DENIED
    codes.any { it in setOf("not_found", "404") } -> UpstreamErrorCode.NOT_FOUND
    malformed || (errors?.length() ?: 0) > 100 -> UpstreamErrorCode.BAD_RESPONSE
    codes.any { it in setOf("429", "rate_limited", "rate_limit_exceeded", "throttled", "too_many_requests", "too many requests") } -> UpstreamErrorCode.RATE_LIMITED
    else -> UpstreamErrorCode.BAD_RESPONSE
  }
}

/** Logged-out query contract v1. Stop using a missing operation for this app session. */
internal enum class QueryV1(val docId: String, val connection: String) {
  POSTS("28904005159232689", "polaris_ordered_timeline_connection"),
  REELS("7845543455542541", "xdt_api__v1__clips__user__connection_v2")
}

class InstagramClient(
  private val gate: RateGate<Reply>,
  private val transport: Transport,
  private val now: () -> Long = System::currentTimeMillis,
) {
  private val disabled = ConcurrentHashMap.newKeySet<QueryV1>()
  private class Tokens(val csrf: Cookie, val lsd: String?, val issued: Long)
  @Volatile private var tokens: Tokens? = null
  private val bootstrap = Mutex()

  private fun valid(token: Tokens, time: Long) = time - token.issued in 0 until TOKEN_TTL && time < token.csrf.expiresAt

  private suspend fun dispatch(key: String, request: Request, token: Tokens? = null, redirects: Boolean = false): Reply =
    gate.run(key) {
      try {
        // The previous dispatch may have invalidated a token after this request queued.
        if (token != null && (tokens !== token || !valid(token, now()))) throw UpstreamException(UpstreamErrorCode.BUSY)
        val json = token != null
        val reply = transport.fetch(request, if (json) JSON_CAP else HTML_CAP)
        val wait = retryAfterMs(reply.headers["Retry-After"], now())
        when (reply.status) {
          200 -> {
            if (reply.body.isBlank()) throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE)
            if (json) payloadError(parseJson(reply.body))?.let { throw UpstreamException(it) }
          }
          301, 302, 303, 307, 308 -> {
            redirect(request.url, reply.headers["Location"])
            if (!redirects) throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE)
          }
          401 -> throw UpstreamException(UpstreamErrorCode.LOGIN_REQUIRED)
          403 -> throw UpstreamException(UpstreamErrorCode.DENIED)
          404, 410 -> throw UpstreamException(UpstreamErrorCode.NOT_FOUND)
          429 -> throw UpstreamException(UpstreamErrorCode.RATE_LIMITED, wait)
          in 500..599 -> throw UpstreamException(UpstreamErrorCode.UPSTREAM, wait)
          else -> throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE)
        }
        reply
      } catch (e: UpstreamException) {
        if (e.code in setOf(UpstreamErrorCode.RATE_LIMITED, UpstreamErrorCode.LOGIN_REQUIRED, UpstreamErrorCode.DENIED)) tokens = null
        throw e
      }
    }

  private fun parseJson(body: String): JSONObject =
    try { boundedObject(body) ?: throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE) }
    catch (_: JSONException) { throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE) }

  private suspend fun html(path: String): Pair<HttpUrl, Reply> {
    var url = "$HOST/$path".toHttpUrl()
    repeat(4) {
      val request = Request.Builder().url(url).header("User-Agent", BROWSER).header("Accept", "text/html")
        .apply {
          // Public document navigation is distinct from anonymous CSRF bootstrap.
          if (path.isNotEmpty()) {
            header("Accept-Language", "en-US,en;q=0.9")
            header("Sec-Fetch-Dest", "document")
            header("Sec-Fetch-Mode", "navigate")
            header("Sec-Fetch-Site", "none")
            header("Cookie", DISPLAY_PREFERENCES)
          }
        }.build()
      val reply = dispatch("html:${path.isEmpty()}:$url", request, redirects = true)
      if (reply.status == 200) return url to reply
      url = redirect(url, reply.headers["Location"])
    }
    throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE)
  }

  suspend fun profile(username: String): Pair<ProfileDTO, PageDTO> {
    val data = extractPageData(html("$username/").second.body)
    val user = mergeUserBlocks(data, username)
    val profile = toProfile(user, now())
    if (profile.username != username || profile.userId.isBlank() || profile.pageId.isBlank()) {
      throw UpstreamException(UpstreamErrorCode.UNKNOWN_OWNER)
    }
    val page = if (profile.visibility == Visibility.PUBLIC) toPage(timelineConnection(data, user)) else toPage(null)
    return profile to page
  }

  suspend fun post(code: String, expected: Owner?): MediaDetailDTO {
    val data = extractPageData(html("reel/$code/").second.body)
    val node = findMediaObject(data, code) ?: throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE)
    val author = node.optJSONObject("user") ?: node.optJSONObject("owner")
    if (author != null) {
      if (author.has("is_private") && toProfile(author, now()).visibility != Visibility.PUBLIC) {
        throw UpstreamException(UpstreamErrorCode.DENIED)
      }
      if (expected != null && ((author.has("username") && author.opt("username") != expected.username) ||
          (author.has("pk") && decimalId(author.opt("pk")) != expected.userId))) {
        throw UpstreamException(UpstreamErrorCode.UNKNOWN_OWNER)
      }
    }
    val detail = toMediaDetail(node)
    if (detail.code != code || detail.items.all { it.type == "missing" }) throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE)
    return detail
  }

  private suspend fun webTokens(): Tokens = bootstrap.withLock {
    tokens?.takeIf { valid(it, now()) }?.let { return it }
    val (url, reply) = html("")
    val csrf = anonymousCookie(reply.headers, url, now()) ?: throw UpstreamException(UpstreamErrorCode.BAD_RESPONSE)
    val lsd = Regex(""""LSD",\[\],\{[^}]*"token":"([A-Za-z0-9_-]{1,256})"""").find(reply.body)?.groupValues?.get(1)
    Tokens(csrf, lsd, now()).also { tokens = it }
  }

  private suspend fun api(key: String, build: Request.Builder.(Tokens) -> Unit): JSONObject {
    val token = webTokens()
    val request = Request.Builder().header("Cookie", "csrftoken=${token.csrf.value}").apply { build(token) }.build()
    return parseJson(dispatch(key, request, token).body)
  }

  suspend fun page(owner: Owner, tab: TabName, after: String?): PageDTO {
    val query = when (tab) {
      TabName.POSTS -> QueryV1.POSTS
      TabName.REELS -> QueryV1.REELS
      TabName.TAGGED -> throw UpstreamException(UpstreamErrorCode.UNSUPPORTED)
    }
    if (query in disabled) throw UpstreamException(UpstreamErrorCode.UNSUPPORTED)
    val variables = JSONObject().put("first", 12)
    if (query == QueryV1.POSTS) {
      variables.put("id", owner.pageId).put("__relay_internal__pv__PolarisSEOIsCrawlerrelayprovider", false)
    } else {
      variables.put("data", JSONObject().put("page_size", 12).put("include_feed_video", true).put("target_user_id", owner.userId))
    }
    if (after != null) variables.put("after", after)
    val payload = api("v1:$query:$owner:$variables") { token ->
      val form = FormBody.Builder().add("variables", variables.toString()).add("doc_id", query.docId).add("server_timestamps", "true")
      token.lsd?.let { form.add("lsd", it); header("X-FB-LSD", it) }
      url("$HOST/api/graphql").header("User-Agent", BROWSER).header("X-CSRFToken", token.csrf.value)
        .header("Accept", "application/json")
        .header("Accept-Language", "en-US,en;q=0.9")
        .header("Sec-Fetch-Dest", "empty")
        .header("Sec-Fetch-Mode", "cors")
        .header("Sec-Fetch-Site", "same-origin")
        .header("Cookie", "csrftoken=${token.csrf.value}; $DISPLAY_PREFERENCES")
        .header("Referer", "$HOST/${owner.username}/" + if (tab == TabName.REELS) "reels/" else "").post(form.build())
    }
    val data = payload.optJSONObject("data")
    val wrapper = if (query == QueryV1.POSTS) data?.optJSONObject("node") else data
    if (tab == TabName.POSTS && wrapper?.has("id") == true && decimalId(wrapper.opt("id")) != owner.pageId) {
      throw UpstreamException(UpstreamErrorCode.UNKNOWN_OWNER)
    }
    val connection = wrapper?.optJSONObject(query.connection)
    if (connection?.optJSONArray("edges") == null) {
      if (wrapper != null && !wrapper.has(query.connection)) disabled.add(query)
      throw UpstreamException(UpstreamErrorCode.UNSUPPORTED)
    }
    return toPage(connection)
  }

  suspend fun stories(reelId: String): JSONObject {
    require(decimalId(reelId.removePrefix("highlight:")) != null)
    return api("stories:$reelId") {
      url("$HOST/api/v1/feed/reels_media/".toHttpUrl().newBuilder().addQueryParameter("reel_ids", reelId).build())
      header("User-Agent", "Instagram 361.0.0.35.82")
      header("x-ig-app-id", "124024574287414")
    }
  }
}

package com.anonyview.app.domain

import java.net.URI
import java.net.URLDecoder

class InputError(message: String) : Exception(message)

private val RESERVED = setOf(
  "explore", "accounts", "direct", "reel", "reels", "p", "tv", "stories", "share", "about", "legal",
  "login", "signup", "help", "meta", "threads", "developer", "privacy", "terms",
)
const val MAX_INPUT_LENGTH = 2048
private val USERNAME_RE = Regex("^[a-zA-Z0-9._]{1,30}$")
val CODE_RE = Regex("^[A-Za-z0-9_-]{1,64}$")
private val DECIMAL_RE = Regex("[0-9]{1,32}")
const val MAX_EXACT = 9_007_199_254_740_991L

fun decimalId(value: Any?, min: Int = 1): String? {
  val id = when (value) {
    is String -> value
    is Int, is Long -> value.toString().takeIf { it.toLong() in 1..MAX_EXACT }
    else -> null
  } ?: return null
  return id.takeIf { it.length >= min && DECIMAL_RE.matches(it) && it.any { c -> c != '0' } }
}

fun validCursor(value: String) = value.length <= 1024 && value.isNotBlank() && value.none { it.code < 32 || it.code == 127 }

fun safeDecodeSegment(raw: String): String {
  val decoded = try { URLDecoder.decode(raw.replace("+", "%2B"), "UTF-8") }
    catch (_: IllegalArgumentException) { throw InputError("Invalid URL encoding.") }
  if ('\uFFFD' in decoded) throw InputError("Invalid URL encoding.")
  return decoded
}

fun assertValidUsername(raw: String): String {
  if (!USERNAME_RE.matches(raw)) throw InputError("Use 1–30 letters, numbers, dots or underscores.")
  if (raw.startsWith(".") || raw.endsWith(".") || raw.contains("..")) throw InputError("Dots cannot lead, trail or repeat.")
  val lower = raw.lowercase()
  if (lower in RESERVED) throw InputError("Enter a profile username.")
  return lower
}

fun parseCode(raw: String): String {
  if (!CODE_RE.matches(raw)) throw InputError("Invalid post code.")
  return raw
}

fun parseInput(rawInput: String): ParsedInput {
  if (rawInput.length > MAX_INPUT_LENGTH) throw InputError("This link is too long.")
  val raw = rawInput.trim()
  if (raw.isEmpty()) throw InputError("Enter a username or an Instagram profile, post or reel link.")
  val scheme = Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(raw)
  if (!scheme && !Regex("""^(www\.)?instagram\.com(/|$)""", RegexOption.IGNORE_CASE).containsMatchIn(raw)) {
    return ParsedInput.Profile(assertValidUsername(raw.removePrefix("@")))
  }
  val invalid = InputError("Unsupported Instagram link.")
  val uri = try { URI((if (scheme) raw else "https://$raw").substringBefore('?').substringBefore('#')) }
    catch (_: java.net.URISyntaxException) { throw invalid }
  if (uri.rawAuthority?.lowercase() !in setOf("instagram.com", "www.instagram.com")) throw invalid
  val path = uri.rawPath ?: throw invalid
  val parts = path.removePrefix("/").removeSuffix("/").split('/').map(::safeDecodeSegment)
  val first = parts.first().lowercase()
  val second = parts.getOrNull(1).orEmpty()
  return when (first) {
    "p", "reel", "reels", "tv" -> {
      if (parts.size != 2) throw invalid
      if (first == "p") ParsedInput.Post(parseCode(second)) else ParsedInput.Reel(parseCode(second))
    }
    "stories" -> {
      if (second.equals("highlights", true) || parts.size > 3 || (parts.size == 3 && !DECIMAL_RE.matches(parts[2]))) throw invalid
      ParsedInput.Profile(assertValidUsername(second))
    }
    else -> {
      if (parts.size != 1 && !(parts.size == 2 && second == "reels")) throw invalid
      ParsedInput.Profile(assertValidUsername(first))
    }
  }
}

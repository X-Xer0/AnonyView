package com.anonyview.app.domain

import java.net.URLDecoder
import java.net.URI

/** Port of shared/input.ts — the single input parser. Throws InputError, never raw URI errors. */
class InputError(message: String) : Exception(message)

private val RESERVED =
  setOf(
    "explore", "accounts", "direct", "reel", "reels", "p", "tv", "stories", "about", "legal",
    "login", "signup", "help", "meta", "threads", "developer", "privacy", "terms",
  )

private val USERNAME_RE = Regex("^[a-zA-Z0-9._]{1,30}$")
private val CODE_RE = Regex("^[A-Za-z0-9_-]{1,64}$")

/** Percent-decode one path segment; malformed escapes become InputError. */
fun safeDecodeSegment(raw: String): String =
  try {
    URLDecoder.decode(raw, "UTF-8")
  } catch (e: Exception) {
    throw InputError("Malformed percent-encoding in \"$raw\".")
  }

fun assertValidUsername(raw: String): String {
  if (!USERNAME_RE.matches(raw)) {
    throw InputError("Invalid username \"$raw\". Use letters, numbers, dots, and underscores only.")
  }
  if (raw.startsWith(".") || raw.endsWith(".") || raw.contains("..")) {
    throw InputError("Invalid username \"$raw\". Dots cannot lead, trail, or repeat.")
  }
  val lower = raw.lowercase()
  if (lower in RESERVED) {
    throw InputError("\"$raw\" is an Instagram page, not a profile.")
  }
  return lower
}

fun parseCode(raw: String, label: String): String {
  if (!CODE_RE.matches(raw)) {
    throw InputError("Invalid $label code \"$raw\".")
  }
  return raw
}

fun parseInput(rawInput: String): ParsedInput {
  val raw = rawInput.trim()
  if (raw.isEmpty()) {
    throw InputError("Enter a username or an Instagram profile, post, or reel URL.")
  }

  val lowerRaw = raw.lowercase()
  val looksLikeUrl =
    lowerRaw.startsWith("http://") || lowerRaw.startsWith("https://") ||
      lowerRaw.startsWith("www.instagram.com") || lowerRaw.startsWith("instagram.com")

  if (looksLikeUrl) {
    val withScheme = if (lowerRaw.startsWith("http://") || lowerRaw.startsWith("https://")) raw else "https://$raw"
    val uri =
      try {
        URI(withScheme)
      } catch (e: Exception) {
        throw InputError("Could not parse that URL: $raw")
      }
    val host = (uri.host ?: "").lowercase().removePrefix("www.")
    if (host != "instagram.com") {
      throw InputError("Only instagram.com links work here. Got host \"${uri.host}\".")
    }
    val segments = (uri.path ?: "").split("/").filter { it.isNotEmpty() }
    val firstRaw = segments.getOrNull(0) ?: ""
    val first = firstRaw.lowercase()
    if (first == "p" || first == "reel" || first == "reels" || first == "tv") {
      val code = parseCode(safeDecodeSegment(segments.getOrNull(1) ?: ""), "post")
      return if (first == "p") ParsedInput.Post(code) else ParsedInput.Reel(code)
    }
    if (first == "stories") {
      return ParsedInput.Profile(assertValidUsername(safeDecodeSegment(segments.getOrNull(1) ?: "")))
    }
    if (first.isNotEmpty()) {
      return ParsedInput.Profile(assertValidUsername(safeDecodeSegment(firstRaw)))
    }
    throw InputError("That Instagram URL does not name a profile, post, or reel.")
  }

  if (raw.contains("/") || raw.contains("\\") || raw.any { it.isWhitespace() }) {
    throw InputError("Enter a plain username, or a full instagram.com URL.")
  }
  val stripped = raw.removePrefix("@")
  return ParsedInput.Profile(assertValidUsername(stripped))
}

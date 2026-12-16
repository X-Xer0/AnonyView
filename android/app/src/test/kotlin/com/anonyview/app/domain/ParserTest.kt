package com.anonyview.app.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class ParserTest {
  @Test fun plainUsername() {
    assertEquals(ParsedInput.Profile("nasa"), parseInput("nasa"))
    assertEquals(ParsedInput.Profile("nasa"), parseInput("@NASA"))
  }

  @Test fun profileUrls() {
    assertEquals(ParsedInput.Profile("nasa"), parseInput("https://www.instagram.com/Nasa/?utm_source=ig"))
    assertEquals(ParsedInput.Profile("nasa"), parseInput("instagram.com/nasa/reels/"))
    assertEquals(ParsedInput.Profile("nasa"), parseInput("https://www.instagram.com/stories/nasa/17900000000000001/"))
  }

  @Test fun postAndReelUrls() {
    assertEquals(ParsedInput.Post("AbC123_-x"), parseInput("https://www.instagram.com/p/AbC123_-x/"))
    assertEquals(ParsedInput.Reel("AbC123_-x"), parseInput("https://www.instagram.com/reel/AbC123_-x/?igsh=abc"))
    assertEquals(ParsedInput.Reel("AbC-1_2"), parseInput("https://www.instagram.com/reels/AbC-1_2/"))
    assertEquals(ParsedInput.Reel("AbC123"), parseInput("https://www.instagram.com/tv/AbC123/"))
    assertEquals(ParsedInput.Post("AbC-123"), parseInput("https://www.instagram.com/p/AbC%2D123/"))
  }

  @Test fun rejectionsAreInputErrors() {
    val bad =
      listOf(
        "",
        "   ",
        "explore",
        "https://example.com/nasa/",
        "https://instagram.com.evil.com/nasa/",
        "bad..name",
        ".lead",
        "trail.",
        "has space",
        "a/b",
        "https://www.instagram.com/",
        "https://www.instagram.com/p/bad code!/",
        "user-name",
        "a".repeat(31),
      )
    for (input in bad) {
      assertThrows("input=$input", InputError::class.java) { parseInput(input) }
    }
  }

  @Test fun malformedPercentEncodingIsInputErrorNotUriError() {
    assertThrows(InputError::class.java) { parseInput("https://www.instagram.com/%E0%A4%A/") }
    assertThrows(InputError::class.java) { parseInput("https://www.instagram.com/stories/%E0%A4%A/123/") }
  }

  @Test fun lengthBoundaries() {
    assertEquals(ParsedInput.Profile("a".repeat(30)), parseInput("a".repeat(30)))
    assertEquals(ParsedInput.Post("a".repeat(64)), parseInput("https://www.instagram.com/p/${"a".repeat(64)}/"))
  }
}

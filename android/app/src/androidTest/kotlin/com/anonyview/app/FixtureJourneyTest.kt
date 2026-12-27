package com.anonyview.app

import android.content.pm.ActivityInfo
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.lifecycle.Lifecycle
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Uses local metadata and bytes supplied by FixtureActivity. No device settings are changed. */
@RunWith(AndroidJUnit4::class)
class FixtureJourneyTest {
  @get:Rule val compose = createAndroidComposeRule<FixtureActivity>()

  private fun waitFor(matcher: SemanticsMatcher): SemanticsNodeInteraction {
    compose.waitUntil(timeoutMillis = 15_000) { compose.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty() }
    return compose.onNode(matcher)
  }

  private fun search(value: String) {
    compose.onNode(hasSetTextAction()).performTextInput(value)
    compose.onNodeWithText("View").performScrollTo().performClick()
  }

  @Test fun validationClearAndPrivateProfile() {
    search("bad..name")
    compose.onNodeWithText("Dots cannot lead, trail or repeat.").assertExists()
    compose.onNodeWithContentDescription("Clear search").performClick()
    compose.onNodeWithText("Dots cannot lead, trail or repeat.").assertDoesNotExist()
    search("private")
    waitFor(hasText("This profile is private.", substring = true)).assertExists()
    compose.onNodeWithText("Posts").assertDoesNotExist()
    compose.onNodeWithText("Check story").assertDoesNotExist()
  }

  @Test fun tabOwnerAndRouteSurviveRecreationAndBack() {
    search("sample")
    waitFor(hasText("Posts")).assertIsSelected()
    compose.onNodeWithText("Reels").performClick()
    waitFor(hasContentDescription("Open reel 1,", substring = true)).performClick()
    waitFor(hasContentDescription("Unmute")).performClick()
    compose.onNodeWithContentDescription("Mute").performClick()
    compose.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
    compose.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
    waitFor(hasContentDescription("Unmute"))
    compose.activityRule.scenario.recreate()
    waitFor(hasContentDescription("Unmute"))
    compose.onNodeWithContentDescription("Close").performClick()
    waitFor(hasText("Reels")).assertIsSelected()
  }

  @Test fun storyHasSeparatePlaybackAndNavigationAndModalBoundary() {
    search("sample")
    waitFor(hasContentDescription("View sample story")).performClick()
    waitFor(hasText("Play") or hasText("Pause")).performClick()
    compose.onNodeWithText("Posts").assertDoesNotExist()
    compose.onNodeWithContentDescription("Previous item").assertIsNotEnabled()
    compose.onNodeWithContentDescription("Next item").performClick()
    waitFor(hasText("2 of 2")).assertIsDisplayed()
    compose.onNodeWithContentDescription("Next item").assertIsNotEnabled()
    compose.onNodeWithContentDescription("Previous item").performClick()
    waitFor(hasText("1 of 2")).assertIsDisplayed()
    compose.onNodeWithContentDescription("Close").performClick()
    waitFor(hasText("Posts")).assertIsSelected()
  }

  @Test fun scrollsPastSixPagesAfterOneExplicitRetryAndRestoresAnchor() {
    search("sample")
    val grid = waitFor(hasTestTag("profile-grid"))
    waitFor(hasContentDescription("Open image 1,", substring = true))
    grid.performScrollToIndex(14)
    waitFor(hasText("Try again")).performScrollTo().performClick()
    // Scroll to each footer only after the first new tile proves the page was committed.
    for (first in 13..85 step 12) {
      waitFor(hasContentDescription("Open image $first,", substring = true))
      grid.performScrollToIndex(first + 13)
    }
    val last = hasContentDescription("Open carousel 96,", substring = true)
    waitFor(last).assertIsDisplayed().performClick()
    waitFor(hasText("1 of 2")).assertIsDisplayed()
    compose.onNodeWithContentDescription("Close").performClick()
    waitFor(last).assertIsDisplayed()
  }

  @Test fun keyboardOpensDirectReelAndHistoryControlsClearShortcuts() {
    compose.onNode(hasSetTextAction()).performTextInput("https://www.instagram.com/reel/R2/")
    compose.onNode(hasSetTextAction()).performImeAction()
    waitFor(hasContentDescription("Unmute")).assertIsDisplayed()
    compose.onNodeWithContentDescription("Close").performClick()
    waitFor(hasSetTextAction()).performClick().performTextReplacement("sample")
    compose.onNode(hasSetTextAction()).performImeAction()
    waitFor(hasText("Posts")).assertIsSelected()
    compose.onNodeWithContentDescription("Back to search").performClick()
    val shortcut = hasText("Reels from", substring = true)
    waitFor(shortcut).performScrollTo().performClick()
    waitFor(hasText("Reels")).assertIsSelected()
    compose.onNodeWithContentDescription("Back to search").performClick()
    waitFor(hasText("Clear history")).performScrollTo().performClick()
    compose.waitUntil(5_000) { compose.onAllNodes(shortcut).fetchSemanticsNodes().isEmpty() }
    compose.onNodeWithText("Clear history").assertDoesNotExist()
    compose.onNodeWithText("Clear cached details").performScrollTo().performClick()
    waitFor(hasText("Cached details cleared")).assertExists()
  }

  @Test fun carouselAndCaptionRemainReachableInLandscape() {
    search("https://www.instagram.com/p/P3/")
    waitFor(hasText("1 of 2")).assertIsDisplayed()
    val scenario = compose.activityRule.scenario
    var previous = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    try {
      scenario.onActivity {
        previous = it.requestedOrientation
        it.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
      }
      compose.waitUntil(15_000) {
        compose.onAllNodes(isRoot()).fetchSemanticsNodes().any { it.size.width > it.size.height }
      }
      waitFor(hasText("1 of 2")).assertIsDisplayed()
      compose.onNodeWithContentDescription("Next item").assertIsDisplayed().performClick()
      waitFor(hasText("2 of 2")).assertIsDisplayed()
      compose.onNodeWithContentDescription("Next item").assertIsNotEnabled()
      waitFor(hasText("Read full caption")).performScrollTo().assertIsDisplayed().performClick()
      waitFor(hasText("Collapse caption")).performScrollTo().assertIsDisplayed().performClick()
      compose.onNodeWithContentDescription("Close").assertIsDisplayed().performClick()
      waitFor(hasSetTextAction()).performScrollTo().assertIsDisplayed()
    } finally {
      scenario.onActivity { it.requestedOrientation = previous }
    }
  }
}

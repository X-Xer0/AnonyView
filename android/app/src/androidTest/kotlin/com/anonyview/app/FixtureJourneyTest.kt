package com.anonyview.app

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
}

package com.anonyview.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.anonyview.app.R
import com.anonyview.app.ui.theme.StoryRingBrush

@Composable
fun VerifiedBadge(modifier: Modifier = Modifier, size: Dp = 16.dp) {
  Icon(
    painter = painterResource(R.drawable.ic_verified),
    contentDescription = "Verified",
    tint = Color.Unspecified,
    modifier = modifier.size(size),
  )
}

/**
 * Avatar with the Instagram story gradient ring when a story is live.
 */
@Composable
fun StoryAvatar(
  url: String?,
  username: String,
  hasStory: Boolean,
  size: Dp,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
) {
  Box(modifier = modifier.size(size)) {
    val ringModifier =
      if (hasStory) {
        Modifier
          .matchParentSize()
          .clip(CircleShape)
          .background(StoryRingBrush)
          .padding(3.dp)
      } else {
        Modifier.matchParentSize()
      }
    Box(ringModifier) {
      MediaImage(
        url = url,
        contentDescription = null,
        modifier =
          Modifier
            .matchParentSize()
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = if (hasStory) "View $username story" else "View $username profile picture enlarged" },
      )
    }
  }
}

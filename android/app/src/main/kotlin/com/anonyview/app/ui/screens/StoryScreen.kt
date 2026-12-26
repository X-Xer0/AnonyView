package com.anonyview.app.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.anonyview.app.R
import com.anonyview.app.data.AnonyRepository
import com.anonyview.app.domain.*
import com.anonyview.app.ui.components.ActiveMedia
import com.anonyview.app.ui.provenanceText

@Composable
fun StoryScreen(repo: AnonyRepository, owner: Owner, highlight: String?, onClose: () -> Unit) {
  Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
    ViewerFrame(owner.username, onClose) {
      ViewerLoad(highlight ?: owner.userId, { refresh -> repo.stories(owner, highlight, refresh) }) { resolved, refresh ->
        val result = resolved.value
        if (result.items.isEmpty()) {
          Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
            Text(stringResource(if (result.status == Availability.EMPTY) R.string.story_empty else R.string.story_unknown))
          }
        } else {
          var position by rememberSaveable { mutableIntStateOf(0) }
          val index = position.coerceIn(result.items.indices)
          val current = result.items[index]
          PositionBar(index, result.items.size) { position = it }
          val label = if (result.partial) stringResource(R.string.partial) else provenanceText(resolved.provenance)
          Text(label, modifier = Modifier.padding(horizontal = 16.dp), color = Color.LightGray, style = MaterialTheme.typography.bodySmall)
          key(index) {
            ActiveMedia(MediaItemDTO(current.type, current.url, null, null, current.poster),
              stringResource(R.string.media_label, index + 1), Modifier.fillMaxSize(), story = true,
              onAdvance = if (index < result.items.lastIndex) ({ position = index + 1 }) else null, onRefresh = refresh)
          }
        }
      }
    }
  }
}

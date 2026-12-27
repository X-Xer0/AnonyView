package com.anonyview.app.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.anonyview.app.R
import com.anonyview.app.data.*
import com.anonyview.app.domain.*
import kotlinx.coroutines.launch

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SearchScreen(
  repo: AnonyRepository,
  lastProfile: String?,
  onOpenProfile: (String, TabName) -> Unit,
  onOpenPost: (String, Boolean) -> Unit,
  onCleared: () -> Unit,
) {
  var query by remember { mutableStateOf("") }
  var errorText by remember { mutableStateOf<String?>(null) }
  var history by remember { mutableStateOf<HistoryState?>(null) }
  var cleared by remember { mutableStateOf(false) }
  val scope = rememberCoroutineScope()
  LaunchedEffect(repo) { history = repo.history.read() }
  fun submit() {
    try {
      when (val result = parseInput(query)) {
        is ParsedInput.Profile -> onOpenProfile(result.username, TabName.POSTS)
        is ParsedInput.Post -> onOpenPost(result.code, false)
        is ParsedInput.Reel -> onOpenPost(result.code, true)
      }
    } catch (e: InputError) { errorText = e.message }
  }
  fun clear(enabled: Boolean) {
    scope.launch {
      repo.history.clear(enabled)
      history = repo.history.read()
      onCleared()
    }
  }
  Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding().verticalScroll(rememberScrollState())
    .padding(horizontal = 24.dp, vertical = 32.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
    Text("anonyview", style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.primary)
    Text(stringResource(R.string.search_title), style = MaterialTheme.typography.displaySmall)
    Text(stringResource(R.string.search_help), color = MaterialTheme.colorScheme.onSurfaceVariant)
    OutlinedTextField(
      value = query,
      onValueChange = {
        query = it.take(MAX_INPUT_LENGTH + 1)
        errorText = null
      },
      modifier = Modifier.fillMaxWidth(),
      label = { Text(stringResource(R.string.search_label)) },
      leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
      trailingIcon = if (query.isEmpty()) null else {
        {
          IconButton(onClick = { query = ""; errorText = null }, modifier = Modifier.size(48.dp)) {
            Icon(Icons.Filled.Close, contentDescription = stringResource(R.string.clear_search))
          }
        }
      },
      singleLine = true,
      isError = errorText != null,
      supportingText = if (errorText == null) null else {
        { Text(errorText.orEmpty(), Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
      },
      shape = RoundedCornerShape(8.dp),
      keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go),
      keyboardActions = KeyboardActions(onGo = { submit() }),
    )
    Button(onClick = ::submit, modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp), shape = RoundedCornerShape(8.dp)) {
      Text(stringResource(R.string.view), style = MaterialTheme.typography.titleMedium)
    }
    val recent = history
    if (recent != null) {
      Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(stringResource(R.string.history_label), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
        Switch(checked = recent.enabled, onCheckedChange = ::clear, modifier = Modifier.semantics {
          contentDescription = "Remember recently viewed profiles"
        })
      }
      if (recent.enabled && recent.names.isNotEmpty()) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          recent.names.forEach { username ->
            AssistChip(onClick = { onOpenProfile(username, TabName.POSTS) },
              label = { Text("\u2066@$username\u2069") }, modifier = Modifier.heightIn(min = 48.dp))
          }
        }
        TextButton(onClick = { clear(true) }) { Text(stringResource(R.string.clear_history)) }
      }
      if (recent.enabled) (lastProfile ?: recent.names.firstOrNull())?.let { name ->
        OutlinedButton(onClick = { onOpenProfile(name, TabName.REELS) }) { Text(stringResource(R.string.recent_reels, name)) }
      }
    }
    Text(stringResource(R.string.storage_help), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    TextButton(onClick = { scope.launch {
      repo.clearCache()
      cleared = true
    } }) { Text(stringResource(if (cleared) R.string.cache_cleared else R.string.clear_cache)) }
  }
}

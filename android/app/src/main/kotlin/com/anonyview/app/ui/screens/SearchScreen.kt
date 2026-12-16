package com.anonyview.app.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import com.anonyview.app.R
import com.anonyview.app.data.AnonyRepository
import com.anonyview.app.domain.InputError
import com.anonyview.app.domain.ParsedInput
import com.anonyview.app.domain.parseInput
import com.anonyview.app.ui.SearchViewModel

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SearchScreen(
  repo: AnonyRepository,
  onOpenProfile: (String) -> Unit,
  onOpenPost: (code: String, isReel: Boolean) -> Unit,
  onNotify: (String) -> Unit,
  focusTick: Int,
  modifier: Modifier = Modifier,
) {
  val vm: SearchViewModel = viewModel(factory = SearchViewModel.factory(repo))
  var query by rememberSaveable { mutableStateOf("") }
  var errorText by remember { mutableStateOf<String?>(null) }
  val focusRequester = remember { FocusRequester() }

  LaunchedEffect(Unit) { vm.refresh() }
  LaunchedEffect(focusTick) {
    if (focusTick > 0) {
      runCatching { focusRequester.requestFocus() }
    }
  }

  fun submit(raw: String = query) {
    val parsed =
      try {
        parseInput(raw)
      } catch (e: InputError) {
        errorText = e.message
        onNotify(e.message ?: "Could not parse that input.")
        return
      }
    errorText = null
    when (parsed) {
      is ParsedInput.Profile -> onOpenProfile(parsed.username)
      is ParsedInput.Post -> onOpenPost(parsed.code, false)
      is ParsedInput.Reel -> onOpenPost(parsed.code, true)
    }
  }

  Column(
    modifier =
      modifier
        .fillMaxSize()
        .verticalScroll(rememberScrollState())
        .padding(horizontal = 24.dp),
  ) {
    Spacer(Modifier.height(48.dp))
    Text("anonyview", style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.primary)
    Spacer(Modifier.height(16.dp))
    Text("View a public profile", style = MaterialTheme.typography.displaySmall)
    Spacer(Modifier.height(8.dp))
    Text(
      "Enter a username or a full Instagram URL. No login. Public profiles only.",
      style = MaterialTheme.typography.bodyLarge,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    Spacer(Modifier.height(24.dp))

    OutlinedTextField(
      value = query,
      onValueChange = {
        query = it
        if (errorText != null) errorText = null
      },
      modifier =
        Modifier
          .fillMaxWidth()
          .focusRequester(focusRequester),
      placeholder = { Text("@username or profile URL") },
      leadingIcon = { Icon(Icons.Filled.Search, contentDescription = "Search") },
      trailingIcon =
        if (query.isNotEmpty()) {
          {
            IconButton(onClick = { query = "" }, modifier = Modifier.size(48.dp)) {
              Icon(Icons.Filled.Close, contentDescription = "Clear search")
            }
          }
        } else {
          null
        },
      singleLine = true,
      isError = errorText != null,
      supportingText =
        if (errorText != null) {
          { Text(errorText ?: "") }
        } else {
          null
        },
      shape = RoundedCornerShape(8.dp),
      keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go),
      keyboardActions = KeyboardActions(onGo = { submit() }),
    )
    Spacer(Modifier.height(8.dp))
    Button(
      onClick = { submit() },
      modifier =
        Modifier
          .fillMaxWidth()
          .heightIn(min = 56.dp),
      shape = RoundedCornerShape(8.dp),
    ) {
      Text("View", style = MaterialTheme.typography.titleMedium)
    }
    Spacer(Modifier.height(16.dp))
    Text(
      "Tip: paste an Instagram profile, post, or reel link — it goes straight there.",
      style = MaterialTheme.typography.bodySmall,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
    )

    Spacer(Modifier.height(32.dp))
    if (vm.recents.isNotEmpty()) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
      ) {
        Text("Recently viewed", style = MaterialTheme.typography.titleMedium)
        TextButton(onClick = { vm.clearRecents() }, modifier = Modifier.heightIn(min = 48.dp)) {
          Text("Clear all")
        }
      }
      Spacer(Modifier.height(8.dp))
      FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        vm.recents.forEach { username ->
          AssistChip(
            onClick = { onOpenProfile(username) },
            label = { Text("@$username") },
            leadingIcon = { Icon(Icons.Filled.Person, contentDescription = null, modifier = Modifier.size(18.dp)) },
            modifier = Modifier.heightIn(min = 48.dp),
          )
        }
      }
    } else {
      Text("Try an example", style = MaterialTheme.typography.titleMedium)
      Spacer(Modifier.height(8.dp))
      FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        listOf("nasa", "instagram", "natgeo").forEach { username ->
          AssistChip(
            onClick = { onOpenProfile(username) },
            label = { Text("@$username") },
            leadingIcon = { Icon(Icons.Filled.Person, contentDescription = null, modifier = Modifier.size(18.dp)) },
            modifier = Modifier.heightIn(min = 48.dp),
          )
        }
      }
    }

    Spacer(Modifier.height(40.dp))
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center, modifier = Modifier.fillMaxWidth()) {
      Icon(
        painter = painterResource(R.drawable.ic_lock),
        contentDescription = null,
        tint = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.size(16.dp),
      )
      Text(
        "  Public profiles only. No login is stored.",
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
    }
    Spacer(Modifier.height(24.dp))
  }
}

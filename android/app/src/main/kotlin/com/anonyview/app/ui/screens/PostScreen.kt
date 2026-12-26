package com.anonyview.app.ui.screens

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.pager.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.*
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.anonyview.app.R
import com.anonyview.app.core.Format
import com.anonyview.app.data.*
import com.anonyview.app.domain.*
import com.anonyview.app.ui.*
import com.anonyview.app.ui.components.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@Composable
fun PostScreen(repo: AnonyRepository, code: String, owner: Owner?, onClose: () -> Unit) {
  ViewerFrame(owner?.username ?: stringResource(R.string.post), onClose) {
    PostBody(repo, code, owner)
  }
}

@Composable
internal fun ViewerFrame(title: String, onClose: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
  CompositionLocalProvider(LocalContentColor provides Color.White) {
    Column(Modifier.fillMaxSize().background(Color.Black).safeDrawingPadding()) {
      Row(Modifier.fillMaxWidth().padding(start = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        Text("\u2068$title\u2069", Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
        IconButton(onClick = onClose, modifier = Modifier.size(48.dp)) {
          Icon(Icons.Default.Close, stringResource(R.string.close))
        }
      }
      content()
    }
  }
}

/** The effect and all result data belong to this visible route. Leaving cancels this subscriber. */
@Composable
internal fun <T> ViewerLoad(
  id: String,
  load: suspend (refresh: Boolean) -> Resolved<T>,
  content: @Composable (Resolved<T>, (() -> Unit)?) -> Unit,
) {
  var attempt by remember(id) { mutableIntStateOf(0) }
  var refreshed by remember(id) { mutableStateOf(false) }
  var result by remember(id, attempt) { mutableStateOf<Resolved<T>?>(null) }
  var error by remember(id, attempt) { mutableStateOf<UpstreamException?>(null) }
  LaunchedEffect(id, attempt) {
    try { result = load(refreshed) }
    catch (cancelled: CancellationException) { throw cancelled }
    catch (failure: UpstreamException) { error = failure }
    catch (_: Exception) { error = UpstreamException(UpstreamErrorCode.BAD_RESPONSE) }
  }
  val failure = error
  val value = result
  if (failure != null || value == null) {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
      if (failure == null) CircularProgressIndicator(color = Color.White)
      else ErrorState(stringResource(R.string.unavailable), failureText(failure),
        if (failure.code.retryable) ({ attempt++ }) else null, modifier = Modifier.verticalScroll(rememberScrollState()))
    }
  } else key(attempt) {
    content(value, if (refreshed) null else ({ refreshed = true; attempt++ }))
  }
}

@Composable
internal fun PostBody(repo: AnonyRepository, code: String, owner: Owner?) {
  ViewerLoad(code, { refresh -> repo.post(code, owner, refresh) }) { resolved, refresh ->
    val post = resolved.value
    val pager = rememberPagerState(pageCount = { post.items.size })
    val scope = rememberCoroutineScope()
    var expanded by rememberSaveable(code) { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
      if (post.items.size > 1) {
        PositionBar(pager.currentPage, post.items.size) { index -> scope.launch { pager.scrollToPage(index) } }
      }
      HorizontalPager(state = pager, modifier = Modifier.fillMaxWidth().weight(1f)) { index ->
        val item = post.items[index]
        if (pager.currentPage == index) {
          key(code, index) {
            ActiveMedia(item, stringResource(R.string.media_label, index + 1), Modifier.fillMaxSize(), onRefresh = refresh)
          }
        } else {
          val poster = if (item.type == "video") item.poster else item.url
          MediaImage(poster, null, Modifier.fillMaxSize())
        }
      }
      Column(Modifier.fillMaxWidth().weight(if (expanded) 1f else .35f, fill = false).verticalScroll(rememberScrollState())
        .padding(horizontal = 16.dp, vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        val age = provenanceText(resolved.provenance)
        Text(listOf(age, Format.date(post.takenAt)).filter(String::isNotBlank).joinToString(" · "),
          color = Color.LightGray, style = MaterialTheme.typography.bodySmall)
        if (post.partial) Text(stringResource(R.string.partial))
        val counts = mutableListOf<String>()
        post.likeCount?.let { counts += pluralStringResource(R.plurals.likes, if (it == 1L) 1 else 2, Format.count(it)) }
        post.commentCount?.let { counts += pluralStringResource(R.plurals.comments, if (it == 1L) 1 else 2, Format.count(it)) }
        if (counts.isNotEmpty()) Text(counts.joinToString(" · "), style = MaterialTheme.typography.bodyMedium)
        if (post.caption.isNotBlank()) {
          Text(post.caption, style = MaterialTheme.typography.bodyMedium, maxLines = if (expanded) Int.MAX_VALUE else 2,
            overflow = TextOverflow.Ellipsis)
          TextButton(onClick = { expanded = !expanded }, modifier = Modifier.heightIn(min = 48.dp)) {
            Text(stringResource(if (expanded) R.string.collapse else R.string.expand), color = Color.White)
          }
        }
      }
    }
  }
}

@Composable
internal fun PositionBar(index: Int, total: Int, move: (Int) -> Unit) {
  Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
    IconButton(enabled = index > 0, onClick = { move(index - 1) }, modifier = Modifier.size(48.dp)) {
      Icon(painterResource(R.drawable.ic_chevron_left), stringResource(R.string.previous))
    }
    Text(stringResource(R.string.position, index + 1, total), modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
    IconButton(enabled = index < total - 1, onClick = { move(index + 1) }, modifier = Modifier.size(48.dp)) {
      Icon(painterResource(R.drawable.ic_chevron_right), stringResource(R.string.next))
    }
  }
}

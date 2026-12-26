package com.anonyview.app.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.pager.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.anonyview.app.R
import com.anonyview.app.data.AnonyRepository
import com.anonyview.app.domain.Owner
import kotlinx.coroutines.launch

@Composable
fun ReelsScreen(
  repo: AnonyRepository,
  codes: List<String>,
  start: String,
  owner: Owner?,
  onSelected: (String) -> Unit,
  onClose: () -> Unit,
) {
  val pager = rememberPagerState(initialPage = codes.indexOf(start).coerceAtLeast(0), pageCount = { codes.size })
  val scope = rememberCoroutineScope()
  val index = pager.currentPage.coerceIn(codes.indices)
  LaunchedEffect(index) { onSelected(codes[index]) }
  ViewerFrame(owner?.username ?: stringResource(R.string.reels), onClose) {
    if (codes.size > 1) PositionBar(index, codes.size) { scope.launch { pager.scrollToPage(it) } }
    VerticalPager(pager, modifier = Modifier.weight(1f), key = { codes[it] }) { page ->
      if (page == index) PostBody(repo, codes[page], owner)
    }
    if (index == codes.lastIndex && owner != null) {
      TextButton(onClick = onClose, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
        Text(stringResource(R.string.return_grid), color = Color.White)
      }
    }
  }
}

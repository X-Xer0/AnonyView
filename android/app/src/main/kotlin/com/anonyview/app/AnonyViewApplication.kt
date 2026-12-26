package com.anonyview.app

import android.app.Application
import android.content.Context
import com.anonyview.app.data.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import java.io.File

class AnonyViewApplication : Application() {
  private val realRepository by lazy {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    val prefs by lazy { getSharedPreferences("anonyview", MODE_PRIVATE) }
    val history = History(
      load = {
        HistoryState(prefs.getString("recents", null)?.split(",").orEmpty(), prefs.getBoolean("remember", true))
      },
      save = {
        prefs.edit().putString("recents", it.names.joinToString(",")).putBoolean("remember", it.enabled).apply()
      },
    )
    AnonyRepository(InstagramClient(RateGate(scope), OkHttpTransport()), FileCache(File(cacheDir, "anonyview-cache")), history)
  }

  companion object {
    fun repository(context: Context): AnonyRepository =
      (context.applicationContext as AnonyViewApplication).realRepository
  }
}

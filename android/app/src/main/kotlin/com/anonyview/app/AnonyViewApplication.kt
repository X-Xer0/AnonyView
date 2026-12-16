package com.anonyview.app

import android.app.Application
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import com.anonyview.app.data.AnonyRepository
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

/**
 * App entry point + Coil singleton.
 *
 * Coil loads CDN media directly (the phone has no local proxy server), with a
 * browser-like UA/Referer so signed CDN links behave as they do in a browser.
 * Repository creation is deferred to first use via [repository] lazy holder in
 * the UI layer; the Application itself stays Android-framework only.
 */
class AnonyViewApplication : Application() {
  override fun onCreate() {
    super.onCreate()
    coil3.SingletonImageLoader.setSafe { context -> newImageLoader(context) }
  }

  private fun newImageLoader(context: coil3.PlatformContext): ImageLoader {
    val client =
      OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(35, TimeUnit.SECONDS)
        .addInterceptor { chain ->
          chain.proceed(
            chain.request().newBuilder()
              .header(
                "User-Agent",
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
              )
              .header("Referer", "https://www.instagram.com/")
              .build(),
          )
        }
        .build()
    return ImageLoader.Builder(context)
      .components { add(OkHttpNetworkFetcherFactory(client)) }
      .build()
  }

  companion object {
    @Volatile private var repositoryInstance: AnonyRepository? = null

    fun repository(context: android.content.Context): AnonyRepository =
      repositoryInstance ?: synchronized(this) {
        repositoryInstance ?: AnonyRepository(context.applicationContext).also { repositoryInstance = it }
      }
  }
}

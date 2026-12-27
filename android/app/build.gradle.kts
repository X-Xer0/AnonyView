plugins {
  alias(libs.plugins.android.application)
  alias(libs.plugins.compose.compiler)
  alias(libs.plugins.kotlin.android)
}

val versions = rootProject.file("versions.txt").readLines()
  .filter { it.isNotBlank() }
  .map { line -> line.substringBefore(" ").toInt() to line.substringAfter(" ") }
require(versions.zipWithNext().all { (a, b) -> a.first < b.first }) { "Version codes must increase" }

android {
  namespace = "com.anonyview.app"
  // Built/tested with SDK 35; runs on Android 11 (API 30) and newer.
  compileSdk = 35
  defaultConfig {
    applicationId = "com.anonyview.app"
    minSdk = 30
    targetSdk = 35
    versionCode = versions.last().first
    versionName = versions.last().second
    testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    // Realme 5 Pro (Snapdragon 712): arm64-v8a only keeps the APK lean.
    ndk {
      abiFilters += listOf("arm64-v8a")
    }
  }

  buildTypes {
    release {
      isMinifyEnabled = true
      isShrinkResources = true
      proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
    }
    debug {
      applicationIdSuffix = ".debug"
      versionNameSuffix = "-debug"
    }
    create("personal") {
      initWith(getByName("release"))
      applicationIdSuffix = ".personal"
      versionNameSuffix = "-personal"
      signingConfig = signingConfigs.getByName("debug")
      matchingFallbacks += "release"
    }
  }
  for (variant in listOf("debug", "personal")) {
    sourceSets.getByName(variant) {
      java.srcDir("src/fixture/kotlin")
      res.srcDir("src/fixture/res")
      manifest.srcFile("src/fixture/AndroidManifest.xml")
    }
  }
  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }
  buildFeatures {
    compose = true
    aidl = false
    buildConfig = false
    shaders = false
  }
  packaging.resources.merges += setOf("META-INF/AL2.0", "META-INF/LGPL2.1", "META-INF/LICENSE*", "META-INF/NOTICE*")
}

kotlin {
  jvmToolchain(17)
}

tasks.withType<Test> {
  // Keep test runs viable on small machines: one fork, modest heap.
  maxParallelForks = 1
  forkEvery = 16
  minHeapSize = "256m"
  maxHeapSize = "512m"
}

dependencies {
  val composeBom = platform(libs.androidx.compose.bom)
  implementation(composeBom)
  androidTestImplementation(composeBom)

  implementation(libs.androidx.core.ktx)
  implementation(libs.kotlinx.coroutines.android)
  implementation(libs.androidx.lifecycle.runtime.ktx)
  implementation(libs.androidx.activity.compose)
  implementation(libs.androidx.lifecycle.runtime.compose)
  implementation(libs.androidx.lifecycle.viewmodel.compose)

  implementation(libs.androidx.compose.ui)
  implementation(libs.androidx.compose.ui.tooling.preview)
  implementation(libs.androidx.compose.material3)
  implementation(libs.androidx.compose.icons)
  debugImplementation(libs.androidx.compose.ui.tooling)

  // Network + images + video
  implementation(libs.okhttp)
  implementation(libs.coil.compose)
  implementation(libs.coil.network.okhttp)
  implementation(libs.media3.exoplayer)
  implementation(libs.media3.ui)
  implementation(libs.media3.okhttp)

  androidTestImplementation(libs.androidx.compose.ui.test.junit4)
  androidTestImplementation(libs.androidx.test.ext.junit)
  androidTestImplementation(libs.androidx.test.runner)
  androidTestImplementation(libs.androidx.test.espresso)
  debugImplementation(libs.androidx.compose.ui.test.manifest)
  add("personalImplementation", libs.androidx.compose.ui.test.manifest)

  testImplementation(libs.junit)
  testImplementation(libs.org.json)
  testImplementation(libs.kotlinx.coroutines.test)
}

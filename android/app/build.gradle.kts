import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "app.gork.android"
    compileSdk { version = release(37) { minorApiLevel = 2 } }
    defaultConfig {
        applicationId = "app.gork.android"
        minSdk = 30
        targetSdk = 36
        // Each commit is a newer version, so a new APK installs over the old one.
        versionCode = providers.exec { commandLine("git", "rev-list", "--count", "HEAD") }.standardOutput.asText.get().trim().toInt()
        versionName = rootProject.file("../VERSION").readText().trim() // shared with gorkd and the Mac app
    }
    // Release key lives outside the repo (~/.gork); `make apk` creates it once. Keep it: Android only installs updates signed with the same key.
    val keyProps = Properties().apply {
        val f = file(System.getProperty("user.home") + "/.gork/android-release.properties")
        if (f.exists()) f.inputStream().use(::load)
    }
    signingConfigs {
        create("release") {
            storeFile = keyProps.getProperty("storeFile")?.let(::file)
            storePassword = keyProps.getProperty("password")
            keyAlias = "gork"
            keyPassword = keyProps.getProperty("password")
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.getByName("release")
        }
    }
    buildFeatures { compose = true }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2026.12.00"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended") // R8 keeps only the icons used
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.biometric:biometric:1.4.0")
    implementation("com.google.android.gms:play-services-location:21.4.0") // geofences for location reminders
    implementation("androidx.glance:glance-appwidget:1.1.1") // home-screen widgets in Compose
}

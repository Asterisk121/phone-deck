plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "app.phonedeck"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.phonedeck"
        minSdk = 26 // Android 8
        targetSdk = 36
        versionCode = 25
        versionName = "1.0.0-beta.25"
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
    }
    buildFeatures {
        buildConfig = true
        compose = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
    implementation("androidx.core:core-ktx:1.17.0")
    implementation("androidx.activity:activity-ktx:1.11.0")
    // Jetpack Compose (Apache 2.0), for the native screens (plans/native-app.md)
    implementation(platform("androidx.compose:compose-bom:2026.03.00"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.activity:activity-compose:1.11.0")
    // QR scanning (Apache 2.0)
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
}

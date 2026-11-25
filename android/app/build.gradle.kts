plugins {
    id("com.android.application")
}

android {
    namespace = "app.phonedeck"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.phonedeck"
        minSdk = 26 // Android 8
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0-beta.1"
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
    }
    buildFeatures {
        buildConfig = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.17.0")
    implementation("androidx.activity:activity-ktx:1.11.0")
    // QR scanning (Apache 2.0)
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
}

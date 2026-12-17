plugins {
    id("com.android.application")
}

// Release signing comes from environment variables (set by CI from GitHub secrets).
// Without them the release APK is unsigned; F-Droid signs its own builds anyway.
val keystorePath: String? = System.getenv("WWL_KEYSTORE")

android {
    namespace = "io.github.boozelee.winwinlab"
    compileSdk = 35

    defaultConfig {
        applicationId = "io.github.boozelee.winwinlab"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    signingConfigs {
        if (keystorePath != null) {
            create("release") {
                storeFile = file(keystorePath)
                storePassword = System.getenv("WWL_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("WWL_KEY_ALIAS")
                keyPassword = System.getenv("WWL_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (keystorePath != null) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // F-Droid: no encrypted dependency blob in the APK.
    dependenciesInfo {
        includeInApk = false
        includeInBundle = false
    }
}

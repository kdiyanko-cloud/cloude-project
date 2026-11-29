plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

android {
    namespace = "ro.yoyo.customer"
    compileSdk = 35
    defaultConfig {
        applicationId = "ro.yoyo.customer"
        minSdk = 26
        targetSdk = 35
        // versionCode crește la fiecare lansare; aplicația îl trimite serverului ca să afle dacă există o versiune mai nouă.
        versionCode = (project.findProperty("VERSION_CODE") as String?)?.toInt() ?: 1
        versionName = (project.findProperty("VERSION_NAME") as String?) ?: "0.1.0"
    }
    signingConfigs {
        create("release") {
            // Setează în ~/.gradle/gradle.properties: YOYO_KEYSTORE, YOYO_KEYSTORE_PASSWORD, YOYO_KEY_ALIAS, YOYO_KEY_PASSWORD
            val ks = project.findProperty("YOYO_KEYSTORE") as String?
            if (ks != null) {
                storeFile = file(ks)
                storePassword = project.findProperty("YOYO_KEYSTORE_PASSWORD") as String
                keyAlias = project.findProperty("YOYO_KEY_ALIAS") as String
                keyPassword = project.findProperty("YOYO_KEY_PASSWORD") as String
            }
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.getByName("release")
        }
    }
    buildFeatures { compose = true; buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation(project(":core"))
    implementation("com.google.android.gms:play-services-location:21.3.0")
}

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "site.serbatools.botduta"
    compileSdk = 35
    defaultConfig {
        applicationId = "site.serbatools.botduta"
        minSdk = 24
        targetSdk = 34
        versionCode = 16
        versionName = "0.4.0-full-features"
        ndk { abiFilters += listOf("arm64-v8a", "x86_64") }
        externalNativeBuild {
            cmake { cppFlags += "-std=c++17" }
        }
    }
    externalNativeBuild {
        cmake { path = file("src/main/cpp/CMakeLists.txt"); version = "3.22.1" }
    }
    sourceSets {
        getByName("main").jniLibs.srcDirs("src/main/jniLibs")
        // PERBAIKAN (2026-12-25): folder sample prismarine-nbt berisi
        // bigtest.nbt DAN bigtest.nbt.gz. Asset merger Android menganggap
        // keduanya aset yang sama (ekstensi .gz dibuang) sehingga
        // mergeDebugAssets gagal "Duplicate resources". Folder sample
        // tidak dibutuhkan runtime bot, jadi dikeluarkan dari aset APK.
        // (Audit: ini satu-satunya pasangan duplikat .gz di node_modules.)
        getByName("main").assets.exclude("nodejs-project/node_modules/prismarine-nbt/sample/**")
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}


dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
}

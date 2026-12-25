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
            cmake { cppFlags += "-std=c++20" }
        }
    }
    externalNativeBuild {
        cmake { path = file("src/main/cpp/CMakeLists.txt"); version = "3.22.1" }
    }
    // CATATAN: folder sample prismarine-nbt (bigtest.nbt + bigtest.nbt.gz)
    // membuat mergeDebugAssets gagal "Duplicate resources". Folder itu
    // dihapus oleh workflow CI setelah npm ci (langkah "Remove
    // duplicate-prone sample assets"), sebelum Gradle berjalan. Mencoba
    // meng-exclude lewat assets.exclude(...) di sini gagal compile di
    // Kotlin DSL AGP 8.7, jadi jangan tambahkan kembali dari sini.
    sourceSets { getByName("main").jniLibs.srcDirs("src/main/jniLibs") }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}


dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
}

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
        versionCode = 38
        versionName = "0.4.0-full-features"
        // CATATAN: abiFilters SENGAJA tidak dipakai di sini. Mulai split APK
        // per-ABI (blok splits di bawah), abiFilters yang terdeteksi AGP
        // sebagai konflik dengan filter splits: "Conflicting configuration:
        // 'arm64-v8a,x86_64' in ndk abiFilters cannot be present when splits
        // abi filters are set". Daftar ABI sekarang ditentukan oleh
        // splits.abi.include().
        externalNativeBuild {
            cmake {
                cppFlags += "-std=c++20"
                // PERBAIKAN (2026-12-25): libnode.so resmi Node.js Mobile
                // memiliki DT_NEEDED libc++_shared.so (terverifikasi dengan
                // readelf -d). Tanpa STL shared, Gradle tidak mengemas
                // libc++_shared.so ke APK sehingga loadLibrary("node")
                // gagal saat runtime pertama kali jalan di emulator/device
                // ("library libc++_shared.so not found") dan Node tidak
                // pernah start. Dengan c++_shared, libc++_shared.so ikut
                // terkemas untuk setiap ABI (persis seperti contoh resmi
                // nodejs-mobile).
                arguments += "-DANDROID_STL=c++_shared"
            }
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
    // PERBAIKAN (2026-12-25): AGP menjalankan llvm-strip --strip-unneeded ke
    // SEMUA library yang tergabung ke jniLibs saat packaging, termasuk
    // libnode.so prebuilt dari Node.js Mobile. Strip ini menulis ulang file
    // (mis. .comment/.shstrtab) sehingga SHA-256 libnode di dalam APK tidak
    // lagi sama dengan file sumber yang sudah diverifikasi workflow
    // ("Embedded ARM64 runtime SHA does not match APK libnode.so").
    // keepDebugSymbols mengecualikan libnode.so dari strip pass agar byte
    // persis sama dengan runtime resmi yang checksum-nya sudah terverifikasi.
    packaging {
        jniLibs {
            keepDebugSymbols.add("**/libnode.so")
            // Kompres .so di dalam APK (legacy packaging): file APK yang
            // diunduh jauh lebih kecil (libnode.so 94MB -> ~37MB terkompres),
            // library tetap diekstrak otomatis saat install. Ukuran
            // terinstall di device sama.
            useLegacyPackaging = true
        }
    }
    // Split per-ABI: libnode.so ~94MB per arsitektur. Tanpa split, satu APK
    // universal memuat arm64-v8a DAN x86_64 sekaligus (~200MB). Dengan
    // split, HP arm64 hanya mengunduh APK arm64-v8a; x86_64 tetap dibuat
    // terpisah khusus untuk emulator smoke test di CI.
    splits {
        abi {
            isEnable = true
            // reset() wajib: tanpa ini, include() MENAMBAHKAN ke daftar ABI
            // default bawaan AGP (semua arsitektur), bukan menggantikannya.
            reset()
            include("arm64-v8a", "x86_64")
            isUniversalApk = false
        }
    }
    // Kunci tetap untuk update sideload: semua build debug memakai file yang
    // sama agar APK baru bisa menimpa aplikasi lama (applicationId dan
    // versionCode tetap naik tiap rilis). File ini BUKAN kunci rilis Play
    // Store; rilis Play nanti memakai kunci upload tersendiri di GitHub
    // Secrets. Mengganti file/password ini berarti aplikasi lama wajib
    // uninstall satu kali karena tanda tangannya berubah.
    signingConfigs {
        // File biner boleh tidak ikut ter-commit di repo tertentu. Workflow
        // CI akan mengubah botduta-update.keystore.b64 kembali menjadi biner
        // sebelum build. Bila keduanya tidak ada, debug signing bawaan Gradle
        // dipakai agar build tidak gagal total walau update timpa tidak jalan.
        val updateKeystore = rootProject.file("botduta-update.keystore")
        if (updateKeystore.exists()) {
            getByName("debug") {
                storeFile = updateKeystore
                storePassword = "botduta-update"
                keyAlias = "botduta"
                keyPassword = "botduta-update"
            }
        }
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

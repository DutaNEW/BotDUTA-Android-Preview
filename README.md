# BotDUTA Android v0.4.0 — Full Features

Aplikasi Android untuk menjalankan **BotDUTA v2.13.0** (seluruh engine Mineflayer-nya)
langsung dari HP: tambah banyak bot, konfigurasi lengkap lewat menu (bukan edit kode),
semua fitur otomatis yang bisa dikontrol per bot, dan halaman **Console** realtime.

Versi ini menyelesaikan tahap probe 0.3.x sebelumnya yang masih setengah jalan
(fitur baru sakelar UI, Config masih demo, Console belum terhubung). Sekarang
seluruh engine asli dari `BotDUTA-v2.13.0-auto-storage-chest-count.zip` terpasang
dan dipanggil oleh aplikasi.

> ⚠️ **Penting soal keamanan:** ZIP lama (`BotDUTA-Android-Runtime-0.3.10`) ternyata
> masih berisi **password bot asli dan Discord webhook URL di dalam `bots.js` /
> `app.config.js`**, padahal README lamanya mengklaim sudah dibersihkan. Karena
> repository-mu publik, **segera ganti password bot di server dan rotasi webhook
> Discord tersebut**. Versi 0.4.0 ini sudah dibersihkan (hanya contoh) dan
> password/webhook hanya tersimpan di HP pengguna.

---

## Fitur yang sudah terhubung ke engine (bukan simulasi)

| Fitur BotDUTA v2.13.0 | Di aplikasi |
|---|---|
| Auto Register / Login (AuthMe, deteksi Title/Chat) | Otomatis setelah spawn, password & format perintah per bot / global |
| Pindah server (`targetServer`, mis. `/server caveblock`) | Field "Perintah pindah server" di form bot |
| Smart / Auto Reconnect (jeda 5→10→20→40→60 dtk) | Otomatis, bisa diatur di Config |
| Recovery / Resume fitur setelah reconnect | Otomatis (state per username) |
| Auto Attack (mob farm, pilihan senjata otomatis) | Halaman Fitur (per bot) + console `attack` |
| Auto Fishing + Fish Pellet (Magic Fishing Rod) | Halaman Fitur + console `fish` |
| Macro Quantum Storage (`/sell all`) | Halaman Fitur + console `mc` |
| Auto Buy Iron Golem Spawner (`/shard` + shop) | Halaman Fitur + console `autobuy` |
| Auto Storage (Chest/Barrel/Shulker, hitung isi container) | Otomatis sebagai bagian Auto Buy; sakelarnya di halaman Fitur |
| Important Chat → Discord Webhook | Otomatis; kata kunci & URL diatur di Config |
| Console desktop (`help/list/say/drop/mc/fish/attack/autobuy/stop/...`) | Halaman **Console** + tombol perintah cepat |

## Halaman aplikasi

- **Home/Dashboard** — status runtime, total bot online, tombol **Start/Stop Semua Bot**,
  kartu bot, dan aktivitas terakhir.
- **Bots** — daftar profil bot: Connect/Disconnect, Edit, Hapus, langsung ke Console.
  Tombol **＋ Tambah Bot**.
- **Form Tambah/Edit Bot (konfigurasi full per bot)**
  - Username Minecraft
  - Host/IP server dan **Port**
  - Deteksi DNS SRV otomatis (bisa dimatikan)
  - Perintah pindah server (`targetServer`)
  - Auth: **Offline** atau **Microsoft**
  - Versi Minecraft: otomatis / pilihan / manual
  - **Password login**, **password register** (opsional)
  - **Perintah register & login** khusus server (opsional, placeholder `{password}` `{username}`)
  - Diagnostik: Test Internet, Test TCP (SRV + IPv4/IPv6), Deteksi Versi via Server List Ping
- **Fitur** — sakelar Auto Attack, Auto Buy, Auto Fishing, Macro **per bot** yang langsung
  menjalankan engine. Bot offline → sakelar menjadi *preset recovery* yang dipulihkan
  otomatis setelah bot spawn. Sakelar Auto Storage ada di sini (bagian dari Auto Buy).
- **Console** — log realtime semua bot (filter per bot, auto-scroll, salin log),
  input perintah console, tombol perintah cepat, dan **Quick Chat** ke bot tertentu.
- **Config** — seluruh konfigurasi global BotDUTA v2.13.0, bisa disimpan tanpa edit kode:
  versi/auth/webhook/kata kunci chat, sakelar fitur global, Auto Attack (jarak, cooldown,
  prioritas senjata, daftar mob), Auto Buy (perintah, slot, saldo minimum, interval),
  Auto Storage (item, sisa inventory, radius), Fishing, Macro, Reconnect, AutoLogin
  (timeout + pola regex register/login/sukses), dan Webhook.

## Cara pakai

1. Buka aplikasi, pastikan kartu **Local Runtime** menampilkan `RUNTIME AKTIF`.
2. Menu **Bots → ＋ Tambah Bot**, isi username, host, port, password, dst. → **Simpan Bot**.
   Gunakan tombol diagnosa untuk memastikan server terjangkau dari HP.
3. Tekan **Connect** pada kartu bot (atau Start Semua Bot). Status melewati
   `CONNECTING → LOGGED_IN → AUTHENTICATING → CONNECTED`.
4. Atur fitur di halaman **Fitur** (atau lewat Console: mis. `fish TestBot`, `attack all`).
5. Pantau semuanya di halaman **Console**. Hentikan bot dengan **Disconnect**
   (auto reconnect dimatikan) — bukan sekadar tutup aplikasi.

Catatan perilaku penting (sama seperti versi desktop):

- Perintah `stop` di console / tombol Disconnect bersifat **manual stop**:
  semua fitur dimatikan, state recovery dibersihkan, dan bot **tidak** reconnect.
  Tekan Connect lagi untuk menjalankan.
- Fitur yang sedang aktif tersimpan per username. Bila koneksi putus tak terduga,
  bot reconnect dengan jeda bertingkat lalu fitur dipulihkan otomatis.
- Perubahan di halaman Config langsung disimpan dan dipakai engine. Beberapa nilai
  config berlaku untuk start fitur/koneksi berikutnya — restart bot untuk menerapkan
  ke sesi yang sedang berjalan.

## Cara build APK (via GitHub Actions — cara yang dipakai repo ini)

Runtime Node.js Mobile + dependensi Mineflayer yang dipin tidak di-commit ke repo;
workflow `.github/workflows/build-apk.yml` yang sudah termasuk di project ini
mengunduhnya, memverifikasinya (checksum Node Mobile 24.22.1-0, pin commit
Mineflayer/Minecraft 26.3), membangun APK, lalu menjalankan smoke test di emulator.

> **Catatan repo SHA-256:** repository `BotDUTA-Android-Preview` memakai object
> format SHA-256, sehingga `actions/checkout@v4` gagal dengan
> `fatal: mismatched algorithms: client sha1; server sha256`. Workflow ini
> **sengaja tidak memakai actions/checkout sama sekali** — source diunduh
> sebagai ZIP lewat REST API GitHub, yang tidak bergantung algoritma hash repo.
> Workflow juga memakai `setup-android@v4` (bukan v3) karena v3 meminta paket
> legacy `tools` yang sudah dihapus Google dari SDK repository
> (`Failed to find package 'tools'`).

1. Push **isi folder ini** (bukan folder bersarang) ke root repository
   `DutaNEW/BotDUTA-Android-Preview`, sehingga di repo ada `app/`, `build.gradle.kts`,
   dan `.github/workflows/build-apk.yml`.
   Hapus/abaikan workflow lama `build-apk-checkout-fix.yml` dan file `s` di repo
   agar tidak membingungkan.
2. Buka tab **Actions → Build BotDUTA Android 0.4.0 (Full Features) → Run workflow**.
3. Unduh artefak **`BotDUTA-Android-0.4.0`** (berisi `app-debug.apk`) dan file lockfile-nya.
4. Install APK di HP, buka aplikasi, tunggu runtime aktif, lalu tambah bot.

### Update: APK baru menimpa aplikasi lama

Mulai build ini, `assembleDebug` ditandatangani dengan file kunci yang sama di
root repo: `botduta-update.keystore` (alias `botduta`, SHA-256 sertifikat:
`2D:B9:5F:FB:8E:04:58:19:12:2C:6F:E0:1D:EE:B3:AE:85:15:D7:52:EC:D0:F4:4D:1F:58:8F:DF:0F:4A:35:7E`).
Karena `applicationId` tetap `site.serbatools.botduta` dan `versionCode` selalu
naik, build berikutnya bisa langsung diinstall di atas aplikasi lama — data bot
dan pengaturan tetap ada.

Penting: build lama sebelum kunci tetap ini memakai debug key acak dari
runner CI, jadi **sekali ini saja** aplikasi lama harus di-uninstall dulu
sebelum memasang build berkunci tetap. Setelah itu tidak perlu uninstall lagi,
asal file `botduta-update.keystore` dan passwordnya tidak diganti/dihapus. File `botduta-update.keystore.b64` adalah salinan teks dari kunci yang sama; workflow mengubahnya kembali menjadi file biner sebelum build bila file biner tidak ikut ter-commit.
Kunci ini hanya untuk update sideload; untuk Play Store nanti buat kunci
upload terpisah di GitHub Secrets.

Build lokal di Android Studio juga bisa, tetapi langkah staging `libnode.so`,
header Node, `npm ci`, dan overlay data Minecraft 26.3 (lihat workflow) harus
dilakukan manual — karena itu workflow CI di atas adalah jalur yang disarankan.

## Arsitektur (singkat)

```
WebView UI (assets/index.html)
   └─ HTTP 127.0.0.1:3210
        └─ main.js  (di dalam BotRuntimeService — foreground service + WakeLock)
             ├─ profil & settings  (filesDir aplikasi: botduta-bots.json, botduta-settings.json)
             ├─ engine BotDUTA v2.13.0  (folder botduta/: autologin, attack, fishing,
             │                            macro, autobuy+storage, reconnect, webhook, ...)
             └─ koneksi Mineflayer ──► server Minecraft
```

- `BotRuntimeService` adalah pemilik runtime Node. Ia tetap berjalan saat aplikasi
  ditutup dari recents, selama notifikasi "BotDUTA aktif" masih ada. Hentikan bot
  dari aplikasi (Disconnect / Stop Semua) untuk mematikan sesi bot.
- Folder data (`filesDir`) dikirim ke `main.js` lewat argv, jadi profil bot &
  pengaturan **tidak hilang saat update APK**. State recovery (`botduta/data`)
  juga dicadangkan otomatis sebelum ekstraksi ulang runtime.
- Ekstraksi runtime dari APK digated fingerprint berupa isi
  `runtime-manifest.json` **ditambah waktu update APK**, sehingga setiap APK
  baru selalu mengekstrak `nodejs-project` terbaru — kode lama tidak pernah
  tertahan di folder data hanya karena lockfile tidak berubah.
- Password profil disimpan dengan mode file `0600` di folder privat aplikasi.
  Tetap saja: uninstall aplikasi menghapus semua data, dan APK yang sudah berisi
  profil jangan dibagikan.

## Yang sudah diverifikasi & batasannya (jujur)

- ✅ Seluruh JavaScript lulus `node --check`; API runtime diuji lokal:
  CRUD profil, penyimpanan settings + file config engine yang digenerate,
  toggle fitur, console commands & log streaming, diagnosa jaringan.
- ✅ Uji end-to-end dengan server Minecraft lokal (protokol 1.20.1): bot bisa
  `spawn`, AutoLogin selesai, status `CONNECTED`, Attack bisa dinyalakan/dimatikan
  secara live, chat & `targetServer` sampai ke server, kick memicu
  `RECONNECTING`, dan Disconnect manual membatalkan reconnect.
- ✅ Jalur **join + AutoLogin terverifikasi di HP fisik pengguna** terhadap
  server live (hamauniverse.my.id) melalui alur probe aktif autologin-r8:
  bot selesai login lalu mengirim perintah pindah server. Build APK tetap
  lewat GitHub Actions + smoke test emulator di workflow.
- ⚠️ Stack runtime tetap memakai pin eksperimental Minecraft **26.3**
  (Mineflayer/protokol commit komunitas dari 0.3.x) dengan gate `runtimeReady`.
  Server dengan versi lain tetap bisa dicoba lewat deteksi versi otomatis /
  pilihan versi per bot, tetapi kompatibilitas protokol mengikuti Mineflayer.
- ⚠️ Auth Microsoft memerlukan alur login akun Microsoft Mineflayer (kode
  perangkat tampil di Console). Untuk server offline-mode/cracked gunakan
  Auth **Offline** (default).
- ⚠️ Beberapa fitur bergantung perilaku server (isi menu shop, lore Magic
  Fishing Rod, klik inventory). Kode engine v2.13.0 dipertahankan apa adanya;
  bila di server-mu ada perbedaan format, sesuaikan lewat halaman Config
  (slot, perintah, pola regex, nama item).

## AutoLogin: probe aktif + deteksi pasif (r8)

Bot tidak lagi hanya menunggu prompt server. Setelah spawn dan buffer pesan
pra-spawn diputar ulang, bot mengirim probe perintah register **tanpa
password** (kata perintah diambil dari template profil):

0. Balasan **already logged** (mis. reconnect saat sesi server masih dianggap sudah login) → bot langsung melanjutkan ke perintah pindah server tujuan, tanpa mengirim LOGIN.
1. Balasan **already registered** → bot mengirim LOGIN.
2. Balasan **Usage: /register <password> ...** → jumlah placeholder
   `<...>`/`[...]` pada Usage dihitung, lalu register dikirim dengan
   password sebanyak itu (plugin AuthMe-style umumnya 2, plugin lain bisa
   1). Tanpa placeholder, cadangan berurutan: jumlah `{password}` pada
   template profil → 1 → naik sekali bila server membalas Usage lagi.
3. Password salah / register ditolak / Usage berulang → bot berhenti dan
   mencatat alasannya di Console; perintah target server tidak dikirim.
4. Setelah LOGIN, title/pesan pendek “Logged in!” juga dianggap sukses. Bila
   indikator sukses tidak datang sampai batas respons, engine mengirim probe
   konfirmasi sekali; bila sesi dinyatakan belum terkonfirmasi, LOGIN dikirim
   ulang satu kali sebagai percobaan akhir.

Deteksi pasif (chat/title/actionbar/bossbar/scoreboard/jendela/dialog/dst.)
tetap berjalan bersamaan: ia menjadi jalur utama bila prompt datang
duluan, dan cadangan bila probe tidak dibalas. Di protocol 26.3 komponen
teks dikirim sebagai NBT mentah (`anonymousNbt`); engine meng-unwrap-nya
menjadi teks biasa sebelum pencocokan pola. Buffer teks pra-spawn bersama
(`attachEarlyTextBuffer`) dipakai baik jalur Android (`main.js`) maupun
jalur desktop (`features/bot/index.js`) agar tidak drift.

Baris log penting saat troubleshooting di Console:

- `engine autologin-r8 aktif` — bukti versi engine
  yang benar-benar berjalan (stamp build).
- `probe status akun ...` dan `probe: ...` — hasil klasifikasi balasan server.
- `autentikasi terkonfirmasi (already_authenticated)` — server menyatakan bot sudah login, misalnya balasan “You are already logged!” saat reconnect.
- `memeriksa ulang status sesi dengan probe` — indikator sukses LOGIN tidak diterima; engine memeriksa status lalu dapat mengirim ulang LOGIN satu kali.
- `[ERROR] [<username>] ERROR: read ECONNRESET` — error soket pra-login tetap memakai username profil; stack dobel dari Mineflayer dimatikan agar log ringkas.

Uji regresi engine tanpa server Minecraft (bot tiruan):

```
cd app/src/main/assets/nodejs-project
node scripts/test-autologin.js
```

## Struktur penting

```
app/src/main/assets/index.html          UI aplikasi (semua halaman)
app/src/main/assets/nodejs-project/
  main.js                               API lokal + penghubung semua engine
  scripts/test-autologin.js             uji mock AutoLogin (node scripts/test-autologin.js)
  botduta/                              engine BotDUTA v2.13.0 (desktop-compatible)
  package.json                          dependensi runtime yang dipin CI
app/src/main/java/.../MainActivity.kt       WebView + start service
app/src/main/java/.../BotRuntimeService.kt  foreground service pemilik Node
app/src/main/cpp/native-lib.cpp             JNI node::Start
.github/workflows/build-apk.yml             build APK + smoke test emulator
```

Gunakan hanya pada server yang mengizinkan bot/otomatisasi dan sesuai aturan server.

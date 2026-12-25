# BotDUTA v2.7 — Modular Architecture

## Isi versi ini
- Multi-bot Mineflayer; semua akun tetap didefinisikan di `bots.js`.
- Global state tetap satu di `state.js`.
- Auto reconnect, auto register/login berbasis Title/Subtitle/Action Bar dan pesan chat server, server navigation, important-chat detection, Discord webhook, console commands, dan macro Quantum Storage.
- Health monitoring dan statistics reporter tidak disertakan.
- Auto Fishing tersedia sebagai modul terpisah; Auto Mining belum diimplementasikan.

## Auto Register / Login
Bot memantau paket Title, Subtitle, Action Bar, dan pesan chat setelah spawn:
- Jika server menampilkan `/register <password>`, bot mengirim `/register password` (satu kali password).
- Jika server menampilkan `/login <password>`, bot mengirim `/login password`.
- Deteksi Title/Subtitle dilakukan dari paket protokol Minecraft, bukan OCR/screenshot.
- Jika server tidak meminta autentikasi selama `promptDetectionTimeout`, bot tidak mengirim perintah login/register.
- Jika server meminta login setelah register, bot akan melanjutkan login.
- Bot hanya melanjutkan ke `targetServer` setelah autentikasi dikonfirmasi melalui pola pesan sukses.

Password `password` di `bots.js` digunakan untuk register dan login. Opsional:
- `registerPassword`: password khusus register.
- `registerCommand`: format perintah register khusus server.
- `loginCommand`: format perintah login khusus server.

Contoh jika format server berbeda:
```js
{
  username: 'NamaBot',
  host: 'play.server.net',
  password: 'password-rahasia',
  registerCommand: '/register {password}',
  loginCommand: '/login {password}'
}
```

Pola deteksi pesan dan format perintah global dapat diubah di `features/autologin/config.js`. Server yang memakai bahasa atau kalimat berbeda mungkin memerlukan tambahan regex pada file tersebut. Jangan bagikan password atau webhook rahasia.

## Instalasi
1. Ekstrak ZIP.
2. Edit `bots.js`: isi username, host, port, targetServer, dan password.
3. Edit `config/app.config.js`: sesuaikan versi Minecraft, auth, webhook URL, dan keyword chat.
4. Jalankan `npm install`.
5. Jalankan `npm start`.

## Auto Fishing + Fish Pellet
Auto Fishing dijalankan manual melalui console untuk bot tertentu atau semua bot. Sistem khusus ini mengenali Fish Pellet dengan item ID `brown_dye` dan Fishing Rod dengan item ID `fishing_rod`.

Sebelum memancing, bot akan mencari kedua item di inventory, melakukan klik kiri pada slot Fish Pellet untuk mengambilnya, lalu klik kiri pada slot Fishing Rod untuk memasangkan umpan. Setelah itu bot equip Fishing Rod dan menjalankan siklus `bot.fish()` Mineflayer.

Pastikan Fish Pellet dan Fishing Rod berada di inventory pemain (bukan di chest), dan server menerima interaksi klik inventory tersebut. Bot hanya mencoba memasang bait sekali setiap sesi Auto Fishing agar tidak terus-menerus memindahkan item. Jika server menggunakan nama internal item berbeda, ubah `baitName` atau `rodName` di `features/fishing/config.js`.

Konfigurasi tersedia di `features/fishing/config.js`: `enabled`, `rodName`, `baitName`, `baitDisplayName`, `attachBait`, `retryDelay`, `noRodRetryDelay`, `noBaitRetryDelay`, `actionDelay`, dan `inventoryClickDelay`. Fitur dapat dinyalakan/dimatikan secara global melalui `config/features.config.js` (`autoFishing`).

## Console
- `say <bot|all> <message>`
- `drop <bot|all>`
- `mc <bot|all>`
- `mcstop <bot|all>`
- `fish <bot|all>` — mulai Auto Fishing.
- `fishstop <bot|all>` — hentikan Auto Fishing.
- `list`
- `help`

Nama bot pada perintah harus sama persis dengan username di `bots.js`.

## Struktur
- `core/`: penghubung aplikasi dan registry bot.
- `features/`: otak dan konfigurasi setiap fitur.
- `config/`: konfigurasi umum dan sakelar fitur.
- `bots.js`: daftar semua akun.
- `state.js`: status global seluruh kumpulan bot.
- `utils/`: fungsi umum.

Gunakan hanya pada server yang mengizinkan bot/otomatisasi dan sesuai aturan server.

## Smart Auto Fishing (v2.5)

Auto Fishing membaca lore Magic Fishing Rod dari data item Mineflayer (bukan OCR):
- `Bait: 56/64 Fish Pellet` dibaca sebagai 56 pellet tersisa.
- `Durability: 62 / 64` dibaca sebagai 62 durability tersisa dari lore rod.
- Setelah setiap hasil tangkapan, bot memperbarui pembacaan bait dan durability.
- Saat bait mencapai `0`, bot mengambil `brown_dye` (Fish Pellet) dari inventory dan melakukan klik kiri pada slot Fishing Rod untuk memuat semua bait (maksimal 64), lalu memeriksa ulang lore.
- Saat durability mencapai `0`, bot menghentikan Auto Fishing. Peringatan awal dapat diatur di `features/fishing/config.js` (`durabilityWarningAt`, default 10).

Perintah tetap `fish all`, `fish <namaBot>`, `fishstop all`, dan `fishstop <namaBot>`.

Catatan: pembacaan lore bergantung pada apakah server mengirim lore sebagai NBT/component ke Mineflayer. Perlu uji langsung di server untuk memastikan format metadata HAMA UNIVERSE terbaca dan klik kiri memuat bait seperti tooltip server.


## Smart Auto Fishing v2.7 — Empty Bait & Safe Stop

Perbaikan berdasarkan metadata Magic Fishing Rod dari server HAMA/Slimefun:
- Membaca `magicfishing:bait-count` langsung dari `PublicBukkitValues`.
- Jika tag `magicfishing:bait-count` dihapus server saat umpan habis, rod dikenali melalui `slimefun:slimefun_item = MF_MAGIC_ROD` dan jumlah bait dianggap `0`.
- Saat bait `0`, bot mencoba mengisi ulang menggunakan Fish Pellet (`brown_dye`) dengan klik kiri, lalu memverifikasi jumlah bait dari inventory.
- Jika Fish Pellet tidak tersedia, pengisian gagal, atau bait tidak dapat diverifikasi, Auto Fishing dihentikan agar tidak mengulang pesan/error atau memancing tanpa umpan.
- Jika Fishing Rod tidak ditemukan/patah, Auto Fishing dihentikan.
- Jika durability mencapai `0`, Auto Fishing dihentikan. Peringatan durability rendah tetap tersedia.

Setelah menaruh Fish Pellet dan memperbaiki/mengganti rod, jalankan kembali `fish <namaBot>` atau `fish all`.

Catatan pengujian: pemeriksaan sintaks, parsing metadata NBT contoh, kondisi bait tag hilang, durability, dan integritas ZIP telah diuji lokal. Pengisian bait melalui klik inventory serta perilaku memancing tetap perlu dikonfirmasi langsung di server.


## v2.8.0 – AutoAuth HAMA UNIVERSE

- Register dikenali dari pesan chat `Welcome <username> to the server!`; username harus cocok dengan akun bot yang sedang berjalan.
- Login dikenali dari Title `You need to use /login <password>`.
- Format perintah register `/register {password}` (satu password) dan login `/login {password}`.
- Autentikasi dianggap berhasil ketika server mengirim indikator sukses, termasuk `If you do not want to login next time`.
- Pemberitahuan email dan 2FA tidak dianggap sebagai kegagalan autentikasi.
- Jika tidak ada indikator sukses setelah perintah dikirim, bot tidak melanjutkan perpindahan server.

Catatan: pesan `Welcome <username> to the server!` dipakai sebagai penanda register, bukan sebagai konfirmasi register berhasil.


## Auto Attack (v2.8.1)

Auto Attack dirancang untuk mob farm: hanya menyerang daftar mob hostile vanilla yang berada di depan bot dan dalam jarak konfigurasi. Bot tidak berjalan atau mengejar target. Senjata dipilih otomatis dari inventory (pedang, kapak, lalu trident berdasarkan prioritas).

Perintah console:
- `attack all` atau `attack <username>`
- `attackstop all` atau `attackstop <username>`
- `attack status`

Pengaturan ada di `features/attack/config.js`. Daftar mob hostile menggunakan allowlist agar pemain dan mob pasif tidak menjadi target. Mob modded tidak termasuk sampai ditambahkan secara eksplisit.


## v2.8.2 – Auto Attack target validity fix
- Memperbaiki pemeriksaan `isValid` pada target Auto Attack: entity yang tidak menyediakan properti `isValid` tidak lagi otomatis ditolak.
- Target tetap ditolak jika secara eksplisit ditandai `isValid === false`.


## v2.8.4 – Auto Attack Diagnostics
- Auto Attack mencetak ringkasan diagnostik setiap 3 detik: jumlah entity yang diterima Mineflayer, posisi/yaw bot, item di tangan, dan senjata yang dikenali di inventory.
- Menampilkan hingga 12 entity terdekat beserta nama, `type`, jarak, sudut terhadap arah bot, status `isValid`, dan alasan entity tidak lolos filter.
- Saat target ditemukan, log menampilkan target, jarak, senjata, dan saat perintah serangan dikirim. Error mencetak stack trace agar penyebabnya lebih mudah dilacak.
- Diagnostik aktif otomatis ketika `attack <username>` atau `attack all` dijalankan; tidak memerlukan perintah tambahan.

Catatan: diagnostik ini membantu menemukan titik masalah, bukan bukti bahwa serangan berhasil diterima server. Pengujian langsung di HAMA UNIVERSE tetap diperlukan.


## v2.8.5 – Auto Attack entity type compatibility fix
- Memperbaiki penyebab target tidak pernah dipilih: log server menunjukkan mob hostile memiliki `entity.type === 'hostile'`, sedangkan filter sebelumnya hanya menerima `type === 'mob'`.
- Sekarang Auto Attack menerima `type='hostile'` maupun `type='mob'`, tetap memvalidasi nama mob melalui allowlist hostile.
- Menambahkan `zombie_villager` ke allowlist hostile.
- Filter arah tetap dihapus; bot tetap di posisi dan memutar pandangan ke target.

## Auto Buy Iron Golem Spawner (v2.9.0)

Auto Buy berjalan per bot dan memeriksa saldo setiap 10 menit. Pemeriksaan pertama dilakukan 10 menit setelah perintah diaktifkan. Bot membaca balasan `/shard` dengan pola `HanaShard » <username>'s balance: <angka>`. Jika saldo minimal 1.500, bot membuka `/shop`, mengeklik slot 13 (baris kedua, kolom kelima), lalu menutup inventory. Setelah setiap pembelian bot meminta `/shard` lagi; pembelian berikutnya hanya dilakukan jika saldo terbaca berkurang dan masih minimal 1.500. Jika balasan saldo tidak terbaca, slot kosong, atau saldo tidak berkurang, siklus dihentikan untuk mencegah pembelian berulang tanpa kepastian.

Perintah console:
- `autobuy <username|all>` — aktifkan Auto Buy. Pemeriksaan pertama setelah 10 menit.
- `autobuystop <username|all>` — hentikan Auto Buy.
- `autobuy status` — lihat status setiap bot online.

Pengaturan ada di `features/autobuy/config.js`. Slot item default `13`, batas saldo `1500`, interval `10 menit`. Pastikan server mengizinkan otomatisasi. Fitur ini perlu diuji langsung di HAMA UNIVERSE untuk memastikan slot menu, event inventory, dan format chat cocok dengan versi server.


## Recovery System v2.10.0

- Smart Reconnect menggunakan jeda bertingkat: 5, 10, 20, 40, lalu maksimum 60 detik.
- Status fitur disimpan per akun di `data/state/<username>.json`.
- Setelah spawn dan urutan AutoAuth/join selesai, fitur yang sebelumnya aktif dipulihkan.
- Posisi tidak dipindahkan oleh bot; bot mengikuti posisi yang diberikan server.
- Perintah `stop <bot|all>` menghentikan bot secara manual, menonaktifkan seluruh fitur, dan mencegah reconnect otomatis.
- Saat aplikasi dijalankan ulang, state fitur yang tersimpan aktif dapat dipulihkan kembali.
- Auto Buy memulai ulang dengan membaca saldo baru; transaksi yang sedang berlangsung tidak diulang secara buta.

Catatan: state disimpan setiap kali fitur diaktifkan/dihentikan. Jika aplikasi dimatikan paksa tepat saat suatu aksi berlangsung, status transaksi eksternal (misalnya pembelian shop yang baru saja diklik) tetap harus diverifikasi oleh fitur terkait.


## Auto Storage untuk Auto Buy (v2.12.0)

- Auto Storage berjalan otomatis sebagai bagian dari Auto Buy; tidak perlu perintah terpisah.
- Setelah setiap pembelian Iron Golem Spawner, bot mencari container terdekat dalam radius 4 blok.
- Jenis container yang dikenali: Chest, Trapped Chest, Barrel, dan Shulker Box semua warna (termasuk varian warna yang memiliki nama block tersendiri).
- Bot mencoba container dari yang paling dekat; jika satu container tidak cukup atau gagal digunakan, bot mencoba container lain yang ditemukan.
- Bot menyimpan spawner berlebih dan mempertahankan minimal 1 spawner di inventory. Contoh: 11 spawner menjadi 10 tersimpan dan 1 tetap di inventory.
- Jika jumlah spawner di inventory 1 atau kurang, tidak ada item yang dipindahkan.
- Jika tidak ada container yang bisa dipakai atau ruang penyimpanan tetap tidak cukup, Auto Buy dihentikan sementara untuk mencegah inventory terus terisi dan item ter-drop.
- Pengaturan ada di `features/autobuy/storage.config.js`: `enabled`, `itemName`, `keepItemCount`, `searchRadius`, dan `maxContainersToCheck`.

Catatan: pengujian lokal hanya memeriksa sintaks dan struktur kode. Deteksi block, izin membuka container, serta proses deposit perlu dikonfirmasi langsung di server.


## v2.13.0 – Auto Storage Container Count
- Auto Storage sekarang membaca ulang isi container setelah deposit dan menghitung jumlah Iron Golem Spawner yang benar-benar ada di container yang digunakan.
- Log inventory spawner di akhir siklus Auto Buy dihapus; laporan utama menampilkan jumlah spawner di container.
- Jumlah yang dilaporkan adalah total pada container yang dibuka/digunakan dalam proses penyimpanan tersebut.

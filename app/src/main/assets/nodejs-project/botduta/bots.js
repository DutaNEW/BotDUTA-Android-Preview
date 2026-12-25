// CONTOH UNTUK MODE DESKTOP SAJA (node index.js).
//
// Di aplikasi Android, daftar bot TIDAK dibaca dari file ini. Bot dikelola
// dari menu "Bots" di aplikasi (Add Bot / Edit / Hapus) dan disimpan di
// penyimpanan privat aplikasi (botduta-bots.json pada filesDir Android).
//
// File ini dipertahankan agar source botduta/ tetap bisa dijalankan di
// desktop/Termux/VPS seperti BotDUTA v2.13.0 asli. Jangan pernah commit
// password asli atau webhook URL asli ke repository.
module.exports = [
  {
    username: 'ContohBot',
    host: 'play.example.net',
    port: 25565,
    targetServer: '/server survival',
    password: 'GANTI_DENGAN_PASSWORD_SERVER'
    // registerPassword: 'PASSWORD_REGISTER_KHUSUS_OPSIONAL',
    // registerCommand: '/register {password}',
    // loginCommand: '/login {password}'
  }
]

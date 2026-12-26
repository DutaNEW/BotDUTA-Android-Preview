// AutoAuth HAMA UNIVERSE
// Daftar pola di file ini disalin dari FALLBACK_* di engine.js — jaga selalu sama.
// (Di Android file ini di-generate ulang dari settings aplikasi saat boot.)
module.exports = {
  // Beri waktu agar pesan chat/title awal server sempat diterima.
  // 30 dtk: beri ruang untuk server yang mengirim prompt login/title agak
  // lambat setelah spawn (antrean/lag). Di server tanpa auth, perpindahan
  // server menunggu selama ini sebelum perintah target dikirim.
  promptDetectionTimeout: 30000,
  responseTimeout: 30000,
  moveDelay: 4000,
  loadDelay: 10000,
  randomMoveDelay: 1500,

  // HAMA UNIVERSE: register hanya memakai satu password.
  registerCommand: '/register {password}',
  loginCommand: '/login {password}',

  // Pola umum untuk server lain; register HAMA juga dideteksi secara dinamis
  // melalui pesan: Welcome <username> to the server!
  registerPromptPatterns: [
    '\\bnot registered\\b',
    '\\bunregistered\\b',
    '\\b(register|registration)\\b.{0,80}\\b(/register|password|account)\\b',
    '\\b(please|must|need to|you need to)\\b.{0,50}\\b(register|registration)\\b',
    '\\b/register\\b',
    '\\bbelum terdaftar\\b',
    '\\bregister\\b',
    'silakan.{0,40}daftar',
    'belum.{0,20}daftar',
    'daftar terlebih dahulu',
    'daftar dulu',
    'buat.{0,20}akun',
    '\\bpendaftaran\\b'
  ],

  loginPromptPatterns: [
    'you need to use\\s*/login',
    '\\b(login|log in|sign in)\\b.{0,80}\\b(/login|password|account)\\b',
    '\\b(please|must|need to|you need to)\\b.{0,50}\\b(login|log in|sign in)\\b',
    '\\b/login\\b',
    '\\blogin\\b',
    'silakan.{0,40}(login|masuk)',
    'masuk dengan.{0,30}password',
    '(login|masuk) terlebih dahulu',
    'ketik.{0,30}/login',
    'gunakan.{0,30}/login',
    'sudah punya akun.{0,60}login'
  ],

  // Pesan ini muncul setelah autentikasi HAMA berhasil. Pemberitahuan email
  // dan 2FA bukan syarat login dan sengaja tidak dijadikan indikator gagal.
  successPatterns: [
    'if you do not want to login next time',
    'successfully registered',
    'registration successful',
    'registered successfully',
    'you are now registered',
    'account created',
    'successfully logged in',
    'login successful',
    'successfully authenticated',
    'welcome back',
    'berhasil mendaftar',
    'pendaftaran berhasil',
    'berhasil masuk',
    'login berhasil',
    'logged in successfully',
    'authentication successful',
    'you are now logged in',
    'already logged in',
    'already logged',
    'sudah login',
    'berhasil login',
    'login sukses',
    'sukses login',
    'selamat datang kembali',
    'autentikasi berhasil',
    'anda sudah login',
    'kamu sudah login',
    'password benar',
    'kata sandi benar',
    'berhasil terdaftar'
  ]
}

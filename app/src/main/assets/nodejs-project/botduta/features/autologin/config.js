// AutoAuth HAMA UNIVERSE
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
    '\\bbelum terdaftar\\b'
  ],

  loginPromptPatterns: [
    'you need to use\\s*/login',
    '\\b(login|log in|sign in)\\b.{0,80}\\b(/login|password|account)\\b',
    '\\b(please|must|need to|you need to)\\b.{0,50}\\b(login|log in|sign in)\\b',
    '\\b/login\\b'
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
    'sudah login',
    'berhasil login'
  ]
}

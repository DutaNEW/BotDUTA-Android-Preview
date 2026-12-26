const config = require('./config')
const { delay } = require('../../utils/delay')
const { cleanText } = require('../../utils/cleaner')
const { sendWebhook } = require('../webhook')

// ---------------------------------------------------------------------------
// Pola deteksi bawaan & balasan server
// ---------------------------------------------------------------------------
// Config AutoLogin ditulis dari settings aplikasi saat boot. Bila file
// settings lama menyimpan array pola kosong / timeout 0, deteksi login tidak
// boleh ikut mati — pola config karena itu SELALU digabung dengan fallback
// bawaan ini, dan timeout diberi lantai yang masuk akal. Daftar fallback di
// file ini adalah sumber utama; salinannya di defaultSettings main.js dan
// botduta/features/autologin/config.js harus selalu sama persis.
const FALLBACK_REGISTER_PROMPT_PATTERNS = [
  '\\bnot registered\\b', '\\bunregistered\\b',
  '\\b(register|registration)\\b.{0,80}\\b(/register|password|account)\\b',
  '\\b(please|must|need to|you need to)\\b.{0,50}\\b(register|registration)\\b',
  '\\b/register\\b', '\\bbelum terdaftar\\b',
  '\\bregister\\b', 'silakan.{0,40}daftar', 'belum.{0,20}daftar',
  'daftar terlebih dahulu', 'daftar dulu', 'buat.{0,20}akun', '\\bpendaftaran\\b'
]
const FALLBACK_LOGIN_PROMPT_PATTERNS = [
  'you need to use\\s*/login',
  '\\b(login|log in|sign in)\\b.{0,80}\\b(/login|password|account)\\b',
  '\\b(please|must|need to|you need to)\\b.{0,50}\\b(login|log in|sign in)\\b',
  '\\b/login\\b',
  '\\blogin\\b', 'silakan.{0,40}(login|masuk)', 'masuk dengan.{0,30}password',
  '(login|masuk) terlebih dahulu', 'ketik.{0,30}/login', 'gunakan.{0,30}/login',
  'sudah punya akun.{0,60}login'
]
const FALLBACK_SUCCESS_PATTERNS = [
  'if you do not want to login next time', 'successfully registered',
  'registration successful', 'registered successfully', 'you are now registered',
  'account created', 'successfully logged in', 'login successful',
  'successfully authenticated', 'welcome back', 'berhasil mendaftar',
  'pendaftaran berhasil', 'berhasil masuk', 'login berhasil',
  'logged in successfully', 'authentication successful',
  'you are now logged in', 'already logged in', 'already logged', 'sudah login', 'berhasil login',
  'login sukses', 'sukses login', 'selamat datang kembali', 'autentikasi berhasil',
  'anda sudah login', 'kamu sudah login', 'password benar', 'kata sandi benar',
  'berhasil terdaftar'
]
// Sesi yang oleh server dinyatakan sudah login. Pesan ini bisa datang
// sebagai balasan probe /register pada reconnect. Ia harus didahulukan
// daripada prompt login/register lama yang masih ada di buffer gabungan,
// supaya bot tidak mengirim LOGIN yang tidak perlu dan langsung pindah
// ke server tujuan.
const ALREADY_LOGGED_PATTERNS = [
  '\\byou\\s+are\\s+already\\s+logged(?:\\s+in)?\\b',
  '\\balready\\s+logged(?:\\s+in)?\\b',
  '\\balready\\s+authenticated\\b'
]
// Balasan server pada probe aktif (lihat authenticate): bukan prompt pasif,
// melainkan jawaban atas perintah kosong yang kita kirim sendiri.
const ALREADY_REGISTERED_PATTERNS = [
  'already registered', 'sudah terdaftar', 'akun sudah ada',
  'already have an account', 'sudah memiliki akun'
]
const WRONG_PASSWORD_PATTERNS = [
  'wrong password', 'incorrect password', 'invalid password',
  'password salah', 'kata sandi salah', 'password tidak benar'
]
const REGISTER_ERROR_PATTERNS = [
  'passwords do not match', 'password tidak sama', 'tidak cocok',
  'too short', 'terlalu pendek', 'password harus', 'kata sandi terlalu pendek',
  'password must contain', 'minimal\\s+\\d+\\s+(karakter|character)'
]

function unionPatterns(...lists) {
  return [...new Set(lists.flatMap(list => Array.isArray(list) ? list.filter(pattern => typeof pattern === 'string' && pattern) : []))]
}
const REGISTER_PROMPT_PATTERNS = unionPatterns(config.registerPromptPatterns, FALLBACK_REGISTER_PROMPT_PATTERNS)
const LOGIN_PROMPT_PATTERNS = unionPatterns(config.loginPromptPatterns, FALLBACK_LOGIN_PROMPT_PATTERNS)
const SUCCESS_PATTERNS = unionPatterns(config.successPatterns, FALLBACK_SUCCESS_PATTERNS)

// Lantai 30 detik: settings tersimpan lama bisa berisi timeout kecil yang
// membuat deteksi menyerah sebelum prompt server sempat tiba.
const PROMPT_TIMEOUT = Math.max(Number(config.promptDetectionTimeout) > 0 ? Number(config.promptDetectionTimeout) : 0, 30000)
const RESPONSE_TIMEOUT = Math.max(Number(config.responseTimeout) > 0 ? Number(config.responseTimeout) : 0, 30000)
const MOVE_DELAY = Number.isFinite(Number(config.moveDelay)) ? Number(config.moveDelay) : 4000
const LOAD_DELAY = Number.isFinite(Number(config.loadDelay)) ? Number(config.loadDelay) : 10000
const RANDOM_MOVE_DELAY = Number.isFinite(Number(config.randomMoveDelay)) ? Number(config.randomMoveDelay) : 1500
// Probe aktif: jeda sebelum probe pertama, tenggat tunggu balasan per probe,
// dan jumlah maksimum probe. Nilai config hanya untuk pengujian/penyetelan
// lanjutan; default di bawah dipakai pada instalasi normal.
const PROBE_DELAY_MS = Number.isFinite(Number(config.probeDelayMs)) && Number(config.probeDelayMs) >= 0 ? Number(config.probeDelayMs) : 1000
const PROBE_REPLY_TIMEOUT_MS = Number(config.probeReplyTimeoutMs) > 0 ? Number(config.probeReplyTimeoutMs) : 8000
const PROBE_MAX_ATTEMPTS = Number.isFinite(Number(config.probeMaxAttempts))
  ? Math.min(5, Math.max(1, Math.floor(Number(config.probeMaxAttempts)))) : 3
const ENGINE_BUILD = 'autologin-r8'

// ---------------------------------------------------------------------------
// Utilitas teks & koneksi
// ---------------------------------------------------------------------------
function isConnected(bot) {
  return Boolean(bot && bot._client && !bot._client.ended)
}

function matchesAny(text, patterns = []) {
  return patterns.some(pattern => {
    try { return new RegExp(pattern, 'i').test(text) }
    catch (err) {
      console.warn('[AUTOLOGIN] Pola regex tidak valid:', pattern)
      return false
    }
  })
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Normalisasi teks pesan dari semua saluran: karakter kontrol/newline
// diganti spasi (cleanText menghapusnya begitu saja sehingga kata yang
// terbelah antar-komponen menempel), spasi dirapatkan, huruf kecil semua.
function normalizeText(rawText) {
  return cleanText(String(rawText == null ? '' : rawText).replace(/[\x00-\x1F\x7F]+/g, ' '))
    .toLowerCase().replace(/\s+/g, ' ').trim()
}

// ---------------------------------------------------------------------------
// Konversi komponen teks, termasuk NBT mentah protocol 26.3/777
// ---------------------------------------------------------------------------
// Di protocol 26.3/777 komponen teks title/chat/bossbar dikirim sebagai
// NBT mentah (anonymousNbt: {type:'compound',value:{...}}), bukan objek
// komponen JSON biasa. Tanpa unwrap, extractor lama membaca teks kosong
// sehingga prompt login berbasis title tidak pernah terlihat.
const NBT_TAG_TYPES = new Set(['byte', 'short', 'int', 'long', 'float', 'double', 'string', 'byte-array', 'string-array', 'int-array', 'long-array', 'list', 'compound'])
function isNbtTag(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
    typeof value.type === 'string' && NBT_TAG_TYPES.has(value.type) && 'value' in value)
}
function unwrapNbt(value) {
  if (Array.isArray(value)) return value.map(unwrapNbt)
  if (isNbtTag(value)) {
    if (value.type === 'compound') {
      const out = {}
      for (const [key, val] of Object.entries(value.value || {})) out[key] = unwrapNbt(val)
      return out
    }
    if (value.type === 'list') return (Array.isArray(value.value) ? value.value : []).map(unwrapNbt)
    return value.value
  }
  if (value && typeof value === 'object') {
    const out = {}
    for (const [key, val] of Object.entries(value)) out[key] = unwrapNbt(val)
    return out
  }
  return value
}

function componentToText(value) {
  if (value == null) return ''
  if (isNbtTag(value)) return componentToText(unwrapNbt(value))
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (Array.isArray(value)) return value.map(componentToText).join('')
  if (typeof value === 'object') {
    let result = ''
    if (value.text != null) result += componentToText(value.text)
    if (value.translate != null && !result) result += String(value.translate)
    if (value.with) result += componentToText(value.with)
    if (value.extra) result += componentToText(value.extra)
    return result
  }
  return ''
}

function packetText(packet) {
  if (packet == null) return ''
  if (typeof packet === 'string') return packet
  if (typeof packet !== 'object') return String(packet)
  return componentToText(packet.text ?? packet.title ?? packet.content ?? packet.message ?? packet)
}

// Saluran teks yang mungkin dipakai server untuk menampilkan sesuatu ke
// pemain: chat, title, action bar, boss bar, scoreboard, jendela/dialog,
// buku, dan payload plugin.
function isInterestingPacket(name) {
  return /(title|action_bar|chat|message|boss_bar|scoreboard|team|window|container|book|dialog|payload|slot)/i.test(name || '')
}

function deepPacketText(value, depth = 0) {
  if (value == null || depth > 6) return ''
  if (isNbtTag(value)) return deepPacketText(unwrapNbt(value), depth)
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return ''
  if (Array.isArray(value)) return value.map(item => deepPacketText(item, depth + 1)).join(' ')
  if (typeof value === 'object') {
    const parts = []
    if (typeof value.text === 'string') parts.push(value.text)
    if (typeof value.translate === 'string') parts.push(value.translate)
    for (const key of ['extra', 'with', 'content', 'title', 'message', 'name', 'displayName', 'entityName', 'prefix', 'suffix', 'pages', 'dialog', 'components', 'entries', 'value', 'text']) {
      if (value[key] !== undefined && !(key === 'text' && typeof value.text === 'string')) parts.push(deepPacketText(value[key], depth + 1))
    }
    return parts.join(' ')
  }
  return ''
}

function interestingPacketText(data) {
  return packetText(data) || deepPacketText(data)
}

// ---------------------------------------------------------------------------
// Perintah autentikasi: template, kata perintah, dan deteksi jumlah argumen
// ---------------------------------------------------------------------------
function buildCommand(template, password, username) {
  return String(template)
    .replace(/\{password\}/g, password)
    .replace(/\{username\}/g, username)
}

function commandWordOf(template, fallback) {
  const first = String(template || '').trim().split(/\s+/).filter(Boolean)[0]
  return first || fallback
}

function countTemplatePasswords(template) {
  return (String(template || '').match(/\{password\}/g) || []).length
}

function templateFor(options, type) {
  return type === 'register'
    ? (options.registerCommand || config.registerCommand || '/register {password}')
    : (options.loginCommand || config.loginCommand || '/login {password}')
}

// forcedCount: jumlah pengulangan password yang terdeteksi dari balasan
// Usage server. Tanpa forcedCount, jumlah {password} pada template dipakai
// (template tanpa placeholder berarti satu password di belakang kata perintah).
function sendAuthCommand(bot, options, type, forcedCount = null) {
  const password = type === 'register'
    ? (options.registerPassword || options.password)
    : options.password
  if (!password) throw new Error(`Password ${type} belum diisi untuk ${options.username}.`)

  const template = templateFor(options, type)
  const templateCount = countTemplatePasswords(template)
  if (templateCount > 0 && (forcedCount == null || forcedCount === templateCount)) {
    bot.chat(buildCommand(template, password, options.username))
  } else {
    const count = Math.max(1, forcedCount != null ? forcedCount : templateCount)
    const word = commandWordOf(template, type === 'register' ? '/register' : '/login')
    bot.chat(`${word} ${Array(count).fill(password).join(' ')}`)
  }
  console.log(`[AUTOLOGIN] ${options.username}: perintah ${type.toUpperCase()} dikirim.`)
}

// Hitung placeholder argumen pada teks Usage setelah kata perintah, misalnya
// "Usage: /register <password> <password>" -> 2. Placeholder bisa berbentuk
// <password>, [password], <pass>, <konfirmasi>, dsb. Tanpa tanda kurung,
// hitung kemunculan kata password pada sisa teks Usage.
function countUsagePlaceholders(segment) {
  const brackets = segment.match(/<[^<>\n]{1,40}>|\[[^\[\]\n]{1,40}\]/g)
  if (brackets && brackets.length) return brackets.length
  const words = segment.match(/\b(password|pass|kata\s+sandi|pw)\b/gi)
  return words ? words.length : 0
}

// Kembalikan { count } bila teks adalah balasan Usage untuk perintah tsb,
// null bila bukan. count bisa 0 bila Usage tidak mencantumkan placeholder.
function usageInfo(text, commandWord) {
  const lower = String(text || '')
  const word = String(commandWord || '').toLowerCase()
  if (!word) return null
  // searchable memuat teks saat ini dua kali (teks + combinedDisplay), jadi
  // kemunculan terakhir kata perintah yang dipakai agar placeholder pada
  // Usage tidak terhitung ganda.
  const idx = lower.lastIndexOf(word)
  if (idx < 0) return null
  if (!/usage|cara pakai|penggunaan|format/.test(lower)) return null
  return { count: countUsagePlaceholders(lower.slice(idx + word.length)) }
}

function hasAlreadyRegistered(text) {
  return matchesAny(text, ALREADY_REGISTERED_PATTERNS)
}

// Indikator sukses yang hanya berisi frasa "logged in" (mis. title AuthMe
// "Logged in!"). Pola SUCCESS_PATTERNS yang ada mengharuskan kata seperti
// successfully/successful, sehingga title pendek ini bisa terlewat. Negasi
// sederhana di depan frasa (not/never/belum/tidak) tidak dianggap sukses.
function hasLoggedInIndicator(text) {
  const value = String(text || '')
  const match = /\blogged\s+in\b/.exec(value)
  if (!match) return false
  const before = value.slice(Math.max(0, match.index - 30), match.index)
  return !/\b(not|never|belum|tidak)\b[^.!?]*$/.test(before)
}

// ---------------------------------------------------------------------------
// Pemasangan listener teks (dipakai deteksi utama, pemantau susulan, buffer)
// ---------------------------------------------------------------------------
// Satu tempat untuk semua saluran teks: messagestr, message, title client,
// dan catch-all raw packet. onPacketName (opsional) dipanggil untuk setiap
// packet yang lewat sehingga pemanggil bisa menghitung jenis packet.
function attachHandlers(bot, client, onText, onPacketName) {
  const clientListeners = []
  const onMessage = message => onText(message, 'chat')
  const onBotMessage = jsonMsg => {
    try { onText(componentToText(jsonMsg), 'message') } catch (_) {}
  }
  const onTitlePacket = packet => {
    if (packet && typeof packet === 'object' && packet.action &&
        !['title', 'subtitle', 'actionbar'].includes(packet.action)) return
    onText(packetText(packet), 'title')
  }
  const onPacket = (data, meta) => {
    const name = (meta && meta.name) || ''
    if (onPacketName) onPacketName(name)
    if (!isInterestingPacket(name)) return
    try { onText(interestingPacketText(data), 'packet:' + name) } catch (_) {}
  }

  bot.on('messagestr', onMessage)
  bot.on('message', onBotMessage)
  if (client) {
    for (const eventName of ['title', 'set_title_text', 'set_title_subtitle', 'set_action_bar_text']) {
      client.on(eventName, onTitlePacket)
      clientListeners.push([eventName, onTitlePacket])
    }
    client.on('packet', onPacket)
    clientListeners.push(['packet', onPacket])
  }
  return () => {
    bot.removeListener('messagestr', onMessage)
    bot.removeListener('message', onBotMessage)
    if (client) for (const [eventName, handler] of clientListeners) client.removeListener(eventName, handler)
  }
}

// Buffer teks sejak bot dibuat: prompt login/register server sering dikirim
// saat join, sebelum event 'spawn' Mineflayer. Isi buffer (bot._botDutaEarlyTexts)
// diputar ulang oleh authenticate() saat deteksi dimulai.
function attachEarlyTextBuffer(bot) {
  bot._botDutaSpawned = false
  bot._botDutaEarlyTexts = []
  const buffer = (text, source) => {
    if (bot._botDutaSpawned) return
    const value = String(text == null ? '' : text).trim()
    if (value && bot._botDutaEarlyTexts.length < 200) bot._botDutaEarlyTexts.push({ text: value, source })
  }
  attachHandlers(bot, bot._client, buffer)
  return bot._botDutaEarlyTexts
}

// ---------------------------------------------------------------------------
// Autentikasi saat join: probe aktif + deteksi pasif sebagai cadangan
// ---------------------------------------------------------------------------
// Strategi utama (probe): bot mengirim perintah register TANPA password.
// Server membalas dan dari balasannya status akun diketahui pasti:
//  - "already registered"        -> akun sudah ada, kirim LOGIN.
//  - "Usage: /register <...>"    -> belum terdaftar; jumlah placeholder pada
//                                   Usage menentukan password dikirim 1x/2x.
// Strategi pasif tetap jalan bersamaan: prompt chat/title/actionbar yang
// terdeteksi sewaktu probe belum dibalas langsung ditanggapi seperti biasa.
function authenticate(bot, options) {
  return new Promise(resolve => {
    let phase = 'detecting'
    let finished = false
    let timer
    let probeTimer
    let detachHandlers = () => {}
    const packetCounts = {}
    let combinedDisplay = ''
    let lastSeenText = ''
    let lastSeenAt = 0
    let probeAttempts = 0
    let probeDone = false
    let registerRetries = 0
    let loginRetries = 0
    let registerSendCount = 0
    let loginSendCount = 0
    let loginConfirmAttempts = 0
    let awaitingLoginConfirmation = false
    let loginConfirmationBuffer = ''
    const client = bot._client
    const username = String(options.username || bot.username || '').trim()
    const welcomePattern = username
      ? new RegExp(`welcome[^a-z0-9]{0,12}${escapeRegExp(username)}[^a-z0-9]{1,12}to[^a-z0-9]{1,6}the[^a-z0-9]{1,6}server`, 'i')
      : null
    const probeWord = commandWordOf(templateFor(options, 'register'), '/register')
    const loginWord = commandWordOf(templateFor(options, 'login'), '/login')
    const registerTemplateCount = countTemplatePasswords(templateFor(options, 'register'))
    const loginTemplateCount = countTemplatePasswords(templateFor(options, 'login'))

    console.log(`[AUTOLOGIN] ${username}: engine ${ENGINE_BUILD} aktif.`)

    const cleanup = () => {
      clearTimeout(timer)
      clearTimeout(probeTimer)
      detachHandlers()
    }

    const finish = (success, method, reason) => {
      if (finished) return
      finished = true
      cleanup()
      if (success) console.log(`[AUTOLOGIN] ${username}: autentikasi terkonfirmasi (${method}).`)
      else console.warn(`[AUTOLOGIN] ${username}: autentikasi tidak terkonfirmasi. ${reason || ''}`)
      resolve({ success, method, reason })
    }

    const armTimeout = (ms, message) => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (phase === 'detecting') {
          console.warn(`[AUTOLOGIN] ${username}: tidak ada pesan login terdeteksi dalam ${Math.round(ms / 1000)} detik, dianggap tidak perlu autentikasi.`)
          finish(true, 'not_required')
        }
        else finish(false, phase, message)
      }, ms)
    }

    // Setelah LOGIN dikirim, server yang lambat/sesi reconnect kadang tidak
    // mengirim teks sukses yang dikenali. Jangan langsung gagal pada batas
    // pertama: kirim probe status sekali. Bila balasannya menyatakan sesi
    // belum terkonfirmasi (already registered/Usage), LOGIN dikirim ulang
    // satu kali sebagai percobaan akhir.
    const armLoginTimeout = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (finished) return
        if (!isConnected(bot)) return finish(false, phase, 'Bot terputus.')
        if (phase !== 'logging_in') return
        if (loginConfirmAttempts >= 1) {
          return finish(false, phase, 'Tidak menerima indikator autentikasi berhasil setelah /login.')
        }
        loginConfirmAttempts++
        awaitingLoginConfirmation = true
        loginConfirmationBuffer = ''
        console.warn(`[AUTOLOGIN] ${username}: indikator sukses LOGIN belum diterima; memeriksa ulang status sesi dengan probe "${probeWord}".`)
        try { bot.chat(probeWord) } catch (err) { return finish(false, phase, err.message) }
        clearTimeout(timer)
        timer = setTimeout(() => {
          if (finished) return
          if (!isConnected(bot)) return finish(false, phase, 'Bot terputus.')
          if (phase !== 'logging_in') return
          awaitingLoginConfirmation = false
          console.warn(`[AUTOLOGIN] ${username}: probe konfirmasi tidak dibalas; mengirim ulang LOGIN satu kali.`)
          try { sendAuthCommand(bot, options, 'login', loginSendCount || null) } catch (err) { return finish(false, phase, err.message) }
          armTimeout(RESPONSE_TIMEOUT, 'Tidak menerima indikator autentikasi berhasil setelah /login.')
        }, Math.max(PROBE_REPLY_TIMEOUT_MS, 3000))
      }, RESPONSE_TIMEOUT)
    }

    function sendProbe() {
      if (finished || probeDone || phase !== 'detecting') return
      if (!isConnected(bot)) return finish(false, phase, 'Bot terputus.')
      probeAttempts++
      try {
        bot.chat(probeWord)
        console.log(`[AUTOLOGIN] ${username}: probe status akun (${probeAttempts}/${PROBE_MAX_ATTEMPTS}): mengirim "${probeWord}" tanpa password.`)
      } catch (err) {
        return finish(false, phase, err.message)
      }
      probeTimer = setTimeout(() => {
        if (finished || probeDone || phase !== 'detecting') return
        if (probeAttempts < PROBE_MAX_ATTEMPTS) {
          console.log(`[AUTOLOGIN] ${username}: probe belum dibalas server, mengirim ulang.`)
          sendProbe()
        } else {
          probeDone = true
          console.log(`[AUTOLOGIN] ${username}: probe tidak dibalas server; lanjut deteksi pasif sampai batas deteksi.`)
        }
      }, PROBE_REPLY_TIMEOUT_MS)
    }

    const clampedCount = count => Math.min(3, Math.max(1, count))

    const processText = (rawText, source) => {
      if (finished || !rawText) return
      if (!isConnected(bot)) return finish(false, phase, 'Bot terputus.')

      const text = normalizeText(rawText)
      if (!text) return
      const seenAt = Date.now()
      if (text === lastSeenText && seenAt - lastSeenAt < 2500) return
      lastSeenText = text
      lastSeenAt = seenAt
      combinedDisplay = `${combinedDisplay} ${text}`.slice(-2000)
      if (awaitingLoginConfirmation) loginConfirmationBuffer = `${loginConfirmationBuffer} ${text}`.slice(-2000)
      const searchable = `${text} ${combinedDisplay}`

      // HAMA: pesan Welcome <username> to the server! adalah penanda akun
      // perlu REGISTER. Harus cocok dengan username bot ini, bukan username lain.
      const asksRegister = (welcomePattern && welcomePattern.test(searchable)) ||
        matchesAny(searchable, REGISTER_PROMPT_PATTERNS)
      const asksLogin = matchesAny(searchable, LOGIN_PROMPT_PATTERNS)
      const authSucceeded = matchesAny(searchable, SUCCESS_PATTERNS)
      const alreadyLogged = matchesAny(searchable, ALREADY_LOGGED_PATTERNS)
      const loggedInIndicator = hasLoggedInIndicator(text)

      try {
        if (alreadyLogged) {
          return finish(true, 'already_authenticated')
        }
        if (loggedInIndicator && (phase === 'registering' || phase === 'logging_in')) {
          return finish(true, phase)
        }
        if (authSucceeded && (phase === 'registering' || phase === 'logging_in')) {
          return finish(true, phase)
        }

        // --- Jawaban atas probe aktif -------------------------------------
        if (phase === 'detecting' && probeAttempts > 0 && !probeDone) {
          if (hasAlreadyRegistered(searchable)) {
            probeDone = true
            clearTimeout(probeTimer)
            phase = 'logging_in'
            loginSendCount = loginTemplateCount || 1
            console.log(`[AUTOLOGIN] ${username}: probe: akun sudah terdaftar, mengirim LOGIN.`)
            sendAuthCommand(bot, options, 'login')
            armLoginTimeout()
            return
          }
          const usage = usageInfo(searchable, probeWord)
          if (usage) {
            probeDone = true
            clearTimeout(probeTimer)
            phase = 'registering'
            registerSendCount = clampedCount(usage.count > 0 ? usage.count : (registerTemplateCount || 1))
            console.log(`[AUTOLOGIN] ${username}: probe: balasan Usage menunjukkan register perlu ${registerSendCount} password, mengirim REGISTER.`)
            sendAuthCommand(bot, options, 'register', registerSendCount)
            armTimeout(RESPONSE_TIMEOUT, 'Tidak menerima indikator autentikasi berhasil setelah /register.')
            return
          }
        }

        // --- Penyesuaian saat register/login sedang berjalan ---------------
        if (phase === 'registering') {
          if (hasAlreadyRegistered(searchable)) {
            // Status berubah di tengah jalan (akun ternyata sudah ada):
            // lanjutkan ke LOGIN, bukan mengulang register.
            phase = 'logging_in'
            loginSendCount = loginTemplateCount || 1
            console.log(`[AUTOLOGIN] ${username}: akun sudah terdaftar, mengirim LOGIN.`)
            sendAuthCommand(bot, options, 'login')
            armLoginTimeout()
            return
          }
          const usage = usageInfo(text, probeWord)
          if (usage) {
            const wanted = clampedCount(usage.count > 0 ? usage.count : registerSendCount + 1)
            if (registerRetries < 1 && wanted !== registerSendCount) {
              registerRetries++
              registerSendCount = wanted
              console.log(`[AUTOLOGIN] ${username}: server membalas Usage lagi, register diulang dengan ${wanted} password.`)
              sendAuthCommand(bot, options, 'register', wanted)
              armTimeout(RESPONSE_TIMEOUT, 'Tidak menerima indikator autentikasi berhasil setelah /register.')
              return
            }
            return finish(false, phase, `Server tetap membalas Usage untuk register (dikirim ${registerSendCount} password): ${text.slice(0, 140)}`)
          }
          if (matchesAny(text, REGISTER_ERROR_PATTERNS)) {
            return finish(false, phase, `Register ditolak server: ${text.slice(0, 140)}`)
          }
        }

        if (phase === 'logging_in') {
          if (matchesAny(text, WRONG_PASSWORD_PATTERNS)) {
            return finish(false, phase, `Password ditolak server: ${text.slice(0, 140)}`)
          }
          if (awaitingLoginConfirmation && (hasAlreadyRegistered(loginConfirmationBuffer) || usageInfo(loginConfirmationBuffer, probeWord))) {
            awaitingLoginConfirmation = false
            console.log(`[AUTOLOGIN] ${username}: probe konfirmasi: sesi belum terkonfirmasi, mengirim ulang LOGIN.`)
            sendAuthCommand(bot, options, 'login', loginSendCount || null)
            armTimeout(RESPONSE_TIMEOUT, 'Tidak menerima indikator autentikasi berhasil setelah /login.')
            return
          }
          const usage = usageInfo(text, loginWord)
          if (usage) {
            const wanted = clampedCount(usage.count > 0 ? usage.count : loginSendCount + 1)
            if (loginRetries < 1 && wanted !== loginSendCount) {
              loginRetries++
              loginSendCount = wanted
              console.log(`[AUTOLOGIN] ${username}: server membalas Usage untuk login, login diulang dengan ${wanted} password.`)
              sendAuthCommand(bot, options, 'login', wanted)
              armLoginTimeout()
              return
            }
            return finish(false, phase, `Server membalas Usage untuk login: ${text.slice(0, 140)}`)
          }
        }

        // --- Jalur pasif (cadangan bila probe tidak dibalas) ----------------
        // Pesan sukses yang tiba TANPA prompt yang terdeteksi (mis. prompt
        // terkirim sebelum listener terpasang saat spawn, atau akun memang
        // sudah login) berarti autentikasi sudah beres.
        if ((authSucceeded || loggedInIndicator) && phase === 'detecting' && !asksLogin && !asksRegister) {
          return finish(true, 'already_authenticated')
        }

        // Login title memiliki prioritas bila server mengirim beberapa komponen.
        if (asksLogin && phase === 'detecting') {
          phase = 'logging_in'
          loginSendCount = loginTemplateCount || 1
          sendAuthCommand(bot, options, 'login')
          armLoginTimeout()
          return
        }

        if (asksRegister && phase === 'detecting') {
          phase = 'registering'
          registerSendCount = registerTemplateCount || 1
          sendAuthCommand(bot, options, 'register')
          armTimeout(RESPONSE_TIMEOUT, 'Tidak menerima indikator autentikasi berhasil setelah /register.')
        }
      } catch (err) {
        finish(false, phase, err.message)
      }
    }

    if (!isConnected(bot)) {
      finish(false, 'disconnected', 'Bot tidak terhubung.')
      return
    }

    detachHandlers = attachHandlers(bot, client, processText, name => {
      if (name) packetCounts[name] = (packetCounts[name] || 0) + 1
    })

    // Putar ulang pesan yang tiba sebelum spawn (prompt login server sering
    // dikirim saat join, sebelum event spawn Mineflayer).
    const earlyTexts = Array.isArray(bot._botDutaEarlyTexts) ? bot._botDutaEarlyTexts.splice(0) : []
    for (const entry of earlyTexts) {
      if (finished) break
      processText(entry && entry.text !== undefined ? entry.text : entry, (entry && entry.source) || 'awal')
    }
    if (!finished && phase === 'detecting') {
      armTimeout(PROMPT_TIMEOUT, 'Tidak ada permintaan autentikasi.')
      // Probe dijadwalkan setelah replay: prompt pasif yang sudah tertangkap
      // dari buffer membuat probe tidak perlu dikirim sama sekali.
      probeTimer = setTimeout(sendProbe, PROBE_DELAY_MS)
    }
  })
}

// Pemantau login susulan: dipasang bila jendela awal berakhir tanpa prompt
// terdeteksi. Hidup sampai autentikasi susulan berhasil atau bot berakhir;
// prompt yang datang belakangan (server lambat/antrean/pindah server) tetap
// direspons, termasuk balasan Usage atas register yang jumlah password-nya
// kurang.
function installLateAuthWatcher(bot, options) {
  const username = String(options.username || bot.username || '').trim()
  let done = false
  let loginSentAt = 0
  let registerSentAt = 0
  let loginAttempts = 0
  let registerAttempts = 0
  let registerRetries = 0
  let lastType = null
  let lastCount = 0
  let targetResent = false
  let combined = ''
  const probeWord = commandWordOf(templateFor(options, 'register'), '/register')
  const registerTemplateCount = countTemplatePasswords(templateFor(options, 'register')) || 1
  const loginTemplateCount = countTemplatePasswords(templateFor(options, 'login')) || 1
  let detachHandlers = () => {}

  const cleanup = () => {
    if (done) return
    done = true
    detachHandlers()
  }

  const handle = async (rawText, source) => {
    if (done) return
    if (!isConnected(bot)) return cleanup()
    const text = normalizeText(rawText)
    if (!text) return
    combined = `${combined} ${text}`.slice(-2000)
    const searchable = `${text} ${combined}`
    try {
      const tried = loginAttempts > 0 || registerAttempts > 0
      const alreadyLogged = matchesAny(searchable, ALREADY_LOGGED_PATTERNS)
      if ((tried && (matchesAny(text, SUCCESS_PATTERNS) || hasLoggedInIndicator(text))) || alreadyLogged) {
        console.log(`[AUTOLOGIN] ${username}: login susulan terkonfirmasi (${source}).`)
        if (options.targetServer && !targetResent) {
          targetResent = true
          await delay(MOVE_DELAY + Math.floor(Math.random() * RANDOM_MOVE_DELAY))
          if (!isConnected(bot)) return cleanup()
          console.log(`[AUTOLOGIN] ${username}: mengirim ulang perintah pindah server: ${options.targetServer}`)
          bot.chat(options.targetServer)
        }
        return cleanup()
      }
      if (lastType === 'login' && matchesAny(text, WRONG_PASSWORD_PATTERNS)) {
        console.warn(`[AUTOLOGIN] ${username}: password login susulan ditolak server: ${text.slice(0, 140)}`)
        return cleanup()
      }
      if (lastType === 'register') {
        const usage = usageInfo(text, probeWord)
        if (usage && registerRetries < 1) {
          const wanted = Math.min(3, Math.max(1, usage.count > 0 ? usage.count : lastCount + 1))
          if (wanted !== lastCount) {
            registerRetries++
            lastCount = wanted
            registerSentAt = Date.now()
            console.log(`[AUTOLOGIN] ${username}: server membalas Usage lagi, register susulan diulang dengan ${wanted} password.`)
            sendAuthCommand(bot, options, 'register', wanted)
            return
          }
        }
      }
      if (hasAlreadyRegistered(searchable) && loginAttempts === 0 && registerAttempts === 0) {
        loginAttempts++
        loginSentAt = Date.now()
        lastType = 'login'
        lastCount = loginTemplateCount
        console.log(`[AUTOLOGIN] ${username}: akun sudah terdaftar, mengirim LOGIN susulan.`)
        sendAuthCommand(bot, options, 'login')
        return
      }
      const now = Date.now()
      if (matchesAny(searchable, LOGIN_PROMPT_PATTERNS) && now - loginSentAt > 30000 && loginAttempts < 6) {
        loginAttempts++
        loginSentAt = now
        lastType = 'login'
        lastCount = loginTemplateCount
        console.log(`[AUTOLOGIN] ${username}: prompt login terdeteksi belakangan, mengirim perintah LOGIN.`)
        sendAuthCommand(bot, options, 'login')
        return
      }
      if (matchesAny(searchable, REGISTER_PROMPT_PATTERNS) && now - registerSentAt > 30000 && registerAttempts < 6) {
        registerAttempts++
        registerSentAt = now
        lastType = 'register'
        lastCount = registerTemplateCount
        console.log(`[AUTOLOGIN] ${username}: prompt register terdeteksi belakangan, mengirim perintah REGISTER.`)
        sendAuthCommand(bot, options, 'register')
      }
    } catch (err) {
      console.warn(`[AUTOLOGIN] ${username}: login susulan gagal: ${err.message}`)
      cleanup()
    }
  }

  if (!isConnected(bot)) return cleanup
  detachHandlers = attachHandlers(bot, bot._client, (rawText, source) => { handle(rawText, source) })
  bot.once('end', cleanup)
  console.log(`[AUTOLOGIN] ${username}: pemantau login susulan aktif (prompt yang datang belakangan tetap akan direspons).`)
  return cleanup
}

async function runJoinSequence(bot, options) {
  if (!isConnected(bot)) return
  const authResult = await authenticate(bot, options)
  if (!authResult.success || !isConnected(bot)) {
    console.warn(`[AUTOLOGIN] ${options.username}: tidak melanjutkan perpindahan server karena autentikasi belum dipastikan berhasil.`)
    return
  }

  // Tidak ada prompt yang terdeteksi dalam jendela awal: tetap siaga untuk
  // prompt yang datang belakangan (server lambat/antrean) daripada menyerah.
  if (authResult.method === 'not_required') installLateAuthWatcher(bot, options)

  if (authResult.method === 'registering' || authResult.method === 'logging_in') {
    await sendWebhook('🔐 Authentication', `Bot: ${options.username}\\nMetode: ${authResult.method}`)
  }
  if (options.targetServer) {
    await delay(MOVE_DELAY + Math.floor(Math.random() * RANDOM_MOVE_DELAY))
    if (!isConnected(bot)) return
    console.log(`[AUTOLOGIN] ${options.username}: mengirim perintah pindah server: ${options.targetServer}`)
    bot.chat(options.targetServer)
    await sendWebhook('🌍 Move', `Bot: ${options.username}\\nTarget: ${options.targetServer}`)
  }
  await delay(LOAD_DELAY)
  if (!isConnected(bot)) return
  await sendWebhook('🛌 AFK', `Bot: ${options.username}\\nServer: ${options.host}`)
}

module.exports = {
  runJoinSequence,
  authenticate,
  installLateAuthWatcher,
  attachEarlyTextBuffer,
  attachHandlers,
  componentToText,
  packetText,
  deepPacketText,
  interestingPacketText,
  isInterestingPacket,
  unwrapNbt,
  isNbtTag,
  usageInfo,
  countUsagePlaceholders,
  sendAuthCommand,
  ENGINE_BUILD
}

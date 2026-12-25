const config = require('./config')
const { delay } = require('../../utils/delay')
const { cleanText } = require('../../utils/cleaner')
const { sendWebhook } = require('../webhook')

// Fallback bawaan: config AutoLogin ditulis dari settings aplikasi saat
// boot. Bila file settings lama menyimpan array pola kosong / timeout 0,
// deteksi login tidak boleh ikut mati — pakai pola & timeout bawaan ini.
const FALLBACK_REGISTER_PROMPT_PATTERNS = [
  '\\bnot registered\\b', '\\bunregistered\\b',
  '\\b(register|registration)\\b.{0,80}\\b(/register|password|account)\\b',
  '\\b(please|must|need to|you need to)\\b.{0,50}\\b(register|registration)\\b',
  '\\b/register\\b', '\\bbelum terdaftar\\b'
,
  '\\bregister\\b', 'silakan.{0,40}daftar', 'belum.{0,20}daftar',
  'daftar terlebih dahulu', 'daftar dulu', 'buat.{0,20}akun', '\\bpendaftaran\\b'
]
const FALLBACK_LOGIN_PROMPT_PATTERNS = [
  'you need to use\\s*/login',
  '\\b(login|log in|sign in)\\b.{0,80}\\b(/login|password|account)\\b',
  '\\b(please|must|need to|you need to)\\b.{0,50}\\b(login|log in|sign in)\\b',
  '\\b/login\\b'
,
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
  'you are now logged in', 'already logged in', 'sudah login', 'berhasil login'
,
  'login sukses', 'sukses login', 'selamat datang kembali', 'autentikasi berhasil',
  'anda sudah login', 'kamu sudah login', 'password benar', 'kata sandi benar',
  'berhasil terdaftar'
]
function unionPatterns(...lists) {
  return [...new Set(lists.flatMap(list => Array.isArray(list) ? list.filter(pattern => typeof pattern === 'string' && pattern) : []))]
}
// Pola dari config SELALU digabung dengan fallback: config hasil generate
// dari settings lama di HP bisa berisi pola sempit yang mematikan deteksi.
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
const ENGINE_BUILD = 'autologin-r4'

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

function buildCommand(template, password, username) {
  return String(template)
    .replace(/\{password\}/g, password)
    .replace(/\{username\}/g, username)
}

function sendAuthCommand(bot, options, type) {
  const password = type === 'register'
    ? (options.registerPassword || options.password)
    : options.password
  if (!password) throw new Error(`Password ${type} belum diisi untuk ${options.username}.`)

  const template = type === 'register'
    ? (options.registerCommand || config.registerCommand || '/register {password}')
    : (options.loginCommand || config.loginCommand || '/login {password}')
  bot.chat(buildCommand(template, password, options.username))
  console.log(`[AUTOLOGIN] ${options.username}: perintah ${type.toUpperCase()} dikirim.`)
}

function componentToText(value) {
  if (value == null) return ''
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

// Saluran teks yang mungkin dipakai server untuk menampilkan prompt
// login/register. Di server HAMA, selama jendela deteksi tidak datang
// satu pun packet chat/title/actionbar — yang aktif adalah boss_bar,
// scoreboard, dan teams.
function isInterestingPacket(name) {
  return /(title|action_bar|chat|message|boss_bar|scoreboard|team|window|container|book|dialog|payload|slot)/i.test(name || '')
}

function deepPacketText(value, depth = 0) {
  if (value == null || depth > 6) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return ''
  if (Array.isArray(value)) return value.map(item => deepPacketText(item, depth + 1)).join(' ')
  if (typeof value === 'object') {
    const parts = []
    if (typeof value.text === 'string') parts.push(value.text)
    if (typeof value.translate === 'string') parts.push(value.translate)
    for (const key of ['extra', 'with', 'content', 'title', 'message', 'name', 'displayName', 'entityName', 'prefix', 'suffix', 'pages', 'dialog', 'components', 'entries', 'value']) {
      if (value[key] !== undefined) parts.push(deepPacketText(value[key], depth + 1))
    }
    return parts.join(' ')
  }
  return ''
}

function interestingPacketText(data) {
  return packetText(data) || deepPacketText(data)
}

function authenticate(bot, options) {
  return new Promise(resolve => {
    let phase = 'detecting'
    let finished = false
    let timer
    const packetCounts = {}
    let combinedDisplay = ''
    const client = bot._client
    const clientListeners = []
    const username = String(options.username || bot.username || '').trim()
    const welcomePattern = username
      ? new RegExp(`welcome[^a-z0-9]{0,12}${escapeRegExp(username)}[^a-z0-9]{1,12}to[^a-z0-9]{1,6}the[^a-z0-9]{1,6}server`, 'i')
      : null

    console.log(`[AUTOLOGIN] ${username}: engine ${ENGINE_BUILD} aktif (pola login=${LOGIN_PROMPT_PATTERNS.length} register=${REGISTER_PROMPT_PATTERNS.length} sukses=${SUCCESS_PATTERNS.length}, timeout deteksi=${PROMPT_TIMEOUT}ms)`)

    const cleanup = () => {
      clearTimeout(timer)
      bot.removeListener('messagestr', onMessage)
      bot.removeListener('message', onBotMessage)
      for (const [eventName, handler] of clientListeners) client.removeListener(eventName, handler)
    }

    const finish = (success, method, reason) => {
      if (finished) return
      finished = true
      cleanup()
      if (success) console.log(`[AUTOLOGIN] ${username}: autentikasi terkonfirmasi (${method}).`)
      else console.warn(`[AUTOLOGIN] ${username}: autentikasi tidak terkonfirmasi. ${reason || ''}`)
      // Ringkasan jenis packet yang benar-benar diterima server selama
      // deteksi: bukti diagnostik saluran mana yang dipakai prompt server.
      const packetSummary = Object.entries(packetCounts).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([name, count]) => `${name} x${count}`).join(', ')
      if (packetSummary) console.log(`[AUTOLOGIN] ${username}: paket selama deteksi: ${packetSummary}`)
      resolve({ success, method, reason })
    }

    const armTimeout = (ms, message) => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (phase === 'detecting') {
          console.warn(`[AUTOLOGIN] ${username}: tidak ada prompt login/register terdeteksi dalam ${Math.round(ms / 1000)} detik, dianggap tidak perlu autentikasi. Semua pesan selama deteksi tercatat di log atas.`)
          finish(true, 'not_required')
        }
        else finish(false, phase, message)
      }, ms)
    }

    let lastSeenText = ''
    let lastSeenAt = 0

    const processText = (rawText, source) => {
      if (finished || !rawText) return
      if (!isConnected(bot)) return finish(false, phase, 'Bot terputus.')

      const text = cleanText(String(rawText).replace(/[\x00-\x1F\x7F]+/g, ' ')).toLowerCase().replace(/\s+/g, ' ').trim()
      if (!text) return
      const seenAt = Date.now()
      if (text === lastSeenText && seenAt - lastSeenAt < 2500) return
      lastSeenText = text
      lastSeenAt = seenAt
      // Log semua pesan selama fase deteksi agar teks prompt asli server
      // terlihat di Console bila pola deteksi masih meleset.
      if (phase === 'detecting') console.log(`[AUTOLOGIN] ${username}: pesan ${source || 'chat'}: ${text.slice(0, 220)}`)
      combinedDisplay = `${combinedDisplay} ${text}`.slice(-2000)
      const searchable = `${text} ${combinedDisplay}`

      // HAMA: pesan Welcome <username> to the server! adalah penanda akun
      // perlu REGISTER. Harus cocok dengan username bot ini, bukan username lain.
      const asksRegister = (welcomePattern && welcomePattern.test(searchable)) ||
        matchesAny(searchable, REGISTER_PROMPT_PATTERNS)
      const asksLogin = matchesAny(searchable, LOGIN_PROMPT_PATTERNS)
      const authSucceeded = matchesAny(searchable, SUCCESS_PATTERNS)

      try {
        if (authSucceeded && (phase === 'registering' || phase === 'logging_in')) {
          return finish(true, phase)
        }

        // Pesan sukses yang tiba TANPA prompt login/register yang terdeteksi
        // (mis. prompt terkirim sebelum listener terpasang saat spawn, atau
        // akun memang sudah login) berarti autentikasi sudah beres. Tanpa
        // ini, kode menunggu sampai timeout lalu membatalkan perpindahan
        // server selamanya.
        if (authSucceeded && phase === 'detecting' && !asksLogin && !asksRegister) {
          return finish(true, 'already_authenticated')
        }

        // Login title memiliki prioritas bila server mengirim beberapa komponen.
        if (asksLogin && phase === 'detecting') {
          phase = 'logging_in'
          sendAuthCommand(bot, options, 'login')
          armTimeout(RESPONSE_TIMEOUT, 'Tidak menerima indikator autentikasi berhasil setelah /login.')
          return
        }

        if (asksRegister && phase === 'detecting') {
          phase = 'registering'
          sendAuthCommand(bot, options, 'register')
          armTimeout(RESPONSE_TIMEOUT, 'Tidak menerima indikator autentikasi berhasil setelah /register.')
          return
        }
      } catch (err) {
        finish(false, phase, err.message)
      }
    }

    const onMessage = message => processText(message, 'chat')
    const onBotMessage = jsonMsg => {
      try { processText(componentToText(jsonMsg), 'message') } catch (_) {}
    }
    const onTitlePacket = packet => {
      if (packet && typeof packet === 'object' && packet.action &&
          !['title', 'subtitle', 'actionbar'].includes(packet.action)) return
      processText(packetText(packet), 'title')
    }
    const onPacket = (data, meta) => {
      const name = (meta && meta.name) || ''
      if (name) packetCounts[name] = (packetCounts[name] || 0) + 1
      if (!isInterestingPacket(name)) return
      try { processText(interestingPacketText(data), 'packet:' + name) } catch (_) {}
    }

    if (!isConnected(bot)) {
      finish(false, 'disconnected', 'Bot tidak terhubung.')
      return
    }

    bot.on('messagestr', onMessage)
    bot.on('message', onBotMessage)
    for (const eventName of ['title', 'set_title_text', 'set_title_subtitle', 'set_action_bar_text']) {
      client.on(eventName, onTitlePacket)
      clientListeners.push([eventName, onTitlePacket])
    }
    client.on('packet', onPacket)
    clientListeners.push(['packet', onPacket])

    // Putar ulang pesan yang tiba sebelum spawn (prompt login server sering
    // dikirim saat join, sebelum event spawn Mineflayer). Buffer diisi oleh
    // features/bot sejak bot dibuat.
    const earlyTexts = Array.isArray(bot._botDutaEarlyTexts) ? bot._botDutaEarlyTexts.splice(0) : []
    for (const entry of earlyTexts) {
      if (finished) break
      processText(entry && entry.text !== undefined ? entry.text : entry, (entry && entry.source) || 'awal')
    }
    if (!finished && phase === 'detecting') armTimeout(PROMPT_TIMEOUT, 'Tidak ada permintaan autentikasi.')
  })
}

function installLateAuthWatcher(bot, options) {
  const username = String(options.username || bot.username || '').trim()
  const client = bot._client
  const clientListeners = []
  let done = false
  let loginSentAt = 0
  let registerSentAt = 0
  let loginAttempts = 0
  let registerAttempts = 0
  let targetResent = false
  let combined = ''

  const cleanup = () => {
    if (done) return
    done = true
    bot.removeListener('messagestr', onMessage)
    bot.removeListener('message', onBotMessage)
    if (client) for (const [eventName, handler] of clientListeners) client.removeListener(eventName, handler)
  }
  // Pemantau hidup sampai autentikasi susulan berhasil atau bot berakhir;
  // server antrean/limbo bisa mengirim prompt jauh setelah jendela awal.

  const handle = async (rawText, source) => {
    if (done) return
    if (!isConnected(bot)) return cleanup()
    const text = cleanText(String(rawText).replace(/[\x00-\x1F\x7F]+/g, ' ')).toLowerCase().replace(/\s+/g, ' ').trim()
    if (!text) return
    combined = `${combined} ${text}`.slice(-2000)
    try {
      const tried = loginAttempts > 0 || registerAttempts > 0
      if (tried && matchesAny(text, SUCCESS_PATTERNS)) {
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
      const now = Date.now()
      const asksLogin = matchesAny(`${text} ${combined}`, LOGIN_PROMPT_PATTERNS)
      const asksRegister = matchesAny(`${text} ${combined}`, REGISTER_PROMPT_PATTERNS)
      if (asksLogin && now - loginSentAt > 30000 && loginAttempts < 6) {
        loginSentAt = now
        loginAttempts++
        console.log(`[AUTOLOGIN] ${username}: prompt login terdeteksi belakangan, mengirim perintah LOGIN.`)
        sendAuthCommand(bot, options, 'login')
        return
      }
      if (asksRegister && now - registerSentAt > 30000 && registerAttempts < 6) {
        registerSentAt = now
        registerAttempts++
        console.log(`[AUTOLOGIN] ${username}: prompt register terdeteksi belakangan, mengirim perintah REGISTER.`)
        sendAuthCommand(bot, options, 'register')
      }
    } catch (err) {
      console.warn(`[AUTOLOGIN] ${username}: login susulan gagal: ${err.message}`)
      cleanup()
    }
  }

  const onMessage = message => { handle(message, 'chat') }
  const onBotMessage = jsonMsg => {
    try { handle(componentToText(jsonMsg), 'message') } catch (_) {}
  }
  const onTitlePacket = packet => {
    if (packet && typeof packet === 'object' && packet.action &&
        !['title', 'subtitle', 'actionbar'].includes(packet.action)) return
    handle(packetText(packet), 'title')
  }
  const onPacket = (data, meta) => {
    const name = (meta && meta.name) || ''
    if (!isInterestingPacket(name)) return
    try { handle(interestingPacketText(data), 'packet:' + name) } catch (_) {}
  }

  if (!isConnected(bot)) return cleanup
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
    await sendWebhook('🔐 Authentication', `Bot: ${options.username}\nMetode: ${authResult.method}`)
  }
  if (options.targetServer) {
    await delay(MOVE_DELAY + Math.floor(Math.random() * RANDOM_MOVE_DELAY))
    if (!isConnected(bot)) return
    console.log(`[AUTOLOGIN] ${options.username}: mengirim perintah pindah server: ${options.targetServer}`)
    bot.chat(options.targetServer)
    await sendWebhook('🌍 Move', `Bot: ${options.username}\nTarget: ${options.targetServer}`)
  }
  await delay(LOAD_DELAY)
  if (!isConnected(bot)) return
  await sendWebhook('🛌 AFK', `Bot: ${options.username}\nServer: ${options.host}`)
}

module.exports = { runJoinSequence, authenticate, installLateAuthWatcher, componentToText, packetText, deepPacketText, isInterestingPacket, interestingPacketText, ENGINE_BUILD }

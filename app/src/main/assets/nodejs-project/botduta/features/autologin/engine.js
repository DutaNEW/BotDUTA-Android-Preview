const config = require('./config')
const { delay } = require('../../utils/delay')
const { cleanText } = require('../../utils/cleaner')
const { sendWebhook } = require('../webhook')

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
    ? (options.registerCommand || config.registerCommand)
    : (options.loginCommand || config.loginCommand)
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
  return componentToText(packet.text ?? packet.title ?? packet.content ?? packet)
}

function authenticate(bot, options) {
  return new Promise(resolve => {
    let phase = 'detecting'
    let finished = false
    let timer
    let combinedDisplay = ''
    const client = bot._client
    const clientListeners = []
    const username = String(options.username || bot.username || '').trim()
    const welcomePattern = username
      ? new RegExp(`\\bwelcome\\s+${escapeRegExp(username)}\\s+to\\s+the\\s+server\\s*!?`, 'i')
      : null

    const cleanup = () => {
      clearTimeout(timer)
      bot.removeListener('messagestr', onMessage)
      for (const [eventName, handler] of clientListeners) client.removeListener(eventName, handler)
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
        if (phase === 'detecting') finish(true, 'not_required')
        else finish(false, phase, message)
      }, ms)
    }

    const processText = (rawText, source) => {
      if (finished || !rawText) return
      if (!isConnected(bot)) return finish(false, phase, 'Bot terputus.')

      const text = cleanText(rawText).toLowerCase()
      if (!text) return
      combinedDisplay = `${combinedDisplay} ${text}`.slice(-2000)
      const searchable = `${text} ${combinedDisplay}`

      // HAMA: pesan Welcome <username> to the server! adalah penanda akun
      // perlu REGISTER. Harus cocok dengan username bot ini, bukan username lain.
      const asksRegister = (welcomePattern && welcomePattern.test(text)) ||
        matchesAny(searchable, config.registerPromptPatterns)
      const asksLogin = matchesAny(searchable, config.loginPromptPatterns)
      const authSucceeded = matchesAny(searchable, config.successPatterns)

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
          armTimeout(config.responseTimeout, 'Tidak menerima indikator autentikasi berhasil setelah /login.')
          return
        }

        if (asksRegister && phase === 'detecting') {
          phase = 'registering'
          sendAuthCommand(bot, options, 'register')
          armTimeout(config.responseTimeout, 'Tidak menerima indikator autentikasi berhasil setelah /register.')
          return
        }
      } catch (err) {
        finish(false, phase, err.message)
      }
    }

    const onMessage = message => processText(message, 'chat')
    const onTitlePacket = packet => {
      if (packet && typeof packet === 'object' && packet.action &&
          !['title', 'subtitle', 'actionbar'].includes(packet.action)) return
      processText(packetText(packet), 'title')
    }

    if (!isConnected(bot)) {
      finish(false, 'disconnected', 'Bot tidak terhubung.')
      return
    }

    bot.on('messagestr', onMessage)
    for (const eventName of ['title', 'set_title_text', 'set_title_subtitle', 'set_action_bar_text']) {
      client.on(eventName, onTitlePacket)
      clientListeners.push([eventName, onTitlePacket])
    }
    armTimeout(config.promptDetectionTimeout, 'Tidak ada permintaan autentikasi.')
  })
}

async function runJoinSequence(bot, options) {
  if (!isConnected(bot)) return
  const authResult = await authenticate(bot, options)
  if (!authResult.success || !isConnected(bot)) {
    console.warn(`[AUTOLOGIN] ${options.username}: tidak melanjutkan perpindahan server karena autentikasi belum dipastikan berhasil.`)
    return
  }

  if (authResult.method === 'registering' || authResult.method === 'logging_in') {
    await sendWebhook('🔐 Authentication', `Bot: ${options.username}\nMetode: ${authResult.method}`)
  }
  if (options.targetServer) {
    await delay(config.moveDelay + Math.floor(Math.random() * config.randomMoveDelay))
    if (!isConnected(bot)) return
    console.log(`[AUTOLOGIN] ${options.username}: mengirim perintah pindah server: ${options.targetServer}`)
    bot.chat(options.targetServer)
    await sendWebhook('🌍 Move', `Bot: ${options.username}\nTarget: ${options.targetServer}`)
  }
  await delay(config.loadDelay)
  if (!isConnected(bot)) return
  await sendWebhook('🛌 AFK', `Bot: ${options.username}\nServer: ${options.host}`)
}

module.exports = { runJoinSequence, authenticate, componentToText, packetText }

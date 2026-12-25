const mineflayer = require('mineflayer')
const appConfig = require('../../config/app.config')
const featureConfig = require('../../config/features.config')
const state = require('../../state')
const registry = require('../../core/botRegistry')
const stateManager = require('../../core/state-manager')
const { resumeFeatures } = require('../../core/resume-manager')
const { sendWebhook } = require('../webhook')
const { findImportantChat } = require('../chat')
const { runJoinSequence } = require('../autologin')
const { componentToText, packetText, deepPacketText } = require('../autologin/engine')
const { stopMacro } = require('../macro/engine')
const { stopFishing } = require('../fishing/engine')
const { stopAttack } = require('../attack/engine')
const { stopAutoBuy } = require('../autobuy/engine')
const { reconnect, cancelReconnect, markStable } = require('../reconnect')

function stopBotManually(bot) {
  if (!bot) return
  cancelReconnect(bot.username)
  bot.manualStop = true
  stopMacro(bot)
  stopFishing(bot)
  stopAttack(bot)
  stopAutoBuy(bot)
  try { bot.quit('Stopped manually by BotDUTA console') } catch (_) {
    try { bot.end() } catch (_) {}
  }
  stateManager.markManualStop(bot.username)
  console.log(`[${bot.username}] Bot dihentikan manual. Auto reconnect dinonaktifkan.`)
}

function startBot(options, startOptions = {}) {
  console.log(`[BOT] Starting ${options.username} @ ${options.host}`)
  const bot = mineflayer.createBot({
    host: options.host,
    port: options.port || 25565,
    username: options.username,
    auth: appConfig.auth,
    version: appConfig.minecraftVersion,
    skipValidation: true
  })
  bot.manualStop = false
  bot._botDutaOptions = options

  // Buffer pesan sebelum spawn: prompt login/register server sering dikirim
  // saat join, sebelum event 'spawn' Mineflayer. Listener AutoLogin utama
  // baru dipasang saat spawn, jadi pesan awal ini diputar ulang di sana oleh
  // engine autologin (bot._botDutaEarlyTexts).
  bot._botDutaSpawned = false
  bot._botDutaEarlyTexts = []
  const bufferEarlyText = (text, source) => {
    if (bot._botDutaSpawned) return
    const value = String(text == null ? '' : text).trim()
    if (value) bot._botDutaEarlyTexts.push({ text: value, source })
  }
  bot.on('messagestr', message => bufferEarlyText(message, 'chat-awal'))
  bot.on('message', jsonMsg => {
    try { bufferEarlyText(componentToText(jsonMsg), 'chat-awal') } catch (_) {}
  })
  if (bot._client) {
    for (const eventName of ['title', 'set_title_text', 'set_title_subtitle', 'set_action_bar_text']) {
      bot._client.on(eventName, packet => {
        if (packet && typeof packet === 'object' && packet.action &&
            !['title', 'subtitle', 'actionbar'].includes(packet.action)) return
        try { bufferEarlyText(packetText(packet), 'title-awal') } catch (_) {}
      })
    }
    bot._client.on('packet', (data, meta) => {
      const name = (meta && meta.name) || ''
      if (!/(title|action_bar|chat|message|boss_bar|scoreboard|team|window|container|book|dialog|payload|slot)/i.test(name)) return
      try { bufferEarlyText(packetText(data) || deepPacketText(data), 'packet-awal:' + name) } catch (_) {}
    })
  }

  bot.on('connect', () => console.log(`[${bot.username}] Connected to transport.`))
  bot.on('login', async () => {
    state.current = 'ONLINE'
    registry.add(bot)
    console.log(`[${bot.username}] Login berhasil.`)
    if (featureConfig.discordWebhook) await sendWebhook('🟢 Bot Login', `Bot: ${bot.username}\nServer: ${options.host}`)
  })

  bot.once('spawn', async () => {
    bot._botDutaSpawned = true
    console.log(`[${bot.username}] Spawn. Posisi mengikuti server.`)
    if (featureConfig.autoLogin) await runJoinSequence(bot, options)
    if (!bot._client || bot._client.ended) return
    await resumeFeatures(bot)
    const stableTimer = setTimeout(() => markStable(bot.username), require('../reconnect/config').stableConnectionMs)
    bot.once('end', () => clearTimeout(stableTimer))
  })

  bot.on('messagestr', async message => {
    if (!featureConfig.importantChat || !findImportantChat(message)) return
    await sendWebhook('💬 Important Chat', `Bot: ${bot.username}\n\n${String(message)}`, 10181046)
  })

  bot.on('error', err => console.error(`[${bot.username}] ERROR:`, err.message))
  bot.on('kicked', reason => console.warn(`[${bot.username}] KICKED:`, reason))
  bot.on('end', reason => {
    console.warn(`[${bot.username}] Disconnected:`, reason || 'unknown')
    // Simpan snapshot sebelum engine dihentikan karena koneksi berakhir.
    const recoverySnapshot = !bot.manualStop ? stateManager.getResumeState(bot.username) : null
    if (!bot.manualStop) stateManager.snapshotBot(bot)
    registry.remove(bot.username)
    stopMacro(bot)
    stopFishing(bot)
    stopAttack(bot)
    stopAutoBuy(bot)
    if (recoverySnapshot) stateManager.restoreFeatures(bot.username, recoverySnapshot)
    if (registry.all().length === 0) state.current = 'DISCONNECTED'
    const saved = stateManager.getResumeState(bot.username)
    if (featureConfig.autoReconnect && !bot.manualStop && !saved.manualStop) reconnect(options)
  })

  return bot
}

module.exports = { startBot, stopBotManually }

// Catatan jalur: ini jalur desktop BotDUTA asli (startBot dipakai core/engine.js).
// Aplikasi Android TIDAK memakai file ini — jalur Android adalah runConnection()
// di nodejs-project/main.js. Helper bersama (buffer pra-spawn, teks NBT, auth)
// tinggal di features/autologin/engine.js agar kedua jalur tidak drift.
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
const { attachEarlyTextBuffer } = require('../autologin/engine')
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

  // Buffer pesan sebelum spawn dipasang helper engine autologin (prompt
  // server sering tiba saat join, sebelum event 'spawn' Mineflayer).
  attachEarlyTextBuffer(bot)

  bot.on('connect', () => console.log(`[${options.username}] Connected to transport.`))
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

  bot.on('error', err => console.error(`[${options.username}] ERROR:`, err.message))
  bot.on('kicked', reason => console.warn(`[${options.username}] KICKED:`, reason))
  bot.on('end', reason => {
    const stateUsername = options.username || bot.username
    console.warn(`[${stateUsername}] Disconnected:`, reason || 'unknown')
    // Simpan snapshot sebelum engine dihentikan karena koneksi berakhir.
    const recoverySnapshot = !bot.manualStop ? stateManager.getResumeState(stateUsername) : null
    if (!bot.manualStop) stateManager.snapshotBot(bot)
    registry.remove(stateUsername)
    stopMacro(bot)
    stopFishing(bot)
    stopAttack(bot)
    stopAutoBuy(bot)
    if (recoverySnapshot) stateManager.restoreFeatures(stateUsername, recoverySnapshot)
    if (registry.all().length === 0) state.current = 'DISCONNECTED'
    const saved = stateManager.getResumeState(stateUsername)
    if (featureConfig.autoReconnect && !bot.manualStop && !saved.manualStop) reconnect(options)
  })

  return bot
}

module.exports = { startBot, stopBotManually }

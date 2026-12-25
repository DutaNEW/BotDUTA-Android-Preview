'use strict'
/*
 * BotDUTA Android Runtime 0.4.0
 * ------------------------------
 * Jembatan antara aplikasi Android (WebView UI di assets/index.html) dan
 * engine bot BotDUTA v2.13.0 yang ada di folder botduta/.
 *
 * Berbeda dengan versi 0.3.x (probe), file ini TIDAK membuat koneksi
 * Mineflayer sendiri-sendiri. Ia memasang seluruh engine asli:
 *   - AutoLogin/Auth            (features/autologin)
 *   - Auto Attack               (features/attack)
 *   - Auto Fishing              (features/fishing)
 *   - Macro Quantum Storage     (features/macro)
 *   - Auto Buy + Auto Storage   (features/autobuy + storage)
 *   - Smart Reconnect + Resume  (core/resume-manager, core/state-manager)
 *   - Important Chat + Webhook  (features/chat, features/webhook)
 * lalu mengeksposnya lewat HTTP API lokal 127.0.0.1:3210 untuk UI:
 *   profil bot (add/edit/hapus), konfigurasi global, toggle fitur per bot,
 *   console + log streaming, dan quick chat.
 *
 * Penyimpanan (semua di folder privat aplikasi Android / filesDir):
 *   botduta-bots.json      profil bot (termasuk password server)
 *   botduta-settings.json  seluruh konfigurasi global dari menu Config
 *   botduta-console.log    salinan log console (maks. diputar manual)
 *   botduta/data/state/    state resume per username (oleh state-manager)
 *
 * Folder data dipilih dari argv[2] (dikirim Kotlin = filesDir), lalu
 * env BOTDUTA_DATA_DIR / HOME, terakhir folder project ini sendiri
 * (mode desktop untuk pengujian).
 */

const http = require('http')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const net = require('net')
const https = require('https')
const dns = require('dns').promises
const util = require('util')

const APP_VERSION = '0.4.0'
const API_PORT = 3210

function pickDataDir() {
  const fromArgv = process.argv[2]
  if (fromArgv && (fromArgv.startsWith('/') || fromArgv.startsWith('./') || fromArgv.startsWith('../'))) return path.resolve(fromArgv)
  if (process.env.BOTDUTA_DATA_DIR) return path.resolve(process.env.BOTDUTA_DATA_DIR)
  if (process.env.HOME) return process.env.HOME
  return __dirname
}
const dataDir = pickDataDir()
const botsFile = path.join(dataDir, 'botduta-bots.json')
const settingsFile = path.join(dataDir, 'botduta-settings.json')
const consoleLogFile = path.join(dataDir, 'botduta-console.log')
const botdutaDir = path.join(__dirname, 'botduta')

try { fs.mkdirSync(dataDir, { recursive: true }) } catch (_) {}

// ---------------------------------------------------------------------------
// Dependensi runtime (dibundel CI dari package.json root project ini)
// ---------------------------------------------------------------------------
let mineflayer = null
let minecraftProtocol = null
let vec3 = null
const dependencyErrors = {}
try { mineflayer = require('mineflayer') } catch (e) { dependencyErrors.mineflayer = e.message }
try { minecraftProtocol = require('minecraft-protocol') } catch (e) { dependencyErrors['minecraft-protocol'] = e.message }
try { vec3 = require('vec3') } catch (e) { dependencyErrors.vec3 = e.message }

// ---------------------------------------------------------------------------
// Penangkapan console -> buffer log untuk halaman Console di aplikasi.
// Semua engine botduta memakai console.log/warn/error, jadi cukup timpa
// console global SEBELUM engine dijalankan.
// ---------------------------------------------------------------------------
const originalConsole = {
  log: console.log.bind(console),
  info: console.info.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
  debug: console.debug.bind(console)
}
const logBuffer = []
const logCollectors = new Set()
let logSeq = 0
let logEmitCounter = 0

function emitLog(level, args) {
  const message = util.format(...args)
  const entry = { seq: ++logSeq, time: new Date().toISOString(), level, message }
  logBuffer.push(entry)
  if (logBuffer.length > 1500) logBuffer.splice(0, logBuffer.length - 1500)
  for (const collector of logCollectors) {
    try { collector.push(message) } catch (_) {}
  }
  const clock = entry.time.slice(11, 19)
  if (level === 'error') originalConsole.error(`[${clock}] ${message}`)
  else if (level === 'warn') originalConsole.warn(`[${clock}] ${message}`)
  else originalConsole.log(`[${clock}] ${message}`)

  // Salinan persisten (best effort). Diputar bila >2MB agar tidak tumbuh terus.
  try {
    fs.appendFileSync(consoleLogFile, `${entry.time} [${level.toUpperCase()}] ${message}\n`)
    if (++logEmitCounter % 200 === 0) {
      const stat = fs.statSync(consoleLogFile)
      if (stat.size > 2 * 1024 * 1024) fs.writeFileSync(consoleLogFile, '')
    }
  } catch (_) {}
}
console.log = (...args) => emitLog('info', args)
console.info = (...args) => emitLog('info', args)
console.warn = (...args) => emitLog('warn', args)
console.error = (...args) => emitLog('error', args)
console.debug = (...args) => emitLog('debug', args)

process.on('uncaughtException', err => {
  try { console.error('[RUNTIME] uncaughtException:', err && err.stack || err) } catch (_) {}
})
process.on('unhandledRejection', err => {
  try { console.error('[RUNTIME] unhandledRejection:', err && err.stack || err) } catch (_) {}
})

// ---------------------------------------------------------------------------
// Konfigurasi global (menu Config). Default mengikuti BotDUTA v2.13.0 persis.
// ---------------------------------------------------------------------------
function defaultSettings() {
  return {
    app: {
      minecraftVersion: false, // false = deteksi otomatis dari server
      auth: 'offline',
      webhookUrl: '',
      importantChatKeywords: ['shard', 'spawner', 'dut', 'duta']
    },
    features: {
      autoReconnect: true,
      autoLogin: true,
      importantChat: true,
      discordWebhook: true,
      macro: true,
      autoFishing: true,
      autoAttack: true,
      autoBuy: true
    },
    attack: {
      enabled: true,
      range: 3.2,
      scanInterval: 250,
      attackCooldown: 650,
      lookAtTarget: true,
      weaponPriority: [
        'netherite_sword', 'diamond_sword', 'iron_sword', 'stone_sword', 'golden_sword', 'wooden_sword',
        'netherite_axe', 'diamond_axe', 'iron_axe', 'stone_axe', 'golden_axe', 'wooden_axe', 'trident'
      ],
      hostileMobs: [
        'zombie', 'zombie_villager', 'husk', 'drowned', 'skeleton', 'stray', 'bogged', 'wither_skeleton',
        'creeper', 'spider', 'cave_spider', 'witch', 'slime', 'magma_cube',
        'enderman', 'silverfish', 'endermite', 'phantom', 'blaze', 'ghast',
        'guardian', 'elder_guardian', 'shulker', 'vindicator', 'evoker', 'pillager',
        'ravager', 'vex', 'hoglin', 'zoglin', 'piglin_brute', 'warden', 'breeze'
      ]
    },
    autobuy: {
      enabled: true,
      interval: 10 * 60 * 1000,
      minimumShard: 1500,
      shardCommand: '/shard',
      shopCommand: '/shardshop',
      itemSlot: 17,
      responseTimeout: 8000,
      windowTimeout: 10000,
      afterCommandDelay: 500,
      afterPurchaseDelay: 1200,
      verificationDelay: 700,
      maxPurchasesPerCycle: 100
    },
    storage: {
      enabled: true,
      itemName: 'spawner',
      keepItemCount: 1,
      searchRadius: 4,
      maxContainersToCheck: 32
    },
    fishing: {
      enabled: true,
      rodName: 'fishing_rod',
      baitName: 'brown_dye',
      baitDisplayName: 'Fish Pellet',
      retryDelay: 5000,
      actionDelay: 1000,
      inventoryClickDelay: 350,
      inventoryUpdateDelay: 1200,
      attachBait: true,
      durabilityWarningAt: 10,
      durabilityStopAt: 0
    },
    macro: {
      enabled: true,
      storageBlock: 'red_glazed_terracotta',
      clickSlot: 17,
      command: '/sell all',
      delayOpen: 1000,
      delayAction: 1000,
      delayRetry: 1000,
      cursorDistance: 4
    },
    reconnect: {
      initialDelay: 5000,
      maxDelay: 60000,
      multiplier: 2,
      stableConnectionMs: 30000
    },
    autologin: {
      promptDetectionTimeout: 30000,
      responseTimeout: 30000,
      moveDelay: 4000,
      loadDelay: 10000,
      randomMoveDelay: 1500,
      registerCommand: '/register {password}',
      loginCommand: '/login {password}',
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
    },
    webhook: {
      enabled: true,
      defaultColor: 3447003
    }
  }
}

function asBool(value, fallback) { return typeof value === 'boolean' ? value : fallback }
function asNum(value, fallback, min, max) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}
function asStr(value, fallback) { return typeof value === 'string' ? value : fallback }
function asStrArray(value, fallback) {
  if (!Array.isArray(value)) return [...fallback]
  return value.map(v => String(v)).filter(v => v.length > 0)
}

function sanitizeSettings(raw) {
  const d = defaultSettings()
  const s = raw && typeof raw === 'object' ? raw : {}
  const app = s.app || {}
  const f = s.features || {}
  const atk = s.attack || {}
  const buy = s.autobuy || {}
  const sto = s.storage || {}
  const fish = s.fishing || {}
  const mac = s.macro || {}
  const rec = s.reconnect || {}
  const auth = s.autologin || {}
  const wh = s.webhook || {}
  // Pola auth adalah detektor tambahan: gabungkan default + tersimpan agar
  // pola baru tetap bekerja pada instalasi lama, dan array kosong di file
  // lama tidak mematikan deteksi login. Timeout <= 0 dianggap tidak valid
  // (form bisa menyimpan 0 untuk kolom kosong) -> pakai default.
  const unionPatterns = (...lists) => [...new Set(lists.flatMap(l => asStrArray(l, [])))]
  const posTimeout = (v, fb, min, max) => (Number(v) > 0 ? asNum(v, fb, min, max) : fb)

  let mcVersion = app.minecraftVersion
  if (mcVersion === 'auto' || mcVersion === '' || mcVersion == null) mcVersion = false
  else if (mcVersion !== false) mcVersion = String(mcVersion)

  return {
    app: {
      minecraftVersion: mcVersion,
      auth: app.auth === 'microsoft' ? 'microsoft' : 'offline',
      webhookUrl: asStr(app.webhookUrl, d.app.webhookUrl).trim(),
      importantChatKeywords: asStrArray(app.importantChatKeywords, d.app.importantChatKeywords)
    },
    features: {
      autoReconnect: asBool(f.autoReconnect, d.features.autoReconnect),
      autoLogin: asBool(f.autoLogin, d.features.autoLogin),
      importantChat: asBool(f.importantChat, d.features.importantChat),
      discordWebhook: asBool(f.discordWebhook, d.features.discordWebhook),
      macro: asBool(f.macro, d.features.macro),
      autoFishing: asBool(f.autoFishing, d.features.autoFishing),
      autoAttack: asBool(f.autoAttack, d.features.autoAttack),
      autoBuy: asBool(f.autoBuy, d.features.autoBuy)
    },
    attack: {
      enabled: asBool(atk.enabled, d.attack.enabled),
      range: asNum(atk.range, d.attack.range, 0.5, 32),
      scanInterval: asNum(atk.scanInterval, d.attack.scanInterval, 25, 10000),
      attackCooldown: asNum(atk.attackCooldown, d.attack.attackCooldown, 0, 10000),
      lookAtTarget: asBool(atk.lookAtTarget, d.attack.lookAtTarget),
      weaponPriority: asStrArray(atk.weaponPriority, d.attack.weaponPriority),
      hostileMobs: asStrArray(atk.hostileMobs, d.attack.hostileMobs)
    },
    autobuy: {
      enabled: asBool(buy.enabled, d.autobuy.enabled),
      interval: asNum(buy.interval, d.autobuy.interval, 5000, 86400000),
      minimumShard: asNum(buy.minimumShard, d.autobuy.minimumShard, 0, 1000000000),
      shardCommand: asStr(buy.shardCommand, d.autobuy.shardCommand),
      shopCommand: asStr(buy.shopCommand, d.autobuy.shopCommand),
      itemSlot: Math.round(asNum(buy.itemSlot, d.autobuy.itemSlot, 0, 500)),
      responseTimeout: asNum(buy.responseTimeout, d.autobuy.responseTimeout, 500, 120000),
      windowTimeout: asNum(buy.windowTimeout, d.autobuy.windowTimeout, 500, 120000),
      afterCommandDelay: asNum(buy.afterCommandDelay, d.autobuy.afterCommandDelay, 0, 60000),
      afterPurchaseDelay: asNum(buy.afterPurchaseDelay, d.autobuy.afterPurchaseDelay, 0, 60000),
      verificationDelay: asNum(buy.verificationDelay, d.autobuy.verificationDelay, 0, 60000),
      maxPurchasesPerCycle: Math.round(asNum(buy.maxPurchasesPerCycle, d.autobuy.maxPurchasesPerCycle, 1, 10000))
    },
    storage: {
      enabled: asBool(sto.enabled, d.storage.enabled),
      itemName: asStr(sto.itemName, d.storage.itemName),
      keepItemCount: Math.round(asNum(sto.keepItemCount, d.storage.keepItemCount, 0, 1000)),
      searchRadius: asNum(sto.searchRadius, d.storage.searchRadius, 1, 64),
      maxContainersToCheck: Math.round(asNum(sto.maxContainersToCheck, d.storage.maxContainersToCheck, 1, 256))
    },
    fishing: {
      enabled: asBool(fish.enabled, d.fishing.enabled),
      rodName: asStr(fish.rodName, d.fishing.rodName),
      baitName: asStr(fish.baitName, d.fishing.baitName),
      baitDisplayName: asStr(fish.baitDisplayName, d.fishing.baitDisplayName),
      retryDelay: asNum(fish.retryDelay, d.fishing.retryDelay, 100, 300000),
      actionDelay: asNum(fish.actionDelay, d.fishing.actionDelay, 0, 60000),
      inventoryClickDelay: asNum(fish.inventoryClickDelay, d.fishing.inventoryClickDelay, 0, 60000),
      inventoryUpdateDelay: asNum(fish.inventoryUpdateDelay, d.fishing.inventoryUpdateDelay, 0, 60000),
      attachBait: asBool(fish.attachBait, d.fishing.attachBait),
      durabilityWarningAt: Math.round(asNum(fish.durabilityWarningAt, d.fishing.durabilityWarningAt, 0, 10000)),
      durabilityStopAt: Math.round(asNum(fish.durabilityStopAt, d.fishing.durabilityStopAt, 0, 10000))
    },
    macro: {
      enabled: asBool(mac.enabled, d.macro.enabled),
      storageBlock: asStr(mac.storageBlock, d.macro.storageBlock),
      clickSlot: Math.round(asNum(mac.clickSlot, d.macro.clickSlot, 0, 500)),
      command: asStr(mac.command, d.macro.command),
      delayOpen: asNum(mac.delayOpen, d.macro.delayOpen, 0, 60000),
      delayAction: asNum(mac.delayAction, d.macro.delayAction, 0, 60000),
      delayRetry: asNum(mac.delayRetry, d.macro.delayRetry, 0, 60000),
      cursorDistance: asNum(mac.cursorDistance, d.macro.cursorDistance, 1, 32)
    },
    reconnect: {
      initialDelay: asNum(rec.initialDelay, d.reconnect.initialDelay, 100, 3600000),
      maxDelay: asNum(rec.maxDelay, d.reconnect.maxDelay, 100, 86400000),
      multiplier: asNum(rec.multiplier, d.reconnect.multiplier, 1, 10),
      stableConnectionMs: asNum(rec.stableConnectionMs, d.reconnect.stableConnectionMs, 0, 86400000)
    },
    autologin: {
      promptDetectionTimeout: posTimeout(auth.promptDetectionTimeout, d.autologin.promptDetectionTimeout, 1000, 300000),
      responseTimeout: posTimeout(auth.responseTimeout, d.autologin.responseTimeout, 1000, 600000),
      moveDelay: asNum(auth.moveDelay, d.autologin.moveDelay, 0, 120000),
      loadDelay: asNum(auth.loadDelay, d.autologin.loadDelay, 0, 300000),
      randomMoveDelay: asNum(auth.randomMoveDelay, d.autologin.randomMoveDelay, 0, 120000),
      registerCommand: asStr(auth.registerCommand, d.autologin.registerCommand),
      loginCommand: asStr(auth.loginCommand, d.autologin.loginCommand),
      registerPromptPatterns: unionPatterns(d.autologin.registerPromptPatterns, auth.registerPromptPatterns),
      loginPromptPatterns: unionPatterns(d.autologin.loginPromptPatterns, auth.loginPromptPatterns),
      successPatterns: unionPatterns(d.autologin.successPatterns, auth.successPatterns)
    },
    webhook: {
      enabled: asBool(wh.enabled, d.webhook.enabled),
      defaultColor: Math.round(asNum(wh.defaultColor, d.webhook.defaultColor, 0, 16777215))
    }
  }
}

function loadSettings() {
  try {
    if (fs.existsSync(settingsFile)) return sanitizeSettings(JSON.parse(fs.readFileSync(settingsFile, 'utf8')))
  } catch (e) {
    console.error('[SETTINGS] Gagal membaca konfigurasi tersimpan, memakai default:', e.message)
  }
  return sanitizeSettings(null)
}
function saveSettingsFile() {
  fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2), { mode: 0o600 })
}

let settings = loadSettings()

// Engine botduta membaca file-file config/*.js. Setiap kali konfigurasi
// berubah dari aplikasi, file tersebut digenerate ulang dari settings
// lalu modul botduta di-reload (require cache dibersihkan).
function writeBotdutaConfig(relativePath, value) {
  const file = path.join(botdutaDir, relativePath)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, '// Digenerate otomatis oleh BotDUTA Android dari menu Config.\nmodule.exports = ' + JSON.stringify(value, null, 2) + '\n')
}
function applySettingsToBotdutaFiles() {
  if (!fs.existsSync(botdutaDir)) return
  try {
    writeBotdutaConfig('config/app.config.js', settings.app)
    writeBotdutaConfig('config/features.config.js', settings.features)
    writeBotdutaConfig('features/chat/config.js', { enabled: settings.features.importantChat })
    writeBotdutaConfig('features/webhook/config.js', settings.webhook)
    writeBotdutaConfig('features/attack/config.js', settings.attack)
    writeBotdutaConfig('features/autobuy/config.js', settings.autobuy)
    writeBotdutaConfig('features/autobuy/storage.config.js', settings.storage)
    writeBotdutaConfig('features/fishing/config.js', settings.fishing)
    writeBotdutaConfig('features/macro/config.js', settings.macro)
    writeBotdutaConfig('features/reconnect/config.js', settings.reconnect)
    writeBotdutaConfig('features/autologin/config.js', settings.autologin)
  } catch (e) {
    console.error('[SETTINGS] Gagal menulis file config botduta:', e.message)
  }
}

let engines = null
function clearBotdutaRequireCache() {
  const prefix = botdutaDir + path.sep
  for (const key of Object.keys(require.cache)) {
    if (key.startsWith(prefix)) delete require.cache[key]
  }
}
function loadEngines() {
  clearBotdutaRequireCache()
  engines = {
    attack: require('./botduta/features/attack'),
    fishing: require('./botduta/features/fishing'),
    macro: require('./botduta/features/macro'),
    autobuy: require('./botduta/features/autobuy'),
    autologin: require('./botduta/features/autologin'),
    stateManager: require('./botduta/core/state-manager'),
    resumeManager: require('./botduta/core/resume-manager'),
    cleaner: require('./botduta/utils/cleaner')
  }
  return engines
}

// ---------------------------------------------------------------------------
// Profil bot
// ---------------------------------------------------------------------------
// Normalisasi perintah pindah server: bila pengguna hanya mengisi nama
// server (mis. "survival"), jadikan perintah standar "/server survival".
// Nilai yang sudah berupa perintah (diawali "/") tidak diubah.
function normalizeTargetServer(value) {
  const v = String(value || '').trim()
  if (!v) return ''
  if (v.startsWith('/')) return v
  if (/^server\s+/i.test(v)) return '/' + v
  if (!/\s/.test(v)) return '/server ' + v
  return v
}

function sanitizeProfile(raw, existing) {
  const e = existing || {}
  const pick = (value, fallback) => (typeof value === 'string' && value.length > 0 ? value : fallback)
  let auth = pick(raw.auth, e.auth || settings.app.auth || 'offline')
  if (auth !== 'microsoft') auth = 'offline'
  let mcVersion = raw.minecraftVersion !== undefined ? raw.minecraftVersion : e.minecraftVersion
  if (mcVersion === 'auto' || mcVersion === '' || mcVersion == null) mcVersion = false
  else if (mcVersion !== false) mcVersion = String(mcVersion)
  return {
    id: e.id || ('bot-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7)),
    username: String(raw.username || e.username || '').trim(),
    host: String(raw.host || e.host || '').trim(),
    port: Math.round(asNum(raw.port !== undefined ? raw.port : e.port, 25565, 1, 65535)),
    autoSrv: raw.autoSrv !== undefined ? raw.autoSrv !== false : (e.autoSrv !== false),
    targetServer: normalizeTargetServer(raw.targetServer !== undefined ? raw.targetServer : (e.targetServer || '')),
    // '**********' adalah penanda topeng dari UI (password tersimpan,
    // tidak ditampilkan) — perlakukan sebagai "kosongkan = pertahankan lama".
    password: raw.password && raw.password !== '**********' ? String(raw.password) : (e.password || ''),
    registerPassword: raw.registerPassword && raw.registerPassword !== '**********' ? String(raw.registerPassword) : (e.registerPassword || ''),
    registerCommand: String(raw.registerCommand !== undefined ? raw.registerCommand : (e.registerCommand || '')).trim(),
    loginCommand: String(raw.loginCommand !== undefined ? raw.loginCommand : (e.loginCommand || '')).trim(),
    auth,
    minecraftVersion: mcVersion
  }
}

let bots = []
try {
  if (fs.existsSync(botsFile)) {
    const parsed = JSON.parse(fs.readFileSync(botsFile, 'utf8'))
    if (Array.isArray(parsed)) bots = parsed.map(p => sanitizeProfile(p, p))
  }
} catch (e) {
  console.error('[STORE] Gagal memuat profil bot:', e.message)
}
function saveBots() {
  fs.writeFileSync(botsFile, JSON.stringify(bots, null, 2), { mode: 0o600 })
}

// ---------------------------------------------------------------------------
// Diagnostics runtime (format dipertahankan dari 0.3.10 agar CI smoke test
// tetap dapat memverifikasi Node 24 + Minecraft 26.3 + pin dependensi)
// ---------------------------------------------------------------------------
function runtimeDiagnostics() {
  const out = {
    node: process.version,
    nodeMobile: process.versions.mobile || null,
    nodeModulesAbi: process.versions.modules,
    platform: process.platform,
    arch: process.arch,
    mineflayerLoaded: Boolean(mineflayer && typeof mineflayer.createBot === 'function'),
    protocolLoaded: Boolean(minecraftProtocol && typeof minecraftProtocol.ping === 'function'),
    appVersion: APP_VERSION,
    dependencyErrors
  }
  try {
    const data = require('minecraft-data')('26.3')
    out.minecraftData26_3 = data ? {
      minecraftVersion: data.version?.minecraftVersion || null,
      protocolVersion: data.version?.version ?? null,
      majorVersion: data.version?.majorVersion || null
    } : null
  } catch (e) { out.minecraftData26_3 = { error: e.message } }
  try { out.mineflayerVersion = require('mineflayer/package.json').version; out.mineflayerPath = require.resolve('mineflayer') } catch (e) { out.mineflayerVersionError = e.message }
  try { out.protocolVersionPackage = require('minecraft-protocol/package.json').version; out.protocolPath = require.resolve('minecraft-protocol') } catch (e) { out.protocolVersionError = e.message }
  try { out.dataPackageVersion = require('minecraft-data/package.json').version; out.dataPath = require.resolve('minecraft-data') } catch (e) { out.dataPackageVersionError = e.message }
  try { out.runtimeManifest = require('./runtime-manifest.json'); out.runtimeManifestLoaded = true } catch (e) { out.runtimeManifestLoaded = false; out.runtimeManifestError = e.message }
  try {
    const lockBytes = fs.readFileSync(path.join(__dirname, 'package-lock.json'))
    out.lockfileSha256 = crypto.createHash('sha256').update(lockBytes).digest('hex')
    const lock = JSON.parse(lockBytes.toString('utf8'))
    out.lockfileVerified = Boolean(out.runtimeManifest && out.lockfileSha256 === out.runtimeManifest.lockfileSha256)
    const expected = out.runtimeManifest?.pins || {}
    const paths = { mineflayer: 'node_modules/mineflayer', 'minecraft-protocol': 'node_modules/minecraft-protocol', 'prismarine-chunk': 'node_modules/prismarine-chunk', 'prismarine-physics': 'node_modules/prismarine-physics' }
    const runtimePins = JSON.parse(fs.readFileSync(path.join(__dirname, 'runtime-pins.json'), 'utf8'))
    out.pinsVerified = Object.entries(paths).every(([name, key]) => {
      const pin = expected[name] || '__missing__'
      return String(lock.packages?.[key]?.resolved || '').includes(pin) && String(runtimePins[name] || '').includes(pin) && fs.existsSync(path.join(__dirname, key, 'package.json'))
    }) && runtimePins.minecraftDataSourceCommit === expected['minecraft-data']
  } catch (e) { out.lockfileVerified = false; out.pinsVerified = false; out.runtimeFilesError = e.message }
  try { out.runtimeBuildInfo = require('./runtime-build-info.json') } catch (e) { out.runtimeBuildInfoError = e.message }
  out.nodeMobileBuild = process.versions.mobile || null
  out.appRuntimeVersion = out.runtimeManifest?.appVersion || null
  const protocolVersion = Number(out.minecraftData26_3?.protocolVersion)
  out.runtimeReady = process.version === 'v24.22.1' && String(out.nodeMobileBuild || '') === '24.22.1-0' && out.runtimeManifestLoaded && out.lockfileVerified === true && out.pinsVerified === true && Boolean(out.runtimeBuildInfo) && out.mineflayerLoaded && out.protocolLoaded && protocolVersion === 777 && out.minecraftData26_3?.minecraftVersion === '26.3'
  out.runtimeProblems = []
  if (process.version !== 'v24.22.1' || String(out.nodeMobileBuild || '') !== '24.22.1-0') out.runtimeProblems.push('Node.js Mobile 24.22.1-0 belum aktif: ' + process.version + ' / ' + String(out.nodeMobileBuild))
  if (!out.runtimeManifestLoaded) out.runtimeProblems.push('Manifest runtime tidak tersedia')
  if (out.lockfileVerified !== true) out.runtimeProblems.push('Fingerprint package-lock tidak cocok dengan manifest runtime')
  if (out.pinsVerified !== true) out.runtimeProblems.push('Commit dependensi tidak cocok atau runtime-pins.json tidak tersedia')
  if (!out.runtimeBuildInfo) out.runtimeProblems.push('Identitas binary runtime tidak tersedia')
  if (!out.mineflayerLoaded) out.runtimeProblems.push('Mineflayer tidak berhasil dimuat')
  if (!out.protocolLoaded) out.runtimeProblems.push('minecraft-protocol tidak berhasil dimuat')
  if (!out.minecraftData26_3 || protocolVersion !== 777 || out.minecraftData26_3?.minecraftVersion !== '26.3') out.runtimeProblems.push('Data Minecraft 26.3/protokol 777 tidak tersedia')
  return out
}
function runtimeGateAllowsConnect() {
  return runtimeDiagnostics().runtimeReady || process.env.BOTDUTA_ALLOW_UNVERIFIED_RUNTIME === '1'
}

// ---------------------------------------------------------------------------
// Util jaringan (dipertahankan dari 0.3.x): DNS SRV, TCP test, ping versi.
// ---------------------------------------------------------------------------
function errorDetails(e, host, port) {
  return {
    message: e && e.message ? e.message : String(e),
    code: (e && e.code) || null,
    syscall: (e && e.syscall) || null,
    address: (e && e.address) || host || null,
    port: (e && e.port) || Number(port) || null
  }
}
async function lookupAddresses(host) {
  const out = { ipv4: [], ipv6: [] }
  try { out.ipv4 = await dns.resolve4(host) } catch (e) { out.ipv4Error = e.code || e.message }
  try { out.ipv6 = await dns.resolve6(host) } catch (e) { out.ipv6Error = e.code || e.message }
  if (!out.ipv4.length && !out.ipv6.length) {
    try {
      const rows = await dns.lookup(host, { all: true, verbatim: true })
      for (const r of rows) {
        if (r.family === 4 && !out.ipv4.includes(r.address)) out.ipv4.push(r.address)
        if (r.family === 6 && !out.ipv6.includes(r.address)) out.ipv6.push(r.address)
      }
    } catch (e) { out.lookupError = e.code || e.message }
  }
  return out
}
async function resolveMinecraftAddress(host, port, autoSrv = true) {
  const cleanHost = String(host || '').trim().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (!cleanHost) throw new Error('Alamat server kosong')
  let endpoint = { host: cleanHost, port: Number(port) || 25565, source: 'DIRECT', srvRecord: null, priority: null, weight: null }
  if (autoSrv) {
    try {
      const records = await dns.resolveSrv('_minecraft._tcp.' + cleanHost)
      const valid = records.filter(r => r && r.name && Number(r.port) > 0 && Number(r.port) <= 65535)
      if (valid.length) {
        const minPriority = Math.min(...valid.map(r => Number(r.priority) || 0))
        const candidates = valid.filter(r => (Number(r.priority) || 0) === minPriority)
        const totalWeight = candidates.reduce((n, r) => n + Math.max(0, Number(r.weight) || 0), 0)
        let pick = Math.random() * Math.max(1, totalWeight)
        let r = candidates[candidates.length - 1]
        for (const candidate of candidates) { pick -= Math.max(0, Number(candidate.weight) || 0); if (pick < 0) { r = candidate; break } }
        endpoint = { host: String(r.name).replace(/\.$/, ''), port: Number(r.port), source: 'SRV', srvRecord: '_minecraft._tcp.' + cleanHost, priority: r.priority, weight: r.weight }
      }
    } catch (e) {
      if (!['ENODATA', 'ENOTFOUND', 'ESERVFAIL', 'ETIMEOUT', 'ECONNREFUSED', 'ENOTIMP'].includes(e.code)) endpoint.srvWarning = e.code + ': ' + e.message
    }
  }
  endpoint.addresses = await lookupAddresses(endpoint.host)
  if (!endpoint.addresses.ipv4.length && !endpoint.addresses.ipv6.length) {
    throw new Error('DNS target tidak memiliki alamat A/AAAA: ' + endpoint.host + ' (' + (endpoint.addresses.lookupError || endpoint.addresses.ipv4Error || endpoint.addresses.ipv6Error || 'alamat tidak ditemukan') + ')')
  }
  return endpoint
}
async function detectMinecraftVersion(host, port, autoSrv = true) {
  if (!minecraftProtocol || typeof minecraftProtocol.ping !== 'function') throw new Error('minecraft-protocol tidak tersedia')
  const options = { host: String(host).trim(), closeTimeout: 9000, noPongTimeout: 3000 }
  if (!autoSrv || Number(port) !== 25565) options.port = Number(port) || 25565
  const result = await minecraftProtocol.ping(options)
  const version = result && result.version ? result.version : {}
  const name = String(version.name || result.version || '').trim() || null
  const protocol = Number.isFinite(Number(version.protocol)) ? Number(version.protocol) : null
  if (!name && !protocol) throw new Error('Server ping tidak mengembalikan informasi versi Minecraft')
  return { name, protocol, latencyMs: Number(result.latency) || null, playersOnline: result.players?.online ?? null, playersMax: result.players?.max ?? null, motd: result.description || null, source: 'SERVER_LIST_PING' }
}
function tcpTest(host, port, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const start = Date.now()
    const s = net.createConnection({ host, port })
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      s.destroy()
      const e = new Error('TCP timeout setelah ' + timeoutMs + ' ms ke ' + host + ':' + port)
      e.code = 'ETIMEDOUT'; e.address = host; e.port = port
      reject(e)
    }, timeoutMs)
    s.once('connect', () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      const latencyMs = Date.now() - start
      s.destroy()
      resolve({ latencyMs, host, port })
    })
    s.once('error', e => { if (settled) return; settled = true; clearTimeout(timer); reject(e) })
  })
}
function internetTest() {
  return new Promise((resolve, reject) => {
    const start = Date.now()
    const r = https.get('https://www.google.com/generate_204', res => {
      res.resume()
      resolve({ latencyMs: Date.now() - start, message: 'HTTPS dapat diakses (HTTP ' + res.statusCode + ')' })
    })
    r.setTimeout(8000, () => r.destroy(new Error('Timeout')))
    r.on('error', reject)
  })
}

// ---------------------------------------------------------------------------
// Webhook (mengikuti features/webhook versi desktop, sumber URL dari settings)
// ---------------------------------------------------------------------------
const cleanText = text => engines && engines.cleaner ? engines.cleaner.cleanText(text || '') : String(text || '').replace(/§[0-9a-fklmnor]/gi, '').trim()
async function sendWebhook(title, description, color) {
  const url = settings.app.webhookUrl
  if (!settings.webhook.enabled || !settings.features.discordWebhook || !url || url.includes('GANTI_SAMA')) return
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ embeds: [{ title, description: cleanText(description), color: color ?? settings.webhook.defaultColor, timestamp: new Date().toISOString() }] })
    })
    if (!response.ok) console.warn(`[WEBHOOK] HTTP ${response.status}`)
  } catch (err) {
    console.warn('[WEBHOOK]', err.message)
  }
}
function isImportantChat(message) {
  if (!settings.features.importantChat) return false
  const text = cleanText(message).toLowerCase()
  return (settings.app.importantChatKeywords || []).some(word => text.includes(String(word).toLowerCase()))
}

// ---------------------------------------------------------------------------
// Sesi bot aktif
// ---------------------------------------------------------------------------
const live = new Map() // profileId -> entry
const ACTIVE_STATUSES = ['RESOLVING', 'CONNECTING', 'LOGGED_IN', 'AUTHENTICATING', 'CONNECTED', 'RECONNECTING']
function isEntryActive(entry) { return Boolean(entry && ACTIVE_STATUSES.includes(entry.status)) }
function isBotOnline(bot) { return Boolean(bot && bot._client && !bot._client.ended && bot.entity) }

function featureStatusOf(profile) {
  const entry = live.get(profile.id)
  const bot = entry && entry.bot
  if (bot) {
    return {
      attack: Boolean(bot.autoAttackRunning),
      autobuy: engines ? engines.autobuy.getAutoBuyStatus(bot) : Boolean(bot.autoBuyRunning),
      fishing: Boolean(bot.fishingRunning),
      macro: Boolean(bot.macroRunning)
    }
  }
  // Offline: tampilkan preset yang akan dipulihkan (resume state).
  try {
    const saved = engines.stateManager.getResumeState(profile.username)
    return { attack: Boolean(saved.attack), autobuy: Boolean(saved.autobuy), fishing: Boolean(saved.fishing), macro: Boolean(saved.macro) }
  } catch (_) {
    return { attack: false, autobuy: false, fishing: false, macro: false }
  }
}

function serializeBot(profile) {
  const entry = live.get(profile.id)
  const bot = entry && entry.bot
  const { password, registerPassword, ...safe } = profile
  return {
    ...safe,
    hasPassword: Boolean(password),
    hasRegisterPassword: Boolean(registerPassword),
    status: entry ? entry.status : 'READY',
    lastMessage: entry ? entry.message : '',
    message: entry ? entry.message : '',
    resolved: entry?.resolved || null,
    tcp: entry?.tcp || null,
    serverInfo: entry?.serverInfo || null,
    online: Boolean(bot && bot.entity && bot._client && !bot._client.ended),
    features: featureStatusOf(profile),
    health: bot && Number.isFinite(bot.health) ? bot.health : null,
    food: bot && Number.isFinite(bot.food) ? bot.food : null,
    position: bot && bot.entity && bot.entity.position ? { x: Math.round(bot.entity.position.x), y: Math.round(bot.entity.position.y), z: Math.round(bot.entity.position.z) } : null,
    heldItem: bot && bot.heldItem ? (bot.heldItem.name || null) : null,
    reconnectAttempt: entry?.reconnectAttempt || 0
  }
}

function stopAllFeatureEngines(bot) {
  if (!bot || !engines) return
  try { engines.attack.stopAttack(bot) } catch (_) {}
  try { engines.autobuy.stopAutoBuy(bot) } catch (_) {}
  try { engines.fishing.stopFishing(bot) } catch (_) {}
  try { engines.macro.stopMacro(bot) } catch (_) {}
}

function stopBotManually(entry, { keepEntry = true } = {}) {
  const profile = bots.find(b => b.id === entry.id)
  entry.manualStop = true
  if (entry.reconnectTimer) { clearTimeout(entry.reconnectTimer); entry.reconnectTimer = null }
  if (entry.stableTimer) { clearTimeout(entry.stableTimer); entry.stableTimer = null }
  const bot = entry.bot
  if (bot) {
    stopAllFeatureEngines(bot)
    try { bot.quit('Stopped manually from BotDUTA Android') } catch (_) { try { bot.end() } catch (_) {} }
  }
  if (profile) {
    try { engines.stateManager.markManualStop(profile.username) } catch (_) {}
  }
  entry.bot = null
  entry.status = 'DISCONNECTED'
  entry.message = 'Dihentikan manual. Auto reconnect dinonaktifkan (tekan Connect untuk menjalankan lagi).'
  if (profile) console.log(`[${profile.username}] Bot dihentikan manual. Auto reconnect dinonaktifkan.`)
  if (!keepEntry) live.delete(entry.id)
  return entry
}

async function runConnection(entry, profile) {
  // Selalu ambil profil terbaru (bisa diedit saat reconnect terjadwal).
  const current = bots.find(b => b.id === profile.id)
  if (!current) { live.delete(entry.id); return }
  profile = current
  entry.bot = null
  entry.authResult = null
  entry.tcp = entry.tcp || null

  if (!mineflayer || typeof mineflayer.createBot !== 'function') {
    entry.status = 'ERROR'
    entry.message = 'Mineflayer tidak berhasil dimuat: ' + (dependencyErrors.mineflayer || 'tidak tersedia')
    console.error(`[${profile.username}] ${entry.message}`)
    return
  }
  if (!runtimeGateAllowsConnect()) {
    const diag = runtimeDiagnostics()
    entry.status = 'ERROR'
    entry.message = 'Runtime BotDUTA belum siap untuk Minecraft 26.3. Detail: ' + (diag.runtimeProblems || []).join(' · ')
    console.error(`[${profile.username}] ${entry.message}`)
    console.error('[RUNTIME] runtimeReady=false. Untuk pengujian lokal saja set env BOTDUTA_ALLOW_UNVERIFIED_RUNTIME=1')
    return
  }

  try {
    entry.status = 'RESOLVING'
    entry.message = 'Memeriksa alamat server ' + profile.host
    const resolved = await resolveMinecraftAddress(profile.host, profile.port, profile.autoSrv !== false)
    if (entry.manualStop || live.get(profile.id) !== entry) return
    entry.resolved = resolved

    entry.status = 'CONNECTING'
    entry.message = 'Memvalidasi TCP ' + resolved.host + ':' + resolved.port + ' (' + resolved.source + ')'
    try {
      const tcp = await tcpTest(resolved.host, resolved.port)
      entry.tcp = { ok: true, ...tcp }
    } catch (e) {
      const d = errorDetails(e, resolved.host, resolved.port)
      entry.tcp = { ok: false, ...d }
      throw new Error('TCP GAGAL ' + resolved.host + ':' + resolved.port + ' · ' + d.message + (d.code ? ' [' + d.code + ']' : ''))
    }
    if (entry.manualStop || live.get(profile.id) !== entry) return

    entry.message = 'TCP OK; mendeteksi versi server…'
    try {
      entry.serverInfo = await detectMinecraftVersion(profile.host, profile.port, profile.autoSrv !== false)
      entry.message = 'Versi server terdeteksi ' + (entry.serverInfo.name || 'tidak diketahui') + ' (protokol ' + (entry.serverInfo.protocol ?? '?') + '); memulai Mineflayer'
    } catch (pingError) {
      entry.serverInfo = { error: pingError.message }
      entry.message = 'Ping versi tidak tersedia; Mineflayer akan mencoba deteksi otomatis'
    }
    if (entry.manualStop || live.get(profile.id) !== entry) return

    // Versi per bot: string spesifik menang. false/'auto'/kosong = ikuti
    // pengaturan global Config (yang juga bisa false = deteksi otomatis).
    const version = (profile.minecraftVersion === undefined || profile.minecraftVersion === '' || profile.minecraftVersion === 'auto' || profile.minecraftVersion === false)
      ? settings.app.minecraftVersion
      : profile.minecraftVersion
    const options = {
      host: profile.host,
      username: profile.username,
      auth: profile.auth || settings.app.auth || 'offline',
      version: version === '' ? false : version,
      hideErrors: false,
      logErrors: true,
      skipValidation: true
    }
    // Port default + Auto SRV: biarkan minecraft-protocol yang resolve SRV
    // sendiri (perilaku 0.2.8+). Port manual / SRV mati: pakai port profil.
    if (profile.port !== 25565 || profile.autoSrv === false) options.port = profile.port

    const bot = mineflayer.createBot(options)
    entry.bot = bot
    bot._botDutaOptions = profile

    // Buffer pesan sebelum spawn: prompt login/register server sering
    // dikirim saat join, sebelum event 'spawn' Mineflayer, sehingga listener
    // AutoLogin (dipasang saat spawn) akan melewatkannya. Engine autologin
    // memutar ulang buffer ini (bot._botDutaEarlyTexts) saat deteksi dimulai.
    bot._botDutaSpawned = false
    bot._botDutaEarlyTexts = []
    let earlyComponentToText = value => {
      if (value == null) return ''
      if (typeof value !== 'object') return String(value)
      if (Array.isArray(value)) return value.map(earlyComponentToText).join('')
      return earlyComponentToText(value.text != null ? value.text : (value.extra || ''))
    }
    let earlyPacketText = value => (value == null ? '' : String(value))
    let earlyDeepText = () => ''
    try {
      const autologinEngine = require('./botduta/features/autologin/engine')
      if (typeof autologinEngine.componentToText === 'function') earlyComponentToText = autologinEngine.componentToText
      if (typeof autologinEngine.packetText === 'function') earlyPacketText = autologinEngine.packetText
      if (typeof autologinEngine.deepPacketText === 'function') earlyDeepText = autologinEngine.deepPacketText
    } catch (_) {}
    const bufferEarlyText = (text, source) => {
      if (bot._botDutaSpawned) return
      const value = String(text == null ? '' : text).trim()
      if (value) bot._botDutaEarlyTexts.push({ text: value, source })
    }
    bot.on('messagestr', message => bufferEarlyText(message, 'chat-awal'))
    bot.on('message', jsonMsg => {
      try { bufferEarlyText(earlyComponentToText(jsonMsg), 'chat-awal') } catch (_) {}
    })
    if (bot._client) {
      for (const eventName of ['title', 'set_title_text', 'set_title_subtitle', 'set_action_bar_text']) {
        bot._client.on(eventName, packet => {
          if (packet && typeof packet === 'object' && packet.action &&
              !['title', 'subtitle', 'actionbar'].includes(packet.action)) return
          try { bufferEarlyText(earlyPacketText(packet), 'title-awal') } catch (_) {}
        })
      }
      // Catch-all packet teks pra-spawn (boss_bar/scoreboard/window/dialog/
      // title bernama baru): apa pun saluran prompt server, tertampung di
      // sini dan diputar ulang ke detektor saat spawn.
      bot._client.on('packet', (data, meta) => {
        const name = (meta && meta.name) || ''
        if (!/(title|action_bar|chat|message|boss_bar|scoreboard|team|window|container|book|dialog|payload|slot)/i.test(name)) return
        try { bufferEarlyText(earlyPacketText(data) || earlyDeepText(data), 'packet-awal:' + name) } catch (_) {}
      })
    }
    entry.chatHistory = entry.chatHistory || []
    console.log(`[BOT] Starting ${profile.username} @ ${options.host}${options.port ? ':' + options.port : ''} auth=${options.auth} version=${options.version === false ? 'auto' : options.version}`)

    bot.on('connect', () => {
      entry.status = 'CONNECTING'
      entry.message = 'TCP tersambung; menunggu handshake/login Minecraft'
      console.log(`[${bot.username}] Connected to transport.`)
    })
    bot.on('login', async () => {
      entry.status = 'LOGGED_IN'
      entry.message = 'Login protokol Minecraft berhasil'
      console.log(`[${bot.username}] Login berhasil.`)
      if (settings.features.discordWebhook) await sendWebhook('🟢 Bot Login', `Bot: ${bot.username}\nServer: ${profile.host}`)
    })
    bot.once('spawn', async () => {
      bot._botDutaSpawned = true
      console.log(`[${bot.username}] Spawn. Posisi mengikuti server.`)
      if (settings.features.autoLogin) {
        entry.status = 'AUTHENTICATING'
        entry.message = 'Masuk dunia; memeriksa autentikasi server (AutoLogin)'
      }
      try {
        if (settings.features.autoLogin) {
          const authResult = await engines.autologin.runJoinSequence(bot, {
            username: profile.username,
            host: profile.host,
            password: profile.password || '',
            registerPassword: profile.registerPassword || '',
            registerCommand: profile.registerCommand || '',
            loginCommand: profile.loginCommand || '',
            targetServer: profile.targetServer || ''
          })
          entry.authResult = authResult
          if (live.get(profile.id) !== entry || entry.bot !== bot) return
          entry.status = 'CONNECTED'
          entry.message = authResult && authResult.success === false
            ? 'Terhubung, tetapi autentikasi server belum terkonfirmasi (lihat Console)'
            : 'Bot masuk dunia Minecraft'
        } else {
          if (profile.targetServer) {
            try { bot.chat(profile.targetServer) } catch (_) {}
          }
          entry.status = 'CONNECTED'
          entry.message = 'Bot masuk dunia Minecraft (AutoLogin nonaktif)'
        }
      } catch (e) {
        entry.status = 'CONNECTED'
        entry.message = 'Bot masuk dunia; AutoLogin gagal: ' + e.message
        console.error(`[${bot.username}] AutoLogin gagal:`, e.message)
      }
      if (!isBotOnline(bot)) return
      // Pulihkan fitur yang sebelumnya aktif (attack/autobuy/fishing/macro)
      try { await engines.resumeManager.resumeFeatures(bot) } catch (e) { console.error(`[${bot.username}] Recovery gagal:`, e.message) }
      // Koneksi stabil -> reset hitungan reconnect.
      if (entry.stableTimer) clearTimeout(entry.stableTimer)
      entry.stableTimer = setTimeout(() => { entry.reconnectAttempt = 0 }, Math.max(0, settings.reconnect.stableConnectionMs))
    })
    bot.on('messagestr', async message => {
      const text = cleanText(String(message))
      entry.chatHistory.push({ time: new Date().toISOString(), text })
      if (entry.chatHistory.length > 200) entry.chatHistory.splice(0, entry.chatHistory.length - 200)
      entry.lastChat = text
      if (isImportantChat(message)) await sendWebhook('💬 Important Chat', `Bot: ${bot.username}\n\n${String(message)}`, 10181046)
    })
    bot.on('health', () => { entry.health = bot.health; entry.food = bot.food })
    bot.on('death', () => console.log(`[${bot.username}] Bot mati, menunggu respawn server.`))
    bot.on('error', err => {
      entry.status = 'ERROR'
      entry.message = 'ERROR: ' + (err?.message || String(err))
      console.error(`[${bot.username}] ERROR:`, err?.message || err)
    })
    bot.on('kicked', reason => {
      entry.status = 'KICKED'
      entry.message = 'Dikeluarkan server: ' + cleanText(typeof reason === 'string' ? reason : JSON.stringify(reason)).slice(0, 500)
      console.warn(`[${bot.username}] KICKED:`, entry.message)
    })
    bot.on('end', reason => handleBotEnd(entry, profile, bot, reason))
  } catch (e) {
    entry.status = 'ERROR'
    entry.message = e.message || 'Gagal memulai Mineflayer'
    entry.details = errorDetails(e, entry.resolved?.host, profile.host)
    console.error(`[${profile.username}] Gagal memulai koneksi:`, entry.message)
    // Kegagalan pra-koneksi juga dijadwalkan reconnect (sama seperti putus di tengah).
    scheduleReconnect(entry, profile, entry.message)
  }
}

function handleBotEnd(entry, profile, bot, reason) {
  if (entry._endHandledFor === bot) return
  entry._endHandledFor = bot
  if (entry.stableTimer) { clearTimeout(entry.stableTimer); entry.stableTimer = null }
  const wasManual = entry.manualStop
  const prevStatus = entry.status
  console.warn(`[${profile.username}] Disconnected:`, reason || 'unknown')

  // Snapshot/resume persis seperti features/bot/index.js versi desktop:
  // simpan fitur aktif sebelum dihentikan, lalu pulihkan snapshot-nya
  // agar setelah reconnect fitur bisa dilanjutkan resume-manager.
  let recoverySnapshot = null
  try {
    if (!wasManual) recoverySnapshot = engines.stateManager.getResumeState(bot.username)
    if (!wasManual) engines.stateManager.snapshotBot(bot)
  } catch (_) {}
  stopAllFeatureEngines(bot)
  try {
    if (recoverySnapshot) engines.stateManager.restoreFeatures(bot.username, recoverySnapshot)
  } catch (_) {}

  entry.bot = null
  entry.health = null
  entry.food = null

  if (wasManual) {
    entry.status = 'DISCONNECTED'
    entry.message = 'Dihentikan manual. Auto reconnect dinonaktifkan.'
    return
  }
  entry.status = (prevStatus === 'KICKED' || prevStatus === 'ERROR') ? prevStatus : 'DISCONNECTED'
  entry.message = String(reason || entry.message || 'Koneksi berakhir').slice(0, 500)
  scheduleReconnect(entry, profile, entry.message)
}

function scheduleReconnect(entry, profile, reason) {
  if (entry.manualStop) return
  if (entry.reconnectTimer) return
  let savedManualStop = false
  try { savedManualStop = engines.stateManager.getResumeState(profile.username).manualStop } catch (_) {}
  if (!settings.features.autoReconnect || savedManualStop) {
    entry.status = entry.status === 'ERROR' || entry.status === 'KICKED' ? entry.status : 'DISCONNECTED'
    return
  }
  const attempt = (entry.reconnectAttempt || 0) + 1
  entry.reconnectAttempt = attempt
  const rec = settings.reconnect
  const delay = Math.min(rec.initialDelay * Math.pow(rec.multiplier, attempt - 1), rec.maxDelay)
  entry.status = 'RECONNECTING'
  entry.message = `Koneksi berakhir (${reason || 'unknown'}). Mencoba lagi dalam ${Math.round(delay / 100) / 10} detik (percobaan ${attempt})…`
  console.log(`[RECONNECT] ${profile.username}: percobaan ${attempt} dalam ${delay} ms.`)
  entry.reconnectTimer = setTimeout(() => {
    entry.reconnectTimer = null
    if (entry.manualStop) return
    runConnection(entry, profile).catch(err => console.error(`[${profile.username}] Reconnect gagal:`, err?.message || err))
  }, delay)
}

function connectProfile(profile) {
  let entry = live.get(profile.id)
  if (entry && (isEntryActive(entry) || isBotOnline(entry.bot))) {
    return { entry, already: true }
  }
  if (!entry) {
    entry = { id: profile.id, status: 'RESOLVING', message: 'Menyiapkan koneksi…', bot: null, manualStop: false, reconnectAttempt: 0, chatHistory: [], startedAt: Date.now() }
    live.set(profile.id, entry)
  }
  entry.manualStop = false
  if (entry.reconnectTimer) { clearTimeout(entry.reconnectTimer); entry.reconnectTimer = null }
  entry.reconnectAttempt = 0
  try { engines.stateManager.clearManualStop(profile.username) } catch (_) {}
  runConnection(entry, profile).catch(err => {
    entry.status = 'ERROR'
    entry.message = err?.message || 'Gagal memulai koneksi'
    console.error(`[${profile.username}]`, entry.message)
  })
  return { entry, already: false }
}

// ---------------------------------------------------------------------------
// Peta fitur: nama -> engine, sakelar global, dan cara baca status.
// ---------------------------------------------------------------------------
const FEATURE_MAP = {
  attack: {
    label: 'Auto Attack',
    globalKey: 'autoAttack',
    start: bot => engines.attack.startAttack(bot),
    stop: bot => engines.attack.stopAttack(bot),
    status: bot => engines.attack.getAttackStatus(bot)
  },
  autobuy: {
    label: 'Auto Buy',
    globalKey: 'autoBuy',
    start: bot => engines.autobuy.startAutoBuy(bot),
    stop: bot => engines.autobuy.stopAutoBuy(bot),
    status: bot => engines.autobuy.getAutoBuyStatus(bot)
  },
  fishing: {
    label: 'Auto Fishing',
    globalKey: 'autoFishing',
    start: bot => engines.fishing.startFishing(bot),
    stop: bot => engines.fishing.stopFishing(bot),
    status: bot => Boolean(bot.fishingRunning)
  },
  macro: {
    label: 'Macro',
    globalKey: 'macro',
    start: bot => engines.macro.startMacro(bot),
    stop: bot => engines.macro.stopMacro(bot),
    status: bot => Boolean(bot.macroRunning)
  }
}

function setBotFeature(profile, featureName, enabled) {
  const def = FEATURE_MAP[featureName]
  if (!def) throw new Error('Fitur tidak dikenal: ' + featureName)
  if (enabled && !settings.features[def.globalKey]) {
    const err = new Error(def.label + ' dinonaktifkan di Config (sakelar fitur global). Aktifkan dulu di halaman Config.')
    err.statusCode = 409
    throw err
  }
  const entry = live.get(profile.id)
  const bot = entry && entry.bot
  if (bot && isBotOnline(bot)) {
    if (enabled) def.start(bot); else def.stop(bot)
    return { ok: true, online: true, feature: featureName, enabled, running: def.status(bot), features: featureStatusOf(profile) }
  }
  // Bot offline: simpan sebagai preset resume. Engine state-manager akan
  // memulihkannya otomatis setelah spawn + AutoLogin selesai.
  engines.stateManager.setFeature(profile.username, featureName, enabled)
  return {
    ok: true,
    online: false,
    saved: true,
    feature: featureName,
    enabled,
    running: false,
    features: featureStatusOf(profile),
    message: enabled
      ? `${def.label} disimpan sebagai preset ${profile.username}. Jalankan Connect; fitur akan dimulai otomatis setelah bot spawn.`
      : `${def.label} dimatikan untuk ${profile.username}.`
  }
}

// ---------------------------------------------------------------------------
// Console: executor perintah yang sama persis dengan console desktop,
// plus start/restart/status untuk kemudahan dari aplikasi.
// ---------------------------------------------------------------------------
const CONSOLE_HELP = [
  'Perintah console BotDUTA:',
  '  start <bot|all>            Hubungkan bot (profil) sekarang',
  '  stop <bot|all>             Hentikan bot manual (auto reconnect mati)',
  '  restart <bot|all>          Hentikan lalu hubungkan lagi',
  '  list                       Daftar bot + status + fitur',
  '  say <bot|all> <pesan>      Kirim chat/perintah ke bot',
  '  drop <bot|all>             Drop semua isi inventory',
  '  mc <bot|all>               Mulai Macro Quantum Storage',
  '  mcstop <bot|all>           Hentikan Macro',
  '  fish <bot|all>             Mulai Auto Fishing',
  '  fishstop <bot|all>         Hentikan Auto Fishing',
  '  attack <bot|all>           Mulai Auto Attack',
  '  attackstop <bot|all>       Hentikan Auto Attack',
  '  attack status              Status Auto Attack semua bot',
  '  autobuy <bot|all>          Mulai Auto Buy (+ Auto Storage)',
  '  autobuystop <bot|all>      Hentikan Auto Buy',
  '  autobuy status             Status Auto Buy semua bot',
  '  help                       Tampilkan bantuan ini'
]

function findProfileByName(name) {
  if (!name) return null
  return bots.find(b => b.username === name) || bots.find(b => b.username.toLowerCase() === String(name).toLowerCase()) || null
}
function liveBotsForTarget(target) {
  if (!target) return []
  if (String(target).toLowerCase() === 'all') {
    return [...live.values()].map(e => e.bot).filter(Boolean)
  }
  const profile = findProfileByName(target)
  if (!profile) return []
  const entry = live.get(profile.id)
  return entry && entry.bot ? [entry.bot] : []
}

async function executeConsoleCommand(rawInput) {
  const input = String(rawInput || '').trim()
  if (!input) return { ok: false, command: '', output: [], error: 'Perintah kosong' }
  console.log(`[CONSOLE] > ${input}`)
  const output = []
  logCollectors.add(output)
  try {
    const args = input.split(/\s+/)
    const command = args.shift().toLowerCase()
    const target = args.shift()

    const printHelp = () => { for (const line of CONSOLE_HELP) console.log(line) }

    if (command === 'help') {
      printHelp()
    } else if (command === 'list' || command === 'bots' || command === 'status') {
      console.log(`========== DAFTAR BOT (${bots.length} profil) ==========`)
      if (!bots.length) console.log('(belum ada profil bot — tambah lewat menu Bots)')
      for (const profile of bots) {
        const s = serializeBot(profile)
        const f = s.features
        console.log(`${profile.username}: ${s.status} @ ${profile.host}:${profile.port} | attack=${f.attack ? 'ON' : 'off'} autobuy=${f.autobuy ? 'ON' : 'off'} fishing=${f.fishing ? 'ON' : 'off'} macro=${f.macro ? 'ON' : 'off'}${s.position ? ` | posisi ${s.position.x},${s.position.y},${s.position.z}` : ''}${s.health !== null ? ` | HP ${s.health}` : ''}`)
        if (s.message) console.log(`  terakhir: ${s.message}`)
      }
    } else if (command === 'clear') {
      console.log('Gunakan tombol Bersihkan di halaman Console untuk mengosongkan tampilan log.')
    } else if (command === 'start') {
      if (!target) console.log('Penggunaan: start <bot|all>')
      else if (target.toLowerCase() === 'all') {
        if (!bots.length) console.log('Belum ada profil bot.')
        for (const profile of bots) {
          const { already } = connectProfile(profile)
          console.log(already ? `[${profile.username}] sudah terhubung/sedang connect.` : `[${profile.username}] memulai koneksi…`)
        }
      } else {
        const profile = findProfileByName(target)
        if (!profile) console.log('Profil bot tidak ditemukan: ' + target)
        else {
          const { already } = connectProfile(profile)
          console.log(already ? `[${profile.username}] sudah terhubung/sedang connect.` : `[${profile.username}] memulai koneksi…`)
        }
      }
    } else if (command === 'restart') {
      if (!target) console.log('Penggunaan: restart <bot|all>')
      else {
        const profiles = target.toLowerCase() === 'all' ? bots : [findProfileByName(target)].filter(Boolean)
        if (!profiles.length) console.log('Bot tidak ditemukan.')
        for (const profile of profiles) {
          const entry = live.get(profile.id)
          if (entry) stopBotManually(entry, { keepEntry: true })
          setTimeout(() => connectProfile(profile), 800)
          console.log(`[${profile.username}] restart…`)
        }
      }
    } else if (command === 'stop') {
      if (!target) console.log('Penggunaan: stop <bot|all>')
      else if (target.toLowerCase() === 'all') {
        if (!live.size && !bots.length) console.log('Tidak ada bot aktif.')
        for (const entry of [...live.values()]) stopBotManually(entry, { keepEntry: true })
      } else {
        const profile = findProfileByName(target)
        if (!profile) console.log('Bot tidak ditemukan: ' + target)
        else {
          const entry = live.get(profile.id)
          if (entry) stopBotManually(entry, { keepEntry: true })
          else {
            try { engines.stateManager.markManualStop(profile.username) } catch (_) {}
            console.log(`[${profile.username}] Bot sedang offline; manual stop disimpan (resume dinonaktifkan).`)
          }
        }
      }
    } else if (command === 'attack' && target && target.toLowerCase() === 'status') {
      for (const bot of liveBotsForTarget('all')) console.log(`[${bot.username}] Auto Attack: ${engines.attack.getAttackStatus(bot) ? 'BERJALAN' : 'BERHENTI'}`)
      if (!live.size) console.log('Belum ada bot yang terhubung.')
    } else if (command === 'autobuy' && target && target.toLowerCase() === 'status') {
      for (const bot of liveBotsForTarget('all')) console.log(`[${bot.username}] Auto Buy: ${engines.autobuy.getAutoBuyStatus(bot) ? 'BERJALAN' : 'BERHENTI'}`)
      if (!live.size) console.log('Belum ada bot yang terhubung.')
    } else if (!target) {
      console.log(`Penggunaan: ${command} <bot|all> — ketik help`)
    } else {
      const selected = liveBotsForTarget(target)
      if (!selected.length) {
        const profile = findProfileByName(target)
        console.log(profile
          ? `Bot ${profile.username} tidak sedang online. Hubungkan dulu dengan start ${profile.username}`
          : 'Bot tidak ditemukan atau belum login.')
      } else if (command === 'say' || command === 'chat') {
        const message = args.join(' ')
        if (!message) console.log('Pesan kosong.')
        else {
          for (const bot of selected) if (bot._client && !bot._client.ended) bot.chat(message)
          console.log(`Pesan dikirim ke ${selected.length} bot.`)
        }
      } else if (command === 'drop') {
        for (const bot of selected) {
          if (bot._client.ended) continue
          for (const item of [...bot.inventory.items()]) {
            try {
              await bot.toss(item.type, null, item.count)
              console.log(`[${bot.username}] Drop ${item.name} x${item.count}`)
            } catch (err) {
              console.error(`[${bot.username}] Gagal drop ${item.name}: ${err.message}`)
            }
          }
        }
      } else if (command === 'mc' || command === 'mcstop' || command === 'fish' || command === 'fishstop' ||
                 command === 'attack' || command === 'attackstop' || command === 'autobuy' || command === 'autobuystop') {
        const featureByCommand = {
          mc: ['macro', true], mcstop: ['macro', false],
          fish: ['fishing', true], fishstop: ['fishing', false],
          attack: ['attack', true], attackstop: ['attack', false],
          autobuy: ['autobuy', true], autobuystop: ['autobuy', false]
        }
        const [featureName, enabled] = featureByCommand[command]
        const def = FEATURE_MAP[featureName]
        if (enabled && !settings.features[def.globalKey]) {
          console.log(`${def.label} dinonaktifkan di Config aplikasi (sakelar fitur global).`)
        } else {
          for (const bot of selected) {
            const profile = bots.find(b => b.username === bot.username)
            if (profile) setBotFeature(profile, featureName, enabled)
          }
        }
      } else {
        console.log('Command tidak dikenal. Ketik help.')
      }
    }
  } catch (err) {
    console.error('[CONSOLE] ' + err.message)
  } finally {
    logCollectors.delete(output)
  }
  return { ok: true, command: input, output }
}

// ---------------------------------------------------------------------------
// HTTP API lokal
// ---------------------------------------------------------------------------
function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  })
  res.end(JSON.stringify(obj))
}
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let s = ''
    req.on('data', c => {
      s += c
      if (s.length > 131072) reject(new Error('Request terlalu besar'))
    })
    req.on('end', () => {
      try { resolve(s ? JSON.parse(s) : {}) } catch (_) { reject(new Error('JSON tidak valid')) }
    })
    req.on('error', reject)
  })
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end() }

  let url
  try { url = new URL(req.url, 'http://127.0.0.1') } catch (_) { return sendJson(res, 400, { ok: false, error: 'URL tidak valid' }) }
  const pathname = url.pathname

  try {
    if (req.method === 'GET' && pathname === '/health') {
      const diag = runtimeDiagnostics()
      return sendJson(res, 200, {
        ok: true,
        app: 'BotDUTA Android',
        appVersion: APP_VERSION,
        ...diag,
        versionPingLoaded: Boolean(minecraftProtocol && typeof minecraftProtocol.ping === 'function'),
        vec3Loaded: Boolean(vec3 && (typeof vec3 === 'function' || typeof vec3.Vec3 === 'function')),
        stage: 'full-features',
        featuresLoaded: Boolean(engines && engines.attack && engines.autobuy && engines.fishing && engines.macro),
        botsTotal: bots.length,
        botsOnline: bots.filter(p => serializeBot(p).online).length,
        minecraftConnected: live.size > 0
      })
    }
    if (req.method === 'GET' && pathname === '/runtime-diagnostics') return sendJson(res, 200, { ok: true, ...runtimeDiagnostics() })

    // ---- Profil bot ----
    if (req.method === 'GET' && pathname === '/bots') {
      return sendJson(res, 200, { ok: true, bots: bots.map(serializeBot) })
    }
    if (req.method === 'POST' && pathname === '/bots') {
      const b = await readJsonBody(req)
      const existing = b.id ? bots.find(x => x.id === b.id) : null
      const item = sanitizeProfile(b, existing)
      if (!item.username || !item.host) return sendJson(res, 400, { ok: false, error: 'Username dan alamat server wajib diisi' })
      if (existing) Object.assign(existing, item)
      else bots.push(item)
      saveBots()
      console.log(`[BOT] Profil tersimpan: ${item.username} @ ${item.host}:${item.port}`)
      return sendJson(res, 200, { ok: true, id: item.id })
    }
    const botDetailMatch = pathname.match(/^\/bots\/([^/]+)$/)
    if (req.method === 'GET' && botDetailMatch) {
      const id = decodeURIComponent(botDetailMatch[1])
      const profile = bots.find(x => x.id === id)
      if (!profile) return sendJson(res, 404, { ok: false, error: 'Profil bot tidak ditemukan' })
      const entry = live.get(id)
      return sendJson(res, 200, { ok: true, bot: serializeBot(profile), chatHistory: entry?.chatHistory || [], lastChat: entry?.lastChat || '' })
    }
    if (req.method === 'DELETE' && botDetailMatch) {
      const id = decodeURIComponent(botDetailMatch[1])
      const entry = live.get(id)
      if (entry) stopBotManually(entry, { keepEntry: false })
      const before = bots.length
      bots = bots.filter(b => b.id !== id)
      saveBots()
      if (bots.length !== before) console.log('[BOT] Profil dihapus.')
      return sendJson(res, 200, { ok: true })
    }

    // ---- Connect / disconnect ----
    const connectMatch = pathname.match(/^\/(?:connect|start)\/([^/]+)$/)
    if (req.method === 'POST' && connectMatch) {
      const id = decodeURIComponent(connectMatch[1])
      const profile = bots.find(x => x.id === id)
      if (!profile) return sendJson(res, 404, { ok: false, error: 'Profil bot tidak ditemukan' })
      const { entry, already } = connectProfile(profile)
      return sendJson(res, already ? 409 : 200, {
        ok: !already,
        already,
        status: entry.status,
        message: already ? 'Bot sudah terhubung atau sedang mencoba koneksi' : 'Permintaan koneksi dikirim untuk ' + profile.username
      })
    }
    const disconnectMatch = pathname.match(/^\/(?:disconnect|stop)\/([^/]+)$/)
    if (req.method === 'POST' && disconnectMatch) {
      const id = decodeURIComponent(disconnectMatch[1])
      const entry = live.get(id)
      if (!entry) return sendJson(res, 404, { ok: false, error: 'Bot tidak sedang aktif' })
      stopBotManually(entry, { keepEntry: false })
      return sendJson(res, 200, { ok: true, message: 'Koneksi dihentikan. Auto reconnect dinonaktifkan.' })
    }
    if (req.method === 'POST' && pathname === '/connect-all') {
      const results = bots.map(profile => {
        const { already } = connectProfile(profile)
        return { id: profile.id, username: profile.username, already }
      })
      return sendJson(res, 200, { ok: true, results })
    }
    if (req.method === 'POST' && pathname === '/disconnect-all') {
      let stopped = 0
      for (const entry of [...live.values()]) { stopBotManually(entry, { keepEntry: false }); stopped++ }
      return sendJson(res, 200, { ok: true, stopped })
    }

    // ---- Pengaturan global ----
    if (req.method === 'GET' && pathname === '/settings') {
      return sendJson(res, 200, { ok: true, settings })
    }
    if (req.method === 'POST' && pathname === '/settings') {
      const b = await readJsonBody(req)
      const incoming = b.settings && typeof b.settings === 'object' ? b.settings : b
      settings = sanitizeSettings({ ...settings, ...incoming })
      saveSettingsFile()
      applySettingsToBotdutaFiles()
      loadEngines()
      console.log('[SETTINGS] Konfigurasi global disimpan dan engine dimuat ulang. Berlaku untuk koneksi/fitur berikutnya; restart bot berjalan bila perlu.')
      return sendJson(res, 200, { ok: true, settings, message: 'Konfigurasi tersimpan. Sebagian perubahan langsung aktif; perubahan config engine berlaku untuk start fitur/koneksi berikutnya.' })
    }
    if (req.method === 'POST' && pathname === '/settings/reset') {
      settings = sanitizeSettings(null)
      saveSettingsFile()
      applySettingsToBotdutaFiles()
      loadEngines()
      console.log('[SETTINGS] Konfigurasi dikembalikan ke default BotDUTA v2.13.0.')
      return sendJson(res, 200, { ok: true, settings })
    }

    // ---- Toggle fitur per bot ----
    const featureMatch = pathname.match(/^\/(?:bots\/([^/]+)\/)?features(?:\/([^/]+))?$/)
    if (req.method === 'POST' && featureMatch && (featureMatch[1] || featureMatch[2] || pathname === '/features')) {
      const b = await readJsonBody(req)
      const id = featureMatch[1] ? decodeURIComponent(featureMatch[1]) : (b.id || b.botId)
      const featureName = (featureMatch[2] ? decodeURIComponent(featureMatch[2]) : (b.feature || b.name) || '').toLowerCase()
      const enabled = b.enabled !== false
      const profile = bots.find(x => x.id === id) || findProfileByName(b.username)
      if (!profile) return sendJson(res, 404, { ok: false, error: 'Profil bot tidak ditemukan' })
      if (!FEATURE_MAP[featureName]) return sendJson(res, 400, { ok: false, error: 'Fitur tidak dikenal. Pilihan: ' + Object.keys(FEATURE_MAP).join(', ') })
      try {
        const result = setBotFeature(profile, featureName, enabled)
        console.log(`[${profile.username}] ${FEATURE_MAP[featureName].label} ${enabled ? 'diaktifkan' : 'dimatikan'} (${result.online ? 'live' : 'preset offline'}).`)
        return sendJson(res, 200, { ok: true, ...result })
      } catch (e) {
        return sendJson(res, e.statusCode || 400, { ok: false, error: e.message })
      }
    }

    // ---- Quick chat ke satu bot ----
    if (req.method === 'POST' && pathname === '/chat') {
      const b = await readJsonBody(req)
      const message = String(b.message || '')
      if (!message.trim()) return sendJson(res, 400, { ok: false, error: 'Pesan kosong' })
      const profile = (b.id && bots.find(x => x.id === b.id)) || findProfileByName(b.username)
      if (!profile) return sendJson(res, 404, { ok: false, error: 'Profil bot tidak ditemukan' })
      const entry = live.get(profile.id)
      const bot = entry && entry.bot
      if (!bot || !isBotOnline(bot)) return sendJson(res, 409, { ok: false, error: `Bot ${profile.username} tidak sedang online` })
      bot.chat(message)
      console.log(`[CHAT] ${profile.username}: ${message}`)
      return sendJson(res, 200, { ok: true })
    }

    // ---- Console ----
    if (req.method === 'GET' && pathname === '/console/logs') {
      const since = Number(url.searchParams.get('since') || 0)
      const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get('limit') || 500)))
      const logs = logBuffer.filter(e => e.seq > since).slice(-limit)
      const nextSeq = logs.length ? logs[logs.length - 1].seq : (logBuffer.length ? logBuffer[logBuffer.length - 1].seq : since)
      return sendJson(res, 200, { ok: true, logs, nextSeq })
    }
    if (req.method === 'POST' && pathname === '/console/command') {
      const b = await readJsonBody(req)
      const result = await executeConsoleCommand(b.command || b.input || '')
      return sendJson(res, result.ok ? 200 : 400, { ok: result.ok, output: result.output, error: result.error || null })
    }
    if (req.method === 'GET' && pathname === '/console/help') {
      return sendJson(res, 200, { ok: true, help: CONSOLE_HELP.join('\n') })
    }

    // ---- Diagnostik jaringan ----
    if (req.method === 'POST' && pathname === '/detect-minecraft') {
      const b = await readJsonBody(req)
      if (!b.host || !Number.isInteger(Number(b.port || 25565)) || Number(b.port || 25565) < 1 || Number(b.port || 25565) > 65535) {
        return sendJson(res, 400, { ok: false, error: 'Host atau port tidak valid' })
      }
      try {
        const resolved = await resolveMinecraftAddress(String(b.host), Number(b.port || 25565), b.autoSrv !== false)
        const serverInfo = await detectMinecraftVersion(String(b.host), Number(b.port || 25565), b.autoSrv !== false)
        return sendJson(res, 200, { ok: true, resolved, server: serverInfo, autoVersion: true, engine: 'Mineflayer' })
      } catch (e) {
        return sendJson(res, 502, { ok: false, error: 'Deteksi versi gagal: ' + (e.message || e), details: errorDetails(e, b.host, b.port) })
      }
    }
    if (req.method === 'GET' && pathname === '/test-internet') {
      try {
        const d = await internetTest()
        return sendJson(res, 200, { ok: true, ...d })
      } catch (e) {
        return sendJson(res, 502, { ok: false, error: e.message })
      }
    }
    if (req.method === 'POST' && pathname === '/test-minecraft') {
      const b = await readJsonBody(req)
      if (!b.host || !Number.isInteger(Number(b.port || 25565)) || Number(b.port || 25565) < 1 || Number(b.port || 25565) > 65535) {
        return sendJson(res, 400, { ok: false, error: 'Host atau port tidak valid' })
      }
      const resolved = await resolveMinecraftAddress(String(b.host), Number(b.port || 25565), b.autoSrv !== false)
      let tcp
      try { tcp = { ok: true, ...(await tcpTest(resolved.host, resolved.port)) } } catch (e) { tcp = { ok: false, ...errorDetails(e, resolved.host, resolved.port) } }
      let defaultPort = null
      if (resolved.source === 'SRV' && resolved.port !== 25565) {
        try { defaultPort = { ok: true, ...(await tcpTest(resolved.host, 25565, 4000)) } } catch (e) { defaultPort = { ok: false, ...errorDetails(e, resolved.host, 25565) } }
      }
      const anomaly = resolved.source === 'SRV' && resolved.port !== 25565 && defaultPort?.ok === false ? 'DEFAULT_PORT_CLOSED_SRV_PORT_SELECTED' : null
      return sendJson(res, tcp.ok ? 200 : 502, { ok: tcp.ok, error: tcp.ok ? null : 'TCP GAGAL ' + resolved.host + ':' + resolved.port + ' · ' + tcp.message + (tcp.code ? ' [' + tcp.code + ']' : ''), resolved, tcp, defaultPort, anomaly })
    }

    return sendJson(res, 404, { ok: false, error: 'Not found: ' + req.method + ' ' + pathname })
  } catch (e) {
    return sendJson(res, 500, { ok: false, error: e.message || 'Internal error' })
  }
})

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
applySettingsToBotdutaFiles()
try {
  loadEngines()
} catch (e) {
  console.error('[BOTDUTA] Gagal memuat engine botduta/:', e.message)
  engines = {
    stateManager: { getResumeState: () => ({ manualStop: false }), setFeature: () => {}, clearManualStop: () => {}, markManualStop: () => {}, snapshotBot: () => {}, restoreFeatures: () => {} },
    autobuy: { getAutoBuyStatus: () => false },
    attack: { getAttackStatus: () => false },
    cleaner: { cleanText: t => String(t || '') }
  }
}

console.log('================================')
console.log(`         BOTDUTA ANDROID v${APP_VERSION}`)
console.log('         Engine: BotDUTA v2.13.0 (full features)')
console.log('================================')
console.log(`Memuat ${bots.length} profil bot dari ${botsFile}`)
console.log(`Konfigurasi global: ${settingsFile}`)
console.log(`Data folder: ${dataDir}`)

server.listen(API_PORT, '127.0.0.1', () => {
  console.log(`[BotDUTA Android] API ready at 127.0.0.1:${API_PORT}; Node ${process.version}; Mineflayer ${mineflayer ? 'loaded' : 'MISSING'}; fitur: AutoLogin, Attack, Fishing, Macro, AutoBuy+Storage, Reconnect/Resume`)
  if (Object.keys(dependencyErrors).length) console.log('[BotDUTA Android] Dependency errors:', JSON.stringify(dependencyErrors))
})

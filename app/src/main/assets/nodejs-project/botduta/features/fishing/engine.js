const config = require('./config')
const { delay } = require('../../utils/delay')
const stateManager = require('../../core/state-manager')

// ---------------------------------------------------------------------------
// Auto Fishing vanilla
//
// Perilaku Minecraft vanilla biasa: bot memegang fishing rod dari inventory,
// melempar cast dengan bot.fish(), menunggu ikan menyambar, lalu mengulang.
// Tidak ada umpan, bait, tooltip, atau identitas rod plugin yang dibutuhkan.
//
// castTimeoutMs hanya pengaman bila satu cast menggantung (misalnya bobber
// mendarat di darat sehingga tidak pernah ada sambaran). Bila timeout sampai
// dan tidak ada item masuk inventory, cast itu dihitung gagal lalu diulang.
// Setelah maxCastFailures gagal berurutan, Auto Fishing berhenti aman.
// ---------------------------------------------------------------------------

function isUsable(bot) {
  return Boolean(bot && bot._client && !bot._client.ended)
}

function rodItemName() {
  const name = String(config.rodName || 'fishing_rod').trim()
  return name || 'fishing_rod'
}

function castTimeoutMs() {
  const value = Number(config.castTimeoutMs)
  if (Number.isFinite(value) && value >= 0) return value
  return 60000
}

function maxCastFailures() {
  const value = Number(config.maxCastFailures)
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 5
}

function retryDelayMs() {
  const value = Number(config.retryDelay)
  return Number.isFinite(value) && value >= 0 ? value : 5000
}

function actionDelayMs() {
  const value = Number(config.actionDelay)
  return Number.isFinite(value) && value >= 0 ? value : 1000
}

function findRod(bot) {
  if (!bot || !bot.inventory || typeof bot.inventory.items !== 'function') return null
  const name = rodItemName()
  return bot.inventory.items().find(item => item && item.name === name) || null
}

function inventorySnapshot(bot) {
  const snapshot = new Map()
  if (!bot || !bot.inventory || typeof bot.inventory.items !== 'function') return snapshot
  for (const item of bot.inventory.items()) {
    if (!item || !item.name) continue
    snapshot.set(item.name, (snapshot.get(item.name) || 0) + (Number(item.count) || 1))
  }
  return snapshot
}

function summarizeDiff(before, after) {
  let gained = 0
  let lost = 0
  const gainedKeys = []
  const gainedParts = []
  const keys = new Set([...before.keys(), ...after.keys()])
  for (const key of keys) {
    const delta = (after.get(key) || 0) - (before.get(key) || 0)
    if (delta > 0) {
      gained += delta
      gainedKeys.push(key)
      gainedParts.push(`${key} x${delta}`)
    } else if (delta < 0) {
      lost += -delta
    }
  }
  return { gained, lost, gainedKeys, gainedParts }
}

async function deactivateQuietly(bot) {
  try {
    if (bot && typeof bot.deactivateItem === 'function') await bot.deactivateItem()
  } catch (_) {}
}

function registerStopWaiter(bot, resolve) {
  if (!bot._fishingStopWaiters) bot._fishingStopWaiters = new Set()
  bot._fishingStopWaiters.add(resolve)
  return () => bot._fishingStopWaiters.delete(resolve)
}

function wakeFishing(bot) {
  if (!bot || !bot._fishingStopWaiters) return
  for (const resolve of [...bot._fishingStopWaiters]) {
    try { resolve() } catch (_) {}
  }
  bot._fishingStopWaiters.clear()
}

async function equipRod(bot, rod) {
  const held = bot.heldItem
  if (held && held.name === rod.name && held.slot === rod.slot) return
  await bot.equip(rod, 'hand')
  await delay(actionDelayMs())
}

async function fishOnce(bot) {
  const rod = findRod(bot)
  if (!rod) {
    const err = new Error('Fishing rod tidak ditemukan di inventory.')
    err.code = 'FISH_NO_ROD'
    throw err
  }
  if (typeof bot.fish !== 'function') throw new Error('Mineflayer bot.fish() tidak tersedia.')

  await equipRod(bot, rod)
  if (!isUsable(bot)) {
    const err = new Error('Bot terputus sebelum cast.')
    err.code = 'FISH_STOPPED'
    throw err
  }

  const before = inventorySnapshot(bot)

  let fishPromise
  try {
    fishPromise = Promise.resolve(bot.fish())
  } catch (err) {
    fishPromise = Promise.reject(err)
  }
  let fishError = null
  const fishBranch = fishPromise.then(
    () => 'caught',
    err => { fishError = err; return 'error' }
  )

  const branches = [fishBranch]
  let timeoutId = null
  const timeout = castTimeoutMs()
  if (timeout > 0) {
    branches.push(new Promise(resolve => {
      timeoutId = setTimeout(() => resolve('timeout'), timeout)
    }))
  }

  let resolveStop
  const stopBranch = new Promise(resolve => { resolveStop = resolve })
  branches.push(stopBranch.then(() => 'stopped'))
  const unregisterStop = registerStopWaiter(bot, resolveStop)

  let result
  try {
    result = await Promise.race(branches)
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
    unregisterStop()
  }

  const after = inventorySnapshot(bot)
  const diff = summarizeDiff(before, after)

  if (result === 'stopped') {
    await deactivateQuietly(bot)
    return { outcome: 'stopped', via: 'stopped', diff }
  }

  if (result === 'timeout') {
    await deactivateQuietly(bot)
    if (diff.gained > 0) return { outcome: 'caught', via: 'timeout-diff', diff }
    const err = new Error(`Cast vanilla tidak selesai dalam ${timeout} ms dan tidak ada ikan masuk inventory.`)
    err.code = 'FISH_CAST_TIMEOUT'
    throw err
  }

  if (result === 'error') {
    if (diff.gained > 0) return { outcome: 'caught', via: 'error-diff', diff }
    throw fishError || new Error('Cast vanilla gagal.')
  }

  return { outcome: 'caught', via: 'vanilla-fish', diff }
}

async function startFishing(bot) {
  if (!config.enabled) return console.log('[FISHING] Fitur dinonaktifkan di features/fishing/config.js.')
  if (!isUsable(bot)) return
  if (bot.fishingRunning) return console.log(`[${bot.username}] Auto Fishing sudah berjalan.`)

  bot.fishingRunning = true
  stateManager.setFeature(bot.username, 'fishing', true)
  console.log(`[${bot.username}] Auto Fishing vanilla dimulai. Rod: ${rodItemName()}.`)

  try {
    let failedCasts = 0
    while (bot.fishingRunning && isUsable(bot)) {
      try {
        const cast = await fishOnce(bot)
        if (cast.outcome === 'stopped' || !bot.fishingRunning) break

        failedCasts = 0
        if (cast.diff && cast.diff.gained > 0) {
          console.log(`[${bot.username}] Dapat: ${cast.diff.gainedParts.join(', ')}.`)
        } else {
          console.log(`[${bot.username}] Cast selesai.`)
        }

        if (!bot.fishingRunning || !isUsable(bot)) break
        if (!findRod(bot)) {
          console.error(`[${bot.username}] Fishing rod hilang atau patah setelah memancing. Auto Fishing dihentikan.`)
          bot.fishingRunning = false
          break
        }
        await delay(actionDelayMs())
      } catch (err) {
        if (!bot.fishingRunning || !isUsable(bot)) break
        if (err.code === 'FISH_STOPPED') break
        if (err.code === 'FISH_NO_ROD' || !findRod(bot)) {
          console.error(`[${bot.username}] Fishing rod tidak ditemukan atau patah. Auto Fishing dihentikan.`)
          bot.fishingRunning = false
          break
        }

        failedCasts++
        const limit = maxCastFailures()
        console.error(`[${bot.username}] Cast gagal (${failedCasts}${limit ? '/' + limit : ''}): ${err.message}`)
        if (limit > 0 && failedCasts >= limit) {
          console.error(`[${bot.username}] Batas gagal cast tercapai. Auto Fishing dihentikan; periksa rod, arah hadap, dan air lalu jalankan kembali.`)
          bot.fishingRunning = false
          break
        }
        await delay(retryDelayMs())
      }
    }
  } finally {
    bot.fishingRunning = false
    console.log(`[${bot.username}] Auto Fishing berhenti.`)
  }
}

function stopFishing(bot) {
  if (!bot) return
  bot.fishingRunning = false
  try { stateManager.setFeature(bot.username, 'fishing', false) } catch (_) {}
  wakeFishing(bot)
  deactivateQuietly(bot)
}

module.exports = {
  startFishing,
  stopFishing,
  fishOnce,
  findRod,
  inventorySnapshot,
  summarizeDiff
}

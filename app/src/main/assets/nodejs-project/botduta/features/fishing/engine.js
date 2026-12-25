const config = require('./config')
const { delay } = require('../../utils/delay')
const stateManager = require('../../core/state-manager')

function isUsable(bot) {
  return Boolean(bot && bot._client && !bot._client.ended)
}

function findItem(bot, name) {
  return bot.inventory.items().find(item => item.name === name)
}

function findRod(bot) {
  return findItem(bot, config.rodName)
}

function findBait(bot) {
  return findItem(bot, config.baitName)
}

function unwrap(value) {
  let current = value
  while (current && typeof current === 'object' && Object.prototype.hasOwnProperty.call(current, 'value')) {
    current = current.value
  }
  return current
}

function collectStrings(value, output = []) {
  if (value == null) return output
  if (typeof value === 'string') {
    output.push(value)
    try {
      const parsed = JSON.parse(value)
      if (parsed && typeof parsed === 'object') collectStrings(parsed, output)
    } catch (_) {}
    return output
  }
  if (Array.isArray(value)) {
    for (const entry of value) collectStrings(entry, output)
    return output
  }
  if (typeof value === 'object') {
    if (typeof value.text === 'string') output.push(value.text)
    for (const [key, entry] of Object.entries(value)) {
      if (key !== 'text') collectStrings(entry, output)
    }
  }
  return output
}

function getLoreLines(item) {
  const lines = []
  const root = unwrap(item && item.nbt)
  const display = root && unwrap(root.display)
  const lore = display && display.Lore
  if (lore) collectStrings(unwrap(lore), lines)

  const components = item && item.components
  if (components) {
    for (const [key, value] of Object.entries(components)) {
      if (/lore/i.test(key)) collectStrings(value, lines)
    }
  }
  return lines
}

function getNbtValue(node) {
  return unwrap(node)
}

function isMagicRod(item) {
  if (!item) return false
  const root = getNbtValue(item.nbt)
  const publicValues = root && getNbtValue(root.PublicBukkitValues)
  const slimefunId = publicValues && getNbtValue(publicValues['slimefun:slimefun_item'])
  if (slimefunId === 'MF_MAGIC_ROD') return true

  const nameData = root && root.display && getNbtValue(root.display)
  const rawName = (item.customName || (nameData && nameData.Name))
  if (typeof rawName === 'string' && /Magic Fishing Rod/i.test(rawName)) return true
  return getLoreLines(item).some(line => /Catches Minecraft and Slimefun resource fish/i.test(line))
}

function readBaitCount(item) {
  const root = getNbtValue(item && item.nbt)
  const publicValues = root && getNbtValue(root.PublicBukkitValues)
  const baitTag = publicValues && publicValues['magicfishing:bait-count']
  if (baitTag !== undefined && baitTag !== null) {
    const value = getNbtValue(baitTag)
    const count = Number(value)
    return Number.isFinite(count) && count >= 0 ? count : null
  }

  // HAMA/Slimefun removes bait-count from PublicBukkitValues when the rod is empty.
  // Only treat a missing tag as zero when the Slimefun Magic Rod identity is confirmed.
  return isMagicRod(item) ? 0 : null
}

function readDurability(item) {
  const raw = item && (item.rawItem || item)
  const max = Number(item && item.maxDurability != null ? item.maxDurability : raw && raw.maxDurability)
  const used = Number(item && item.durabilityUsed != null ? item.durabilityUsed : raw && raw.durabilityUsed)
  if (!Number.isFinite(max) || max <= 0 || !Number.isFinite(used) || used < 0) {
    return { remaining: null, max: null }
  }
  return { remaining: Math.max(0, max - used), max }
}

function readRodStats(item) {
  if (!item) return { bait: null, baitMax: null, durability: null, durabilityMax: null, lore: [] }
  const lore = getLoreLines(item)
  const text = lore.join('\n')
  const baitMatch = text.match(/Bait\s*:\s*(\d+)\s*\/\s*(\d+)\s*Fish\s*Pellet/i)
  const nbtBait = readBaitCount(item)
  const bait = nbtBait !== null ? nbtBait : (baitMatch ? Number(baitMatch[1]) : null)
  const durabilityMatch = text.match(/Durability\s*:\s*(\d+)\s*\/\s*(\d+)/i)
  const durabilityData = readDurability(item)
  return {
    bait,
    baitMax: baitMatch ? Number(baitMatch[2]) : (bait !== null ? 64 : null),
    durability: durabilityData.remaining !== null ? durabilityData.remaining : (durabilityMatch ? Number(durabilityMatch[1]) : null),
    durabilityMax: durabilityData.max !== null ? durabilityData.max : (durabilityMatch ? Number(durabilityMatch[2]) : null),
    lore
  }
}

async function attachBait(bot, rod) {
  if (!config.attachBait || !rod) return false
  const bait = findBait(bot)
  if (!bait) {
    console.error(`[${bot.username}] Fish Pellet tidak ditemukan. Auto Fishing dihentikan; masukkan Fish Pellet lalu jalankan fish kembali.`)
    return false
  }
  if (typeof bot.clickWindow !== 'function') throw new Error('Mineflayer clickWindow tidak tersedia.')

  if (bait.slot === rod.slot) throw new Error('Slot Fish Pellet dan Fishing Rod terdeteksi sama.')
  console.log(`[${bot.username}] Mengisi Fish Pellet: slot ${bait.slot} -> Fishing Rod slot ${rod.slot} (klik kiri).`)
  await bot.clickWindow(bait.slot, 0, 0)
  await delay(config.inventoryClickDelay)
  if (!isUsable(bot) || !bot.fishingRunning) return false
  await bot.clickWindow(rod.slot, 0, 0)
  await delay(config.inventoryUpdateDelay)

  const updatedRod = findRod(bot)
  const stats = readRodStats(updatedRod)
  if (stats.bait !== null && stats.bait > 0) {
    console.log(`[${bot.username}] Bait berhasil diisi: ${stats.bait}/${stats.baitMax || 64}.`)
    return true
  }
  if (stats.bait === 0) {
    console.error(`[${bot.username}] Pengisian Fish Pellet belum berhasil; bait masih 0. Auto Fishing dihentikan agar tidak mengulang klik tanpa hasil.`)
  } else {
    console.error(`[${bot.username}] Pengisian sudah diklik, tetapi jumlah bait tidak dapat diverifikasi. Auto Fishing dihentikan demi keamanan.`)
  }
  return false
}

async function startFishing(bot) {
  if (!config.enabled) return console.log('[FISHING] Fitur dinonaktifkan di features/fishing/config.js.')
  if (!isUsable(bot)) return
  if (bot.fishingRunning) return console.log(`[${bot.username}] Auto Fishing sudah berjalan.`)

  bot.fishingRunning = true
  stateManager.setFeature(bot.username, 'fishing', true)
  bot.fishingDurabilityWarningShown = false
  console.log(`[${bot.username}] Smart Auto Fishing v2.7 dimulai.`)

  ;(async () => {
    while (bot.fishingRunning && isUsable(bot)) {
      try {
        let rod = findRod(bot)
        if (!rod) {
          console.error(`[${bot.username}] Fishing Rod tidak ditemukan atau patah. Auto Fishing dihentikan.`)
          bot.fishingRunning = false
          break
        }

        let stats = readRodStats(rod)
        if (stats.durability !== null) {
          if (stats.durability <= config.durabilityStopAt) {
            console.error(`[${bot.username}] Durability Fishing Rod ${stats.durability}/${stats.durabilityMax}. Auto Fishing dihentikan.`)
            bot.fishingRunning = false
            break
          }
          if (stats.durability <= config.durabilityWarningAt && !bot.fishingDurabilityWarningShown) {
            console.warn(`[${bot.username}] PERINGATAN: durability rod tinggal ${stats.durability}/${stats.durabilityMax}.`)
            bot.fishingDurabilityWarningShown = true
          }
        }

        if (stats.bait === null) {
          console.error(`[${bot.username}] Metadata bait Magic Fishing Rod tidak dapat dibaca. Auto Fishing dihentikan; tidak akan memancing tanpa kepastian umpan.`)
          bot.fishingRunning = false
          break
        }

        if (stats.bait <= 0) {
          console.log(`[${bot.username}] Bait habis (0/${stats.baitMax || 64}). Mencoba mengisi ulang...`)
          const filled = await attachBait(bot, rod)
          if (!filled) {
            bot.fishingRunning = false
            break
          }
          rod = findRod(bot)
          if (!rod) {
            console.error(`[${bot.username}] Fishing Rod hilang setelah pengisian bait. Auto Fishing dihentikan.`)
            bot.fishingRunning = false
            break
          }
          stats = readRodStats(rod)
          if (stats.bait === null || stats.bait <= 0) {
            console.error(`[${bot.username}] Bait belum terkonfirmasi setelah pengisian. Auto Fishing dihentikan.`)
            bot.fishingRunning = false
            break
          }
        }

        if (!bot.heldItem || bot.heldItem.type !== rod.type) {
          await bot.equip(rod, 'hand')
          await delay(config.actionDelay)
        }
        if (!bot.fishingRunning || !isUsable(bot)) break

        console.log(`[${bot.username}] Memancing | Bait ${stats.bait}/${stats.baitMax || 64} | Durability ${stats.durability === null ? 'tidak terbaca' : `${stats.durability}/${stats.durabilityMax}`}.`)
        await bot.fish()
        if (!bot.fishingRunning || !isUsable(bot)) break

        await delay(config.inventoryUpdateDelay)
        rod = findRod(bot)
        if (!rod) {
          console.error(`[${bot.username}] Fishing Rod hilang atau patah setelah memancing. Auto Fishing dihentikan.`)
          bot.fishingRunning = false
          break
        }
        stats = readRodStats(rod)
        if (stats.bait !== null) console.log(`[${bot.username}] Sisa bait: ${stats.bait}/${stats.baitMax || 64}.`)
        if (stats.durability !== null) console.log(`[${bot.username}] Sisa durability: ${stats.durability}/${stats.durabilityMax}.`)
        if (stats.durability !== null && stats.durability <= config.durabilityStopAt) {
          console.error(`[${bot.username}] Rod mencapai durability ${stats.durability}. Auto Fishing dihentikan.`)
          bot.fishingRunning = false
          break
        }
        if (stats.bait === null) {
          console.error(`[${bot.username}] Metadata bait tidak terbaca setelah memancing. Auto Fishing dihentikan.`)
          bot.fishingRunning = false
          break
        }
        await delay(config.actionDelay)
      } catch (err) {
        if (!bot.fishingRunning || !isUsable(bot)) break
        const rod = findRod(bot)
        if (!rod) {
          console.error(`[${bot.username}] Fishing Rod tidak ditemukan setelah error (${err.message}). Auto Fishing dihentikan.`)
          bot.fishingRunning = false
          break
        }
        console.error(`[${bot.username}] FISHING: ${err.message}`)
        await delay(config.retryDelay)
      }
    }
    console.log(`[${bot.username}] Auto Fishing berhenti.`)
  })()
}

function stopFishing(bot) {
  if (!bot) return
  bot.fishingRunning = false
  stateManager.setFeature(bot.username, 'fishing', false)
  if (typeof bot.stopFishing === 'function') {
    try { bot.stopFishing() } catch (_) {}
  }
}

module.exports = { startFishing, stopFishing, attachBait, readRodStats, readBaitCount, isMagicRod, getLoreLines }

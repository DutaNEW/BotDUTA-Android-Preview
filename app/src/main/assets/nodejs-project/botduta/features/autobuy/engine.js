const config = require('./config')
const sessions = new Map()
const stateManager = require('../../core/state-manager')
const storageConfig = require('./storage.config')
const { storeExcessItems } = require('./storage')

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))


function parseBalance(message) {
  const match = String(message || '').match(/balance\s*:\s*([\d,]+)/i)
  if (!match) return null
  const value = Number(match[1].replace(/,/g, ''))
  return Number.isFinite(value) ? value : null
}

function waitForBalance(bot, timeout = config.responseTimeout) {
  return new Promise(resolve => {
    let settled = false
    const finish = value => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      bot.removeListener('messagestr', onMessage)
      resolve(value)
    }
    const onMessage = message => {
      const balance = parseBalance(message)
      if (balance !== null) finish(balance)
    }
    const timer = setTimeout(() => finish(null), timeout)
    bot.on('messagestr', onMessage)
  })
}

async function readBalance(bot) {
  const response = waitForBalance(bot)
  bot.chat(config.shardCommand)
  return response
}

function waitForWindow(bot, timeout = config.windowTimeout) {
  return new Promise((resolve, reject) => {
    const onOpen = window => {
      clearTimeout(timer)
      resolve(window || bot.currentWindow)
    }
    const timer = setTimeout(() => {
      bot.removeListener('windowOpen', onOpen)
      reject(new Error('Menu /shop tidak terbuka dalam batas waktu.'))
    }, timeout)
    bot.once('windowOpen', onOpen)
  })
}

async function buyOne(bot) {
  const opened = waitForWindow(bot)
  bot.chat(config.shopCommand)
  const window = await opened
  if (!window || !bot.currentWindow) throw new Error('Inventory shop tidak tersedia.')
  if (config.itemSlot < 0 || config.itemSlot >= window.slots.length) {
    throw new Error(`Slot item ${config.itemSlot} tidak tersedia pada menu shop.`)
  }

  const item = window.slots[config.itemSlot]
  if (!item) {
    const occupied = window.slots
      .map((slot, index) => slot ? `${index}:${slot.name || slot.displayName || 'unknown'} x${slot.count || 1}` : null)
      .filter(Boolean)
    console.warn(`[${bot.username}] Auto Buy DEBUG: window=${window.type || 'unknown'}, title=${JSON.stringify(window.title || '')}, totalSlots=${window.slots.length}`)
    console.warn(`[${bot.username}] Auto Buy DEBUG: slot terisi: ${occupied.length ? occupied.join(' | ') : '(tidak ada)'}`)
    throw new Error(`Slot ${config.itemSlot} kosong; pembelian dibatalkan demi keamanan. Periksa daftar slot DEBUG di atas.`)
  }
  console.log(`[${bot.username}] Auto Buy memilih slot ${config.itemSlot}: ${item.name || item.displayName || 'item tidak dikenal'}`)
  await bot.clickWindow(config.itemSlot, 0, 0)
  await sleep(config.afterPurchaseDelay)
  if (bot.currentWindow) bot.closeWindow(bot.currentWindow)
  await sleep(config.verificationDelay)
}

async function runPurchaseCycle(bot, session) {
  if (session.busy || session.stopped || bot._client.ended) return
  session.busy = true
  try {
    let balance = await readBalance(bot)
    if (balance === null) {
      console.warn(`[${bot.username}] Auto Buy: balasan /shard tidak terbaca; mencoba lagi pada siklus berikutnya.`)
      return
    }
    console.log(`[${bot.username}] Auto Buy: saldo ${balance} Shard.`)

    let purchases = 0
    while (balance >= config.minimumShard && purchases < config.maxPurchasesPerCycle && !session.stopped) {
      console.log(`[${bot.username}] Auto Buy: saldo cukup, membeli Iron Golem Spawner...`)
      try {
        await buyOne(bot)
      } catch (err) {
        console.error(`[${bot.username}] Auto Buy gagal: ${err.message}`)
        if (bot.currentWindow) bot.closeWindow(bot.currentWindow)
        break
      }

      purchases += 1
      await sleep(config.afterCommandDelay)

      // Simpan spawner berlebih setelah setiap pembelian agar inventory tidak menumpuk.
      if (storageConfig.enabled) {
        const storageResult = await storeExcessItems(bot)
        if (!storageResult.ok) {
          console.error(`[${bot.username}] Auto Storage gagal: ${storageResult.reason}`)
          console.error(`[${bot.username}] Auto Buy dihentikan sementara demi mencegah inventory penuh/drop item.`)
          stopAutoBuy(bot)
          break
        }
        if (storageResult.containerItemCount !== null) {
          console.log(`[${bot.username}] Auto Storage: ${storageResult.containerItemCount} spawner terdeteksi di ${storageResult.containersRead} container setelah penyimpanan; ${storageResult.stored} spawner baru ditambahkan.`)
        } else if (storageResult.stored > 0) {
          console.warn(`[${bot.username}] Auto Storage: ${storageResult.stored} spawner dipindahkan, tetapi jumlah isi container tidak dapat dibaca.`)
        }
      }

      const newBalance = await readBalance(bot)
      if (newBalance === null) {
        console.warn(`[${bot.username}] Auto Buy: tidak menerima verifikasi saldo setelah pembelian; berhenti agar tidak membeli berulang tanpa kepastian.`)
        break
      }
      console.log(`[${bot.username}] Auto Buy: saldo setelah pembelian ${newBalance} Shard.`)
      if (newBalance >= balance) {
        console.warn(`[${bot.username}] Auto Buy: saldo tidak berkurang. Menghentikan siklus untuk mencegah klik berulang.`)
        break
      }
      balance = newBalance
    }

    if (purchases >= config.maxPurchasesPerCycle) {
      console.warn(`[${bot.username}] Auto Buy mencapai batas ${config.maxPurchasesPerCycle} pembelian dalam satu siklus.`)
    }
    if (purchases > 0) {
      console.log(`[${bot.username}] Auto Buy siklus selesai: ${purchases} spawner dibeli.`)
    }
  } catch (err) {
    console.error(`[${bot.username}] Auto Buy error: ${err.message}`)
  } finally {
    session.busy = false
    if (!session.stopped && !bot._client.ended) {
      session.timer = setTimeout(() => runPurchaseCycle(bot, session), config.interval)
    }
  }
}

function startAutoBuy(bot) {
  if (!config.enabled) {
    console.log(`[${bot.username}] Auto Buy dinonaktifkan di config.`)
    return
  }
  if (sessions.has(bot.username)) {
    console.log(`[${bot.username}] Auto Buy sudah berjalan.`)
    return
  }
  const session = { stopped: false, busy: false, timer: null }
  bot.autoBuyRunning = true
  stateManager.setFeature(bot.username, 'autobuy', true)
  sessions.set(bot.username, session)
  console.log(`[${bot.username}] Auto Buy aktif. Pemeriksaan saldo pertama dilakukan dalam 10 menit.`)
  session.timer = setTimeout(() => runPurchaseCycle(bot, session), config.interval)
}

function stopAutoBuy(bot) {
  const session = sessions.get(bot.username)
  if (!session) return
  session.stopped = true
  bot.autoBuyRunning = false
  stateManager.setFeature(bot.username, 'autobuy', false)
  if (session.timer) clearTimeout(session.timer)
  sessions.delete(bot.username)
  console.log(`[${bot.username}] Auto Buy dihentikan.`)
}

function getAutoBuyStatus(bot) {
  return sessions.has(bot.username)
}

module.exports = { startAutoBuy, stopAutoBuy, getAutoBuyStatus, parseBalance }

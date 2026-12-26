// Uji mock Auto Fishing vanilla (tanpa server Minecraft).
//
// Fokus: hanya fishing rod vanilla biasa. Tidak ada bait, Fish Pellet, klik
// inventory, atau identitas rod plugin yang dibutuhkan. Cast berjalan lewat
// bot.fish(); timeout hanya pengaman bila cast menggantung tanpa hasil.
'use strict'

const assert = require('assert')
const { EventEmitter } = require('events')

const statePath = require.resolve('../botduta/core/state-manager')
require.cache[statePath] = {
  id: statePath,
  filename: statePath,
  loaded: true,
  exports: {
    setFeature() {},
    getResumeState() { return { attack: false, autobuy: false, fishing: false, macro: false, manualStop: false } }
  }
}

const configPath = require.resolve('../botduta/features/fishing/config')
const mockConfig = {
  enabled: true,
  rodName: 'fishing_rod',
  retryDelay: 10,
  actionDelay: 0,
  castTimeoutMs: 60,
  maxCastFailures: 2
}
require.cache[configPath] = {
  id: configPath,
  filename: configPath,
  loaded: true,
  exports: mockConfig
}

const engine = require('../botduta/features/fishing/engine')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

function mockBot() {
  const bot = new EventEmitter()
  bot.username = 'MasMinyok'
  bot._client = { ended: false }
  bot.fishingRunning = false
  bot.heldItem = null
  bot.fishCalls = 0
  bot.deactivateCalls = 0

  const rod = { name: 'fishing_rod', type: 348, slot: 0, count: 1, customName: 'Fishing Rod' }
  // Item bait-plugin lama sengaja ikut ditaruh: vanilla fishing harus
  // mengabaikannya sepenuhnya dan tetap bekerja tanpa memakainya.
  const pellet = { name: 'brown_dye', type: 351, slot: 1, count: 32, customName: 'Fish Pellet' }

  bot._items = [rod, pellet]
  bot._rod = rod
  bot._pellet = pellet
  bot.inventory = { items: () => bot._items.slice() }
  bot.equip = async item => { bot.heldItem = item }
  bot.deactivateItem = async () => { bot.deactivateCalls++ }
  bot.clickWindow = async () => { throw new Error('vanilla fishing tidak boleh klik inventory') }
  bot.fish = async () => {
    bot.fishCalls++
    bot._items.push({ name: 'cod', type: 349, slot: 9, count: 1 })
  }
  return bot
}

async function main() {
  // -- F1: tanpa logika bait sama sekali --------------------------------------
  const b1 = mockBot()
  assert.strictEqual(typeof engine.findBait, 'undefined')
  assert.strictEqual(typeof engine.attachBait, 'undefined')
  assert.strictEqual(typeof engine.isMagicRod, 'undefined')
  assert.strictEqual(engine.findRod(b1), b1._rod)
  console.log('PASS F1 hanya butuh fishing_rod, tanpa bait/plugin')

  // -- F2: cast vanilla normal, ikan masuk inventory ---------------------------
  const r2 = await engine.fishOnce(b1)
  assert.strictEqual(r2.outcome, 'caught')
  assert.strictEqual(r2.via, 'vanilla-fish')
  assert.strictEqual(b1.heldItem, b1._rod)
  assert.ok(r2.diff.gainedParts.includes('cod x1'))
  assert.strictEqual(b1._pellet.count, 32)
  console.log('PASS F2 bot.fish() selesai dan ikan terdeteksi masuk')

  // -- F3: bot.fish() menggantung, tetapi item masuk sebelum timeout ----------
  b1.fish = () => {
    b1.fishCalls++
    return new Promise(() => {
      setTimeout(() => {
        b1._items.push({ name: 'salmon', type: 349, slot: 10, count: 1 })
      }, 20)
    })
  }
  const r3 = await engine.fishOnce(b1)
  assert.strictEqual(r3.outcome, 'caught')
  assert.strictEqual(r3.via, 'timeout-diff')
  assert.ok(r3.diff.gainedParts.includes('salmon x1'))
  console.log('PASS F3 hasil tetap diterima dari item yang masuk saat timeout')

  // -- F4: cast menggantung tanpa hasil -> timeout error -----------------------
  b1.fish = () => { b1.fishCalls++; return new Promise(() => {}) }
  await assert.rejects(
    engine.fishOnce(b1),
    err => err.code === 'FISH_CAST_TIMEOUT'
  )
  console.log('PASS F4 cast kosong terdeteksi sebagai timeout')

  // -- F5: gagal berulang berhenti pada batas ----------------------------------
  const b5 = mockBot()
  b5.fish = () => { b5.fishCalls++; return new Promise(() => {}) }
  await engine.startFishing(b5)
  assert.strictEqual(b5.fishingRunning, false)
  assert.ok(b5.fishCalls >= 2, `fishCalls=${b5.fishCalls}`)
  assert.ok(b5.deactivateCalls >= 2, `deactivateCalls=${b5.deactivateCalls}`)
  console.log('PASS F5 cast gagal berulang berhenti pada batas')

  // -- F6: stop membatalkan cast yang sedang menunggu --------------------------
  mockConfig.castTimeoutMs = 10000
  const b6 = mockBot()
  b6.fish = () => { b6.fishCalls++; return new Promise(() => {}) }
  const started = engine.startFishing(b6)
  await wait(40)
  assert.strictEqual(b6.fishCalls, 1)
  engine.stopFishing(b6)
  await Promise.race([
    started,
    wait(400).then(() => { throw new Error('startFishing tidak berhenti setelah stopFishing') })
  ])
  assert.strictEqual(b6.fishingRunning, false)
  mockConfig.castTimeoutMs = 60
  console.log('PASS F6 stopFishing langsung membatalkan cast menunggu')

  console.log('\nALL PASS')
}

main().catch(err => {
  console.error('FAIL', err)
  process.exit(1)
})

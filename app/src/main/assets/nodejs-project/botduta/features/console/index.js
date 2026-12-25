const readline = require('readline')
const registry = require('../../core/botRegistry')
const { startMacro, stopMacro } = require('../macro')
const { startFishing, stopFishing } = require('../fishing')
const { startAttack, stopAttack, getAttackStatus } = require('../attack')
const { startAutoBuy, stopAutoBuy, getAutoBuyStatus } = require('../autobuy')
const featureConfig = require('../../config/features.config')
const { stopBotManually } = require('../bot')
let started = false

function start() {
  if (started) return
  started = true
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  console.log('Console siap. Ketik help untuk melihat perintah.')

  rl.on('line', async raw => {
    const input = raw.trim()
    if (!input) return
    const args = input.split(/\s+/)
    const command = args.shift().toLowerCase()
    const target = args.shift()

    if (command === 'help') {
      console.log('stop <bot|all> | say <bot|all> <message> | drop <bot|all> | mc <bot|all> | mcstop <bot|all> | fish <bot|all> | fishstop <bot|all> | attack <bot|all> | attackstop <bot|all> | attack status | autobuy <bot|all> | autobuystop <bot|all> | autobuy status | list | help')
      return
    }
    if (command === 'stop') {
      const targets = target && target.toLowerCase() === 'all' ? registry.all() : [registry.get(target)].filter(Boolean)
      if (!targets.length) return console.log('Bot tidak ditemukan atau belum login.')
      for (const bot of targets) stopBotManually(bot)
      return
    }
    if (command === 'list') {
      const bots = registry.all()
      console.log('========== BOT ONLINE ==========', bots.length)
      for (const bot of bots) console.log(`${bot.username}: ${bot._client.ended ? 'OFFLINE' : 'ONLINE'}`)
      return
    }
    if (command === 'attack' && target && target.toLowerCase() === 'status') {
      for (const bot of registry.all()) console.log(`[${bot.username}] Auto Attack: ${getAttackStatus(bot) ? 'BERJALAN' : 'BERHENTI'}`)
      return
    }
    if (command === 'autobuy' && target && target.toLowerCase() === 'status') {
      for (const bot of registry.all()) console.log(`[${bot.username}] Auto Buy: ${getAutoBuyStatus(bot) ? 'BERJALAN' : 'BERHENTI'}`)
      return
    }
    if (!target) {
      console.log(`Penggunaan: ${command} <bot|all>`)
      return
    }

    const selected = target.toLowerCase() === 'all'
      ? registry.all()
      : [registry.get(target)].filter(Boolean)
    if (!selected.length) {
      console.log('Bot tidak ditemukan atau belum login.')
      return
    }

    if (command === 'say') {
      const message = args.join(' ')
      if (!message) return console.log('Pesan kosong.')
      for (const bot of selected) if (!bot._client.ended) bot.chat(message)
      console.log(`Pesan dikirim ke ${selected.length} bot.`)
    } else if (command === 'drop') {
      for (const bot of selected) {
        if (bot._client.ended) continue
        for (const item of bot.inventory.items()) {
          try {
            await bot.toss(item.type, null, item.count)
            console.log(`[${bot.username}] Drop ${item.name} x${item.count}`)
          } catch (err) {
            console.error(`[${bot.username}] Gagal drop ${item.name}: ${err.message}`)
          }
        }
      }
    } else if (command === 'mc') {
      if (!featureConfig.macro) return console.log('Fitur macro dinonaktifkan di config/features.config.js.')
      for (const bot of selected) startMacro(bot)
    } else if (command === 'mcstop') {
      for (const bot of selected) stopMacro(bot)
    } else if (command === 'fish') {
      if (!featureConfig.autoFishing) return console.log('Auto Fishing dinonaktifkan di config/features.config.js.')
      for (const bot of selected) startFishing(bot)
    } else if (command === 'fishstop') {
      for (const bot of selected) stopFishing(bot)
    } else if (command === 'attack') {
      if (!featureConfig.autoAttack) return console.log('Auto Attack dinonaktifkan di config/features.config.js.')
      for (const bot of selected) startAttack(bot)
    } else if (command === 'attackstop') {
      for (const bot of selected) stopAttack(bot)
    } else if (command === 'autobuy') {
      if (!featureConfig.autoBuy) return console.log('Auto Buy dinonaktifkan di config/features.config.js.')
      for (const bot of selected) startAutoBuy(bot)
    } else if (command === 'autobuystop') {
      for (const bot of selected) stopAutoBuy(bot)
    } else {
      console.log('Command tidak dikenal. Ketik help.')
    }
  })
}
module.exports = { start }

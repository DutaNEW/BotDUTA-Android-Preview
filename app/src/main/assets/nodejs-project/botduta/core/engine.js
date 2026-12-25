const bots = require('../bots')
const { startBot } = require('../features/bot')
const consoleFeature = require('../features/console')
const state = require('../state')

function startApplication() {
  if (!Array.isArray(bots) || bots.length === 0) {
    throw new Error('Daftar bot di bots.js kosong atau bukan array.')
  }

  state.current = 'STARTING'
  console.log('================================')
  console.log('         BOTDUTA v2.13.0')
  console.log('================================')
  console.log(`Memuat ${bots.length} konfigurasi bot...`)

  for (const options of bots) {
    if (!options.username || !options.host) {
      console.error('[CONFIG] Setiap bot wajib memiliki username dan host.', options)
      continue
    }
    startBot(options)
  }

  consoleFeature.start()
}

module.exports = { startApplication }

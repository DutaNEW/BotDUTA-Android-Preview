const config = require('./config')
const { delay } = require('../../utils/delay')
const stateManager = require('../../core/state-manager')

function startMacro(bot) {
  if (!config.enabled) return console.log('[MACRO] Macro dinonaktifkan di config.')
  if (!bot || !bot._client || bot._client.ended) return
  if (bot.macroRunning) return console.log(`[${bot.username}] Macro sudah berjalan.`)

  bot.macroRunning = true
  stateManager.setFeature(bot.username, 'macro', true)
  console.log(`[${bot.username}] Macro dimulai.`)

  ;(async () => {
    while (bot.macroRunning && !bot._client.ended) {
      try {
        if (!bot.currentWindow) {
          const block = bot.blockAtCursor(config.cursorDistance)
          if (block && block.name === config.storageBlock) {
            console.log(`[${bot.username}] Membuka Quantum Storage.`)
            await bot.activateBlock(block)
            await delay(config.delayOpen)
            continue
          }
          await delay(500)
          continue
        }

        await bot.clickWindow(config.clickSlot, 0, 0)
        await delay(config.delayAction)
        bot.chat(config.command)
        await delay(config.delayAction)
      } catch (err) {
        console.error(`[${bot.username}] MACRO:`, err.message)
        await delay(config.delayRetry)
      }
    }
    console.log(`[${bot.username}] Macro berhenti.`)
  })()
}

function stopMacro(bot) {
  if (!bot) return
  bot.macroRunning = false
  stateManager.setFeature(bot.username, 'macro', false)
}

module.exports = { startMacro, stopMacro }

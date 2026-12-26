const stateManager = require('./state-manager')
const resumed = new WeakSet()

async function resumeFeatures(bot) {
  if (!bot || resumed.has(bot)) return
  resumed.add(bot)
  const saved = stateManager.getResumeState(bot.username)
  if (saved.manualStop) {
    console.log(`[${bot.username}] Recovery dilewati: bot sebelumnya dihentikan manual.`)
    return
  }

  // Tunggu inventory/world data tersedia setelah spawn; server menentukan posisi.
  await new Promise(resolve => setTimeout(resolve, 1500))
  if (!bot._client || bot._client.ended || !bot.entity) return

  // Auto Fishing kini diuji kembali sebagai fitur plugin. Auto Buy dan
  // Macro masih disembunyikan, jadi pemulihan otomatisnya tetap mati.
  const tasks = [
    ['attack', () => require('../features/attack').startAttack(bot)],
    ['fishing', () => require('../features/fishing').startFishing(bot)]
  ]
  const pending = tasks.filter(([key]) => saved[key])
  if (!pending.length) return
  console.log(`[${bot.username}] Recovery: memulihkan ${pending.map(([key]) => key).join(', ')}...`)
  for (const [key, start] of pending) {
    if (!bot._client || bot._client.ended) break
    try { start() } catch (err) { console.error(`[${bot.username}] Gagal memulihkan ${key}: ${err.message}`) }
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  console.log(`[${bot.username}] Recovery selesai.`)
}

module.exports = { resumeFeatures }

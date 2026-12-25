const config = require('./config')
const timers = new Map()
const attempts = new Map()

function cancelReconnect(username) {
  const timer = timers.get(username)
  if (timer) clearTimeout(timer)
  timers.delete(username)
  attempts.delete(username)
}

function reconnect(options) {
  const username = options.username
  if (timers.has(username)) return
  const attempt = (attempts.get(username) || 0) + 1
  attempts.set(username, attempt)
  const delay = Math.min(config.initialDelay * Math.pow(config.multiplier, attempt - 1), config.maxDelay)
  console.log(`[RECONNECT] ${username}: percobaan ${attempt} dalam ${delay} ms.`)
  const timer = setTimeout(() => {
    timers.delete(username)
    require('../bot').startBot(options, { reconnecting: true })
  }, delay)
  timers.set(username, timer)
}

function markStable(username) { attempts.delete(username) }
module.exports = { reconnect, cancelReconnect, markStable }

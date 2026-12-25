const fs = require('fs')
const path = require('path')

const directory = path.join(__dirname, '..', 'data', 'state')
const cache = new Map()
const FEATURE_KEYS = ['attack', 'autobuy', 'fishing', 'macro']

function fileFor(username) {
  const safe = String(username).replace(/[^a-z0-9_-]/gi, '_')
  return path.join(directory, `${safe}.json`)
}

function defaults(username) {
  return {
    version: 1,
    username,
    features: { attack: false, autobuy: false, fishing: false, macro: false },
    manualStop: false,
    updatedAt: new Date().toISOString()
  }
}

function read(username) {
  if (cache.has(username)) return cache.get(username)
  let value = defaults(username)
  try {
    const parsed = JSON.parse(fs.readFileSync(fileFor(username), 'utf8'))
    value = { ...value, ...parsed, features: { ...value.features, ...(parsed.features || {}) } }
  } catch (_) {}
  cache.set(username, value)
  return value
}

function write(username, value) {
  fs.mkdirSync(directory, { recursive: true })
  value.updatedAt = new Date().toISOString()
  const target = fileFor(username)
  const temp = `${target}.tmp`
  fs.writeFileSync(temp, JSON.stringify(value, null, 2))
  fs.renameSync(temp, target)
}

function setFeature(username, feature, enabled) {
  if (!FEATURE_KEYS.includes(feature)) return
  const data = read(username)
  data.features[feature] = Boolean(enabled)
  if (enabled) data.manualStop = false
  write(username, data)
}

function snapshotBot(bot) {
  if (!bot || !bot.username) return
  const data = read(bot.username)
  data.features = {
    attack: Boolean(bot.autoAttackRunning),
    autobuy: Boolean(bot.autoBuyRunning),
    fishing: Boolean(bot.fishingRunning),
    macro: Boolean(bot.macroRunning)
  }
  data.manualStop = false
  write(bot.username, data)
}

function restoreFeatures(username, features) {
  const data = read(username)
  data.features = { ...data.features, ...features }
  write(username, data)
}

function markManualStop(username) {
  const data = read(username)
  data.features = Object.fromEntries(FEATURE_KEYS.map(key => [key, false]))
  data.manualStop = true
  write(username, data)
}

function getResumeState(username) {
  const data = read(username)
  return { ...data.features, manualStop: Boolean(data.manualStop) }
}

function clearManualStop(username) {
  const data = read(username)
  data.manualStop = false
  write(username, data)
}

module.exports = { read, write, setFeature, snapshotBot, restoreFeatures, markManualStop, getResumeState, clearManualStop }

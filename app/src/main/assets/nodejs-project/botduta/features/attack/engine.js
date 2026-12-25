const config = require('./config')
const { delay } = require('../../utils/delay')
const stateManager = require('../../core/state-manager')

const hostileSet = new Set(config.hostileMobs.map(name => String(name).toLowerCase()))
const weaponRank = new Map(config.weaponPriority.map((name, index) => [name, index]))

function isOnline(bot) {
  return Boolean(bot && bot._client && !bot._client.ended && bot.entity)
}

function isHostile(entity) {
  if (!entity || !entity.name) return false
  return hostileSet.has(String(entity.name).toLowerCase())
}

// Mineflayer/server protocol can classify hostile mobs as type='hostile',
// while other versions/plugins expose them as type='mob'. Accept both.
function isMobEntity(entity) {
  return Boolean(entity && (entity.type === 'mob' || entity.type === 'hostile'))
}

function getNearbyEntities(bot) {
  return Object.values(bot.entities || {})
    .filter(entity => entity && entity.position && entity.id !== bot.entity.id)
    .map(entity => ({
      entity,
      distance: bot.entity.position.distanceTo(entity.position),
      hostile: isHostile(entity)
    }))
    .sort((a, b) => a.distance - b.distance)
}

function findTarget(bot) {
  const nearby = getNearbyEntities(bot)
  const candidates = nearby.filter(row =>
    isMobEntity(row.entity) && row.hostile && row.entity.isValid !== false &&
    row.distance <= config.range
  )
  return candidates.length ? candidates[0].entity : null
}

function chooseWeapon(bot) {
  const items = bot.inventory.items()
  const weapons = items
    .filter(item => weaponRank.has(item.name))
    .sort((a, b) => weaponRank.get(a.name) - weaponRank.get(b.name))
  return weapons[0] || null
}

async function equipWeapon(bot) {
  const weapon = chooseWeapon(bot)
  if (!weapon) return { ok: false, weapon: null }
  const held = bot.heldItem
  if (held && held.type === weapon.type && held.metadata === weapon.metadata) return { ok: true, weapon }
  try {
    await bot.equip(weapon, 'hand')
    return { ok: true, weapon }
  } catch (error) {
    console.warn(`[${bot.username}] Auto Attack gagal memakai ${weapon.name}: ${error.message}`)
    return { ok: false, weapon }
  }
}

function startAttack(bot) {
  if (!config.enabled) return console.log('[AUTO ATTACK] Fitur dinonaktifkan di features.config.js.')
  if (!isOnline(bot)) return console.log('[AUTO ATTACK] Bot belum online.')
  if (bot.autoAttackRunning) return console.log(`[${bot.username}] Auto Attack sudah berjalan.`)

  bot.autoAttackRunning = true
  stateManager.setFeature(bot.username, 'attack', true)
  bot.autoAttackLastHit = 0
  console.log(`[${bot.username}] Auto Attack dimulai. Target: hostile | Posisi: tetap | Rotasi: otomatis ke target.`)

  ;(async () => {
    let lastEquipWarning = ''
    while (bot.autoAttackRunning && isOnline(bot)) {
      try {
        const target = findTarget(bot)
        if (!target) {
          await delay(config.scanInterval)
          continue
        }

        const equipResult = await equipWeapon(bot)
        if (!equipResult.ok) {
          if (lastEquipWarning !== 'missing') {
            console.warn(`[${bot.username}] Auto Attack: tidak ada senjata yang cocok di inventory.`)
            lastEquipWarning = 'missing'
          }
          await delay(config.scanInterval)
          continue
        }
        lastEquipWarning = ''

        if (!bot.autoAttackRunning || !isOnline(bot)) break
        const now = Date.now()
        if (now - bot.autoAttackLastHit < config.attackCooldown) {
          await delay(Math.min(config.scanInterval, config.attackCooldown - (now - bot.autoAttackLastHit)))
          continue
        }

        const currentDistance = bot.entity.position.distanceTo(target.position)
        if (target.isValid === false || !isHostile(target) || !isMobEntity(target) || currentDistance > config.range) {
          await delay(config.scanInterval)
          continue
        }

        if (config.lookAtTarget) {
          const eyeHeight = Number.isFinite(target.height) ? target.height * 0.85 : 1.0
          await bot.lookAt(target.position.offset(0, eyeHeight, 0), true)
        }
        if (!bot.autoAttackRunning || !isOnline(bot)) break
        bot.attack(target)
        bot.autoAttackLastHit = Date.now()
      } catch (error) {
        console.error(`[${bot.username}] Auto Attack error: ${error.message}`)
        await delay(config.scanInterval)
      }
    }
    bot.autoAttackRunning = false
    console.log(`[${bot.username}] Auto Attack berhenti.`)
  })()
}

function stopAttack(bot) {
  if (!bot) return
  bot.autoAttackRunning = false
  stateManager.setFeature(bot.username, 'attack', false)
}

function getAttackStatus(bot) {
  return Boolean(bot && bot.autoAttackRunning)
}

module.exports = { startAttack, stopAttack, getAttackStatus }

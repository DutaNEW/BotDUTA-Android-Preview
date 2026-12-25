const config = require('./storage.config')

const SUPPORTED_CONTAINER_NAMES = new Set([
  'chest',
  'trapped_chest',
  'barrel'
])

function isSupportedContainer(block) {
  if (!block || typeof block.name !== 'string') return false
  return SUPPORTED_CONTAINER_NAMES.has(block.name) ||
    block.name === 'shulker_box' ||
    block.name.endsWith('_shulker_box')
}

function countTargetItems(bot) {
  return bot.inventory.items()
    .filter(item => item && item.name === config.itemName)
    .reduce((total, item) => total + (Number(item.count) || 0), 0)
}

function findNearbyContainers(bot) {
  const positions = bot.findBlocks({
    matching: block => isSupportedContainer(block),
    maxDistance: config.searchRadius,
    count: config.maxContainersToCheck || 32
  })

  if (!positions || positions.length === 0) return []

  return positions
    .map(position => ({ position, block: bot.blockAt(position) }))
    .filter(entry => isSupportedContainer(entry.block))
    .sort((a, b) => bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position))
    .map(entry => entry.block)
}

function countTargetItemsInContainer(container) {
  if (!container || typeof container.containerItems !== 'function') return null
  return container.containerItems()
    .filter(item => item && item.name === config.itemName)
    .reduce((total, item) => total + (Number(item.count) || 0), 0)
}

async function storeInContainer(bot, block, amountNeeded) {
  let container
  let stored = 0
  let containerItemCount = null

  try {
    container = await bot.openContainer(block)

    while (stored < amountNeeded) {
      const remaining = amountNeeded - stored
      const item = bot.inventory.items().find(stack => stack && stack.name === config.itemName)
      if (!item) break

      const amount = Math.min(Number(item.count) || 0, remaining)
      if (amount <= 0) break

      await container.deposit(item.type, item.metadata ?? null, amount)
      stored += amount
    }
    // Baca ulang isi container setelah deposit; hitung isi yang benar-benar ada di dalamnya.
    containerItemCount = countTargetItemsInContainer(container)
  } catch (error) {
    return { stored, containerItemCount, error }
  } finally {
    if (container) {
      try { container.close() } catch (_) {}
    }
  }

  return { stored, containerItemCount, error: null }
}

async function storeExcessItems(bot) {
  const keep = Math.max(1, Number(config.keepItemCount) || 1)
  let total = countTargetItems(bot)
  let excess = total - keep

  if (excess <= 0) {
    return { ok: true, stored: 0, remaining: total, reason: 'Tidak ada item berlebih.' }
  }

  const containers = findNearbyContainers(bot)
  if (containers.length === 0) {
    return {
      ok: false,
      stored: 0,
      remaining: total,
      reason: `Tidak ditemukan chest, trapped chest, barrel, atau shulker box dalam radius ${config.searchRadius} blok.`
    }
  }

  let storedTotal = 0
  let containerItemCountTotal = 0
  let containerCountKnown = true
  let containersRead = 0
  let lastError = null

  for (const block of containers) {
    total = countTargetItems(bot)
    excess = total - keep
    if (excess <= 0) break

    const result = await storeInContainer(bot, block, excess)
    storedTotal += result.stored
    if (result.containerItemCount === null) {
      containerCountKnown = false
    } else {
      containerItemCountTotal += result.containerItemCount
      containersRead += 1
    }
    if (result.error) lastError = result.error
  }

  const remaining = countTargetItems(bot)
  if (remaining > keep) {
    const detail = lastError ? ` Detail terakhir: ${lastError.message}` : ''
    return {
      ok: false,
      stored: storedTotal,
      containerItemCount: containerCountKnown && containersRead > 0 ? containerItemCountTotal : null,
      containersRead,
      remaining,
      reason: `Ruang penyimpanan tidak cukup atau container gagal dibuka. Item berlebih masih tersisa.${detail}`
    }
  }

  return {
    ok: true,
    stored: storedTotal,
    containerItemCount: containerCountKnown && containersRead > 0 ? containerItemCountTotal : null,
    containersRead,
    remaining,
    reason: 'Penyimpanan berhasil.'
  }
}

module.exports = {
  storeExcessItems,
  countTargetItems,
  countTargetItemsInContainer,
  findNearbyContainers,
  isSupportedContainer
}

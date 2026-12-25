// Pengaturan Auto Buy Iron Golem Spawner untuk shop HAMA UNIVERSE.
module.exports = {
  enabled: true,
  interval: 10 * 60 * 1000,
  minimumShard: 1500,
  shardCommand: '/shard',
  shopCommand: '/shardshop',
  // Slot 17 = baris kedua, kolom kesembilan (Iron Golem Spawner).
  itemSlot: 17,
  responseTimeout: 8000,
  windowTimeout: 10000,
  afterCommandDelay: 500,
  afterPurchaseDelay: 1200,
  verificationDelay: 700,
  maxPurchasesPerCycle: 100
}

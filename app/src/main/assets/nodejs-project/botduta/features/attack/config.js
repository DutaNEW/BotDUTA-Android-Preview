// Pengaturan Auto Attack untuk mob farm.
module.exports = {
  enabled: true,
  range: 3.2,
  // Tidak ada batas sudut: bot boleh memutar pandangan ke mob dari arah mana pun.
  scanInterval: 250,
  attackCooldown: 650,
  lookAtTarget: true,
  // Prioritas senjata: tier tinggi lebih dahulu. Trident ikut dipilih jika tersedia.
  weaponPriority: [
    'netherite_sword', 'diamond_sword', 'iron_sword', 'stone_sword', 'golden_sword', 'wooden_sword',
    'netherite_axe', 'diamond_axe', 'iron_axe', 'stone_axe', 'golden_axe', 'wooden_axe',
    'trident'
  ],
  // Daftar mob hostile vanilla. Pemain, hewan, villager, dan mob pasif tidak pernah menjadi target.
  hostileMobs: [
    'zombie', 'zombie_villager', 'husk', 'drowned', 'skeleton', 'stray', 'bogged', 'wither_skeleton',
    'creeper', 'spider', 'cave_spider', 'witch', 'slime', 'magma_cube',
    'enderman', 'silverfish', 'endermite', 'phantom', 'blaze', 'ghast',
    'guardian', 'elder_guardian', 'shulker', 'vindicator', 'evoker', 'pillager',
    'ravager', 'vex', 'hoglin', 'zoglin', 'piglin_brute', 'warden', 'breeze'
  ]
}

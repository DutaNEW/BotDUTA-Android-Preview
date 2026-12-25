'use strict'
const fs = require('fs')
const assert = require('assert')
const lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'))
const installedLock = JSON.parse(fs.readFileSync('node_modules/.package-lock.json', 'utf8'))
const expected = {
  'node_modules/mineflayer': 'ad4af12611fd55309bb387b2b416212bffb0eddf',
  'node_modules/minecraft-protocol': '3473413d32ee09af55aa77579000391be3bb9753',
  'node_modules/prismarine-chunk': 'a96fd7050163b5ae3cbce240deab453a03cd3bc2',
  'node_modules/prismarine-physics': '1667e81126f6bc372510b8a60d429948c7cdfe4e'
}
for (const [key, commit] of Object.entries(expected)) {
  const entry = lock.packages && lock.packages[key]
  assert(entry, `Missing locked package ${key}`)
  assert(String(entry.resolved || '').includes(commit), `${key} is not pinned to ${commit}; got ${entry.resolved}`)
  assert(String(installedLock.packages?.[key]?.resolved || '').includes(commit), `${key} installed tree does not match the pinned commit`)
  assert(fs.existsSync(`${key}/package.json`), `Installed package missing: ${key}`)
}
const manifest = JSON.parse(fs.readFileSync('runtime-manifest.json', 'utf8'))
assert(manifest.pins['minecraft-data'] === '312f3cada17a7d9e2e1a1834fe26f17296163096', 'minecraft-data source pin mismatch')
const data = require('minecraft-data')('26.3')
assert(data && Number(data.version.version) === 777, 'Minecraft 26.3 protocol 777 is not loaded')
console.log('[PINNED-DEPENDENCIES] exact Git commits and Minecraft 26.3 protocol 777 verified')

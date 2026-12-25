'use strict'

const assert = require('assert')

const nodeMajor = Number(process.versions.node.split('.')[0])
assert.strictEqual(nodeMajor, 24, `Node.js 24 is required by the Android runtime; got ${process.version}`)
const fs = require('fs')
const path = require('path')

const mineflayer = require('mineflayer')
const protocol = require('minecraft-protocol')
const minecraftData = require('minecraft-data')
const data = minecraftData('26.3')

assert.strictEqual(typeof mineflayer.createBot, 'function', 'Mineflayer createBot API is unavailable')
assert.strictEqual(typeof protocol.ping, 'function', 'minecraft-protocol ping API is unavailable')
assert.strictEqual(typeof protocol.createSerializer, 'function', 'minecraft-protocol serializer API is unavailable')
assert.ok(data, 'minecraft-data does not contain Minecraft 26.3')
assert.ok(data.version, 'minecraft-data 26.3 version metadata is missing')
assert.strictEqual(Number(data.version.version), 777, 'Minecraft 26.3 protocol must be 777')
assert.strictEqual(String(data.version.minecraftVersion), '26.3', 'Minecraft data must identify 26.3')
const serializer = protocol.createSerializer({ state: 'handshaking', isServer: false, version: '26.3' })
assert.ok(serializer && serializer.proto, 'minecraft-protocol could not create a 26.3 serializer')
assert.strictEqual(Number(data.version.version), 777, 'Runtime must resolve protocol 777 for Minecraft 26.3')

const protocolPath = require.resolve('minecraft-protocol')
const dataPath = require.resolve('minecraft-data')
const report = {
  node: process.version,
  nodeMobile: process.versions.mobile || null,
  nodeModulesAbi: process.versions.modules,
  mineflayer: require('mineflayer/package.json').version,
  protocol: require('minecraft-protocol/package.json').version,
  protocolPath,
  minecraftData: require('minecraft-data/package.json').version,
  dataPath,
  minecraft: data.version.minecraftVersion,
  protocolVersion: data.version.version,
  majorVersion: data.version.majorVersion,
  has26_3DataDirectory: fs.existsSync(path.join(path.dirname(dataPath), 'minecraft-data', 'data', 'pc', '26.3')) || fs.existsSync(path.join(path.dirname(dataPath), 'data', 'pc', '26.3'))
}
console.log('[MC263-COMPATIBILITY]', JSON.stringify(report, null, 2))

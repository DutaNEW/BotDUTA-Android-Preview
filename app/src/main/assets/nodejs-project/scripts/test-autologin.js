// Uji mock engine AutoLogin (tanpa server Minecraft).
//
// Cara menjalankan (dari folder nodejs-project):
//   node scripts/test-autologin.js
//
// Script ini menyuntikkan config uji lewat require cache sebelum engine
// dimuat, lalu menjalankan skenario probe aktif, deteksi pasif, buffer
// pra-spawn, dan pemantau susulan terhadap bot tiruan (EventEmitter).
// Kegagalan skenario mana pun membuat proses keluar dengan kode 1.
'use strict'

const assert = require('assert')
const { EventEmitter } = require('events')

const configPath = require.resolve('../botduta/features/autologin/config')
require.cache[configPath] = {
  id: configPath,
  filename: configPath,
  loaded: true,
  exports: {
    promptDetectionTimeout: 1000,
    responseTimeout: 1000,
    moveDelay: 10,
    loadDelay: 10,
    randomMoveDelay: 0,
    probeDelayMs: 10,
    probeReplyTimeoutMs: 250,
    probeMaxAttempts: 3,
    registerCommand: '/register {password}',
    loginCommand: '/login {password}',
    // Pola config sengaja sempit: membuktikan fallback engine tetap bekerja.
    registerPromptPatterns: ['pola-khusus-tidak-cocok'],
    loginPromptPatterns: ['pola-khusus-tidak-cocok'],
    successPatterns: ['pola-sukses-khusus-tidak-cocok']
  }
}
const engine = require('../botduta/features/autologin/engine')

function mockBot(username) {
  const bot = new EventEmitter()
  bot.username = username
  bot._client = new EventEmitter()
  bot._client.ended = false
  bot.chats = []
  bot.chat = message => bot.chats.push(message)
  bot._botDutaEarlyTexts = []
  return bot
}

const base = {
  username: 'MasMinyok',
  password: 'rahasia',
  registerPassword: 'rahasia',
  targetServer: '/server anarchy'
}
const tick = () => new Promise(resolve => setImmediate(resolve))
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const nbtText = text => ({
  type: 'compound',
  value: {
    text: { type: 'string', value: '' },
    extra: { type: 'list', value: [{ type: 'compound', value: { text: { type: 'string', value: text } } }] }
  }
})

async function main() {
  // -- Unit: penghitung placeholder Usage -----------------------------------
  assert.strictEqual(engine.countUsagePlaceholders(' <password> <password>'), 2)
  assert.strictEqual(engine.countUsagePlaceholders(' <password>'), 1)
  assert.strictEqual(engine.countUsagePlaceholders(' [password]'), 1)
  assert.strictEqual(engine.countUsagePlaceholders(' <password> <konfirmasi>'), 2)
  assert.strictEqual(engine.countUsagePlaceholders(' password password'), 2)
  assert.strictEqual(engine.countUsagePlaceholders(''), 0)
  assert.strictEqual(engine.usageInfo('usage: /register <password> <password>', '/register').count, 2)
  assert.strictEqual(engine.usageInfo('halo semua', '/register'), null)
  console.log('PASS unit countUsagePlaceholders/usageInfo')

  // -- P1: probe -> already registered -> LOGIN -> sukses via title NBT -----
  const b1 = mockBot('MasMinyok')
  const p1 = engine.runJoinSequence(b1, base)
  await wait(30)
  assert.deepStrictEqual(b1.chats, ['/register'])
  b1.emit('messagestr', 'You are already registered!')
  await tick()
  assert.deepStrictEqual(b1.chats, ['/register', '/login rahasia'])
  b1._client.emit('set_title_text', { text: nbtText('Logged in successfully') })
  await p1
  assert.deepStrictEqual(b1.chats, ['/register', '/login rahasia', '/server anarchy'])
  console.log('PASS P1 probe already-registered -> LOGIN -> title NBT sukses')

  // -- P2: probe -> Usage dua password -> REGISTER dua kali ------------------
  const b2 = mockBot('MasMinyok')
  const p2 = engine.runJoinSequence(b2, base)
  await wait(30)
  b2.emit('messagestr', 'Usage: /register <password> <password>')
  await tick()
  assert.deepStrictEqual(b2.chats, ['/register', '/register rahasia rahasia'])
  b2.emit('messagestr', 'You have successfully registered!')
  await p2
  assert.ok(b2.chats.includes('/server anarchy'))
  console.log('PASS P2 probe Usage 2 placeholder -> REGISTER 2 password')

  // -- P3: probe -> Usage satu password (format berawalan [»]) ---------------
  const b3 = mockBot('MasMinyok')
  const p3 = engine.runJoinSequence(b3, base)
  await wait(30)
  b3.emit('messagestr', '[»] Usage: /register <password>')
  await tick()
  assert.deepStrictEqual(b3.chats, ['/register', '/register rahasia'])
  b3.emit('messagestr', 'Berhasil terdaftar')
  await p3
  console.log('PASS P3 probe Usage 1 placeholder -> REGISTER 1 password')

  // -- P4: Usage tanpa placeholder -> cadangan template profil (2x) ----------
  const b4 = mockBot('MasMinyok')
  const p4 = engine.runJoinSequence(b4, { ...base, registerCommand: '/register {password} {password}' })
  await wait(30)
  b4.emit('messagestr', 'Usage: /register')
  await tick()
  assert.deepStrictEqual(b4.chats, ['/register', '/register rahasia rahasia'])
  b4.emit('messagestr', 'Registration successful')
  await p4
  console.log('PASS P4 Usage kosong -> template 2 password')

  // -- P5: Usage lagi saat registering -> retry dengan jumlah naik -----------
  const b5 = mockBot('MasMinyok')
  const p5 = engine.runJoinSequence(b5, base)
  await wait(30)
  b5.emit('messagestr', 'Usage: /register')
  await tick()
  assert.deepStrictEqual(b5.chats, ['/register', '/register rahasia'])
  b5.emit('messagestr', 'Usage: /register <password> <password>')
  await tick()
  assert.deepStrictEqual(b5.chats, ['/register', '/register rahasia', '/register rahasia rahasia'])
  b5.emit('messagestr', 'You are now registered!')
  await p5
  console.log('PASS P5 Usage berulang -> retry 2 password')

  // -- P6: password salah -> berhenti tanpa mengirim target ------------------
  const b6 = mockBot('MasMinyok')
  const p6 = engine.runJoinSequence(b6, base)
  await wait(30)
  b6.emit('messagestr', 'You are already registered!')
  await tick()
  b6.emit('messagestr', 'Wrong password!')
  await p6
  assert.deepStrictEqual(b6.chats, ['/register', '/login rahasia'])
  console.log('PASS P6 wrong password -> berhenti tanpa /server')

  // -- P7: prompt pasif dari buffer mendahului probe -------------------------
  const b7 = mockBot('MasMinyok')
  b7._botDutaEarlyTexts = [{ text: 'LOGIN', source: 'title-awal' }]
  const p7 = engine.runJoinSequence(b7, base)
  await tick()
  assert.deepStrictEqual(b7.chats, ['/login rahasia'])
  b7.emit('messagestr', 'Berhasil login')
  await p7
  await wait(30)
  assert.ok(!b7.chats.includes('/register'), 'probe seharusnya tidak terkirim')
  console.log('PASS P7 pasif dari buffer mendahului probe')

  // -- P8: probe tanpa balasan 3x, lalu deteksi pasif tetap jalan ------------
  const b8 = mockBot('MasMinyok')
  const p8 = engine.runJoinSequence(b8, base)
  await wait(900)
  assert.deepStrictEqual(b8.chats, ['/register', '/register', '/register'])
  b8.emit('messagestr', 'Silakan login dengan password Anda')
  await tick()
  assert.strictEqual(b8.chats[3], '/login rahasia')
  b8.emit('messagestr', 'Login sukses')
  await p8
  console.log('PASS P8 probe 3x tanpa balasan -> pasif lanjut')

  // -- P9: prompt boss_bar sinkron -> pasif ----------------------------------
  const b9 = mockBot('MasMinyok')
  const p9 = engine.runJoinSequence(b9, base)
  b9._client.emit('packet', { name: { text: 'Silakan login dengan password Anda' } }, { name: 'boss_bar' })
  assert.deepStrictEqual(b9.chats, ['/login rahasia'])
  b9.emit('messagestr', 'Berhasil login')
  await p9
  console.log('PASS P9 pasif boss_bar')

  // -- P10: welcome terbelah antar-pesan (buffer) -> REGISTER pasif ----------
  const b10 = mockBot('MasMinyok')
  b10._botDutaEarlyTexts = [
    { text: 'Welcome\nMasMinyok', source: 'chat-awal' },
    { text: 'to the server!', source: 'chat-awal' }
  ]
  const p10 = engine.runJoinSequence(b10, base)
  assert.deepStrictEqual(b10.chats, ['/register rahasia'])
  b10.emit('messagestr', 'You are now registered!')
  await p10
  console.log('PASS P10 welcome split pasif')

  // -- P11: helper buffer bersama ---------------------------------------------
  const b11 = mockBot('MasMinyok')
  engine.attachEarlyTextBuffer(b11)
  b11.emit('messagestr', 'halo dunia')
  b11._client.emit('set_title_text', { text: { text: 'LOGIN' } })
  b11._client.emit('packet', { name: { text: 'Silakan login' } }, { name: 'boss_bar' })
  const buffered = b11._botDutaEarlyTexts.map(entry => entry.text)
  assert.ok(buffered.length >= 3)
  assert.ok(buffered.some(text => text.includes('LOGIN')))
  assert.ok(buffered.some(text => text.includes('Silakan login')))
  const bufferedCount = b11._botDutaEarlyTexts.length
  b11._botDutaSpawned = true
  b11.emit('messagestr', 'sesudah spawn')
  assert.strictEqual(b11._botDutaEarlyTexts.length, bufferedCount)
  console.log('PASS P11 attachEarlyTextBuffer')

  // -- P12: pemantau susulan + retry Usage ------------------------------------
  const b12 = mockBot('MasMinyok')
  engine.installLateAuthWatcher(b12, base)
  b12.emit('messagestr', 'Silakan register dengan password Anda')
  await tick()
  assert.deepStrictEqual(b12.chats, ['/register rahasia'])
  b12.emit('messagestr', 'Usage: /register <password> <password>')
  await tick()
  assert.deepStrictEqual(b12.chats, ['/register rahasia', '/register rahasia rahasia'])
  b12.emit('messagestr', 'You are now registered!')
  await wait(60)
  assert.ok(b12.chats.includes('/server anarchy'))
  console.log('PASS P12 watcher Usage retry -> target dikirim ulang')

  // -- P13: register ditolak server -> berhenti dengan alasan jelas ----------
  const b13 = mockBot('MasMinyok')
  const p13 = engine.runJoinSequence(b13, base)
  await wait(30)
  b13.emit('messagestr', 'Usage: /register <password>')
  await tick()
  b13.emit('messagestr', 'Password terlalu pendek, minimal 8 karakter')
  await p13
  assert.deepStrictEqual(b13.chats, ['/register', '/register rahasia'])
  console.log('PASS P13 register error -> berhenti')

  // -- P14: balasan probe "already logged" -> sukses tanpa LOGIN, lanjut target --
  const b14 = mockBot('MasMinyok')
  const p14 = engine.runJoinSequence(b14, base)
  await wait(30)
  assert.deepStrictEqual(b14.chats, ['/register'])
  b14.emit('messagestr', 'You are already logged! No need to use /login.')
  await p14
  assert.deepStrictEqual(b14.chats, ['/register', '/server anarchy'])
  console.log('PASS P14 probe already-logged -> tanpa LOGIN, lanjut target')

  // -- P15: LOGIN -> title pendek "Logged in!" -> sukses --------------------
  const b15 = mockBot('MasMinyok')
  const p15 = engine.runJoinSequence(b15, base)
  await wait(30)
  b15.emit('messagestr', 'You are already registered!')
  await tick()
  assert.deepStrictEqual(b15.chats, ['/register', '/login rahasia'])
  b15.emit('messagestr', 'Logged in!')
  await p15
  assert.deepStrictEqual(b15.chats, ['/register', '/login rahasia', '/server anarchy'])
  console.log('PASS P15 LOGIN -> Logged in! -> lanjut target')

  console.log('\nALL PASS')
}

main().catch(err => {
  console.error('FAIL', err)
  process.exit(1)
})

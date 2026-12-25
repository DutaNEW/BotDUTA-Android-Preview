function cleanText(text = '') {
  return String(text).replace(/§[0-9a-fklmnor]/gi, '').replace(/[\x00-\x1F\x7F]/g, '').trim().slice(0, 3000)
}
module.exports = { cleanText }

const config = require('./config')
const { cleanText } = require('../../utils/cleaner')
const appConfig = require('../../config/app.config')

function findImportantChat(message) {
  if (!config.enabled) return false
  const text = cleanText(message).toLowerCase()
  return (appConfig.importantChatKeywords || []).some(word => text.includes(String(word).toLowerCase()))
}
module.exports = { findImportantChat }

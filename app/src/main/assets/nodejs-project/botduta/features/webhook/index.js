const appConfig = require('../../config/app.config')
const config = require('./config')
const featureConfig = require('../../config/features.config')
const { cleanText } = require('../../utils/cleaner')

async function sendWebhook(title, description, color = config.defaultColor) {
  const url = appConfig.webhookUrl
  if (!config.enabled || !featureConfig.discordWebhook || !url || url.includes('GANTI_SAMA')) return
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ embeds: [{
        title,
        description: cleanText(description),
        color,
        timestamp: new Date().toISOString()
      }] })
    })
    if (!response.ok) console.warn(`[WEBHOOK] HTTP ${response.status}`)
  } catch (err) {
    console.warn('[WEBHOOK]', err.message)
  }
}
module.exports = { sendWebhook }

function log(level, message) {
  console.log(`[${new Date().toLocaleTimeString()}] [${String(level).toUpperCase()}] ${message}`)
}
module.exports = { log }

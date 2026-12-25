const fs = require('fs')
const path = require('path')
const root = path.resolve(__dirname, '..')
let failed = false
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory() && entry.name !== 'node_modules') walk(full)
    else if (entry.isFile() && full.endsWith('.js')) {
      try { new Function(fs.readFileSync(full, 'utf8')) }
      catch (err) { failed = true; console.error('Syntax error:', path.relative(root, full), err.message) }
    }
  }
}
walk(root)
if (failed) process.exit(1)
console.log('Syntax check passed.')

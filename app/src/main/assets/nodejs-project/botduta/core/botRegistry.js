// Registry runtime: menyimpan instance bot aktif untuk console dan fitur lain.
const activeBots = new Map()

function add(bot) { activeBots.set(bot.username, bot) }
function remove(username) { activeBots.delete(username) }
function get(username) { return activeBots.get(username) }
function all() { return [...activeBots.values()] }

module.exports = { add, remove, get, all }

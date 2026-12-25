const engine = require('./engine')
module.exports = {
  startAttack: engine.startAttack,
  stopAttack: engine.stopAttack,
  getAttackStatus: engine.getAttackStatus
}

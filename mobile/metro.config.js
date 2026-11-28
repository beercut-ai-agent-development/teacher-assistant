// Metro with the default Expo config, minus the local scratch folder (`.tmp/`: the dev database,
// screenshots, logs), so writing there does not trigger a Fast Refresh of the app.
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
const tmp = new RegExp(`${__dirname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/\\.tmp/.*`)
const existing = config.resolver.blockList
config.resolver.blockList = existing ? [].concat(existing, tmp) : tmp

module.exports = config

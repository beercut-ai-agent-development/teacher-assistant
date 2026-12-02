// The splash is the first screen of a cold start: it takes the paper of the scheme the app opens in,
// so the first screen of the app follows it without a flash, in light mode and in dark.
import { palettes } from './tokens'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const appJson = require('../../app.json') as { expo: { plugins: (string | [string, Record<string, unknown>])[] } }

function splashOptions() {
  const entry = appJson.expo.plugins.find(plugin => Array.isArray(plugin) && plugin[0] === 'expo-splash-screen')
  return (entry as [string, { backgroundColor?: string; dark?: { backgroundColor?: string } }])[1]
}

it('the splash is the light paper in light mode', () => {
  expect(splashOptions().backgroundColor?.toUpperCase()).toBe(palettes.light.paper.toUpperCase())
})

it('the splash is the dark paper in dark mode', () => {
  expect(splashOptions().dark?.backgroundColor?.toUpperCase()).toBe(palettes.dark.paper.toUpperCase())
})

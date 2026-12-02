// The tokens of the current colour scheme. The scheme follows the system
// (`userInterfaceStyle: "automatic"`); nothing in the app overrides it.
import { useColorScheme } from 'react-native'

import { themeFor, type Theme } from './tokens'

const LIGHT = themeFor('light')
const DARK = themeFor('dark')

export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? DARK : LIGHT
}

export * from './tokens'

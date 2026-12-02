// The navigation containers' colours and fonts, from the app theme, so headers, tab bars and
// screen backgrounds are paper and ink instead of the library's white and blue.
import { DarkTheme, DefaultTheme, type Theme as NavigationTheme } from 'expo-router'

import type { Theme } from '@/theme'

export function navigationTheme(theme: Theme): NavigationTheme {
  const base = theme.scheme === 'dark' ? DarkTheme : DefaultTheme
  return {
    ...base,
    dark: theme.scheme === 'dark',
    colors: {
      ...base.colors,
      primary: theme.colors.blue,
      background: theme.colors.paper,
      card: theme.colors.paper,
      text: theme.colors.ink,
      border: theme.colors.hairline,
      notification: theme.colors.redPen,
    },
    fonts: {
      regular: { fontFamily: theme.fonts.ui, fontWeight: 'normal' },
      medium: { fontFamily: theme.fonts.uiMedium, fontWeight: 'normal' },
      bold: { fontFamily: theme.fonts.uiSemiBold, fontWeight: 'normal' },
      heavy: { fontFamily: theme.fonts.uiSemiBold, fontWeight: 'normal' },
    },
  }
}

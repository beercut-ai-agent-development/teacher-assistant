// The root: providers, the splash held until the stored token has been read, and the two guarded
// branches — the sign-in screen without a token; with one, the tabs and the drafts' stack, which is
// pushed over the tabs. So a draft opened from any tab (the chat's cards, a publication, «Ещё» →
// «Черновики») has «Назад» and the swipe back to where it was opened, and leaving it is a removal
// that waits for a save in flight. A sign-out anywhere (a 401 included) flips the guard and the
// router shows the sign-in screen.
import { QueryClientProvider } from '@tanstack/react-query'
import { SplashScreen, Stack, ThemeProvider } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import * as SystemUI from 'expo-system-ui'
import { useEffect, useState } from 'react'
import { KeyboardProvider } from 'react-native-keyboard-controller'
import { SafeAreaProvider } from 'react-native-safe-area-context'

import { createQueryClient, wireQueryToNative } from '@/api/query-client'
import { navigationTheme } from '@/navigation/theme'
import { SessionProvider, useSession } from '@/session'
import { useTheme } from '@/theme'

// A link straight to a draft opens it over the tabs too, not as the only screen with no way out.
export const unstable_settings = { anchor: '(app)' }

void SplashScreen.preventAutoHideAsync()
wireQueryToNative()

function RootNavigator() {
  const { token, isRestoring } = useSession()
  const theme = useTheme()
  const [isBackgroundSet, setIsBackgroundSet] = useState(false)

  // The root view behind the screens shows for a few frames between the splash and the first screen.
  // Left alone, expo-system-ui paints it black in dark mode (white in light), so it is the scheme's
  // paper, set before the splash goes and again when the scheme changes. A failed call still lets
  // the splash go.
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(theme.colors.paper)
      .catch(() => undefined)
      .then(() => setIsBackgroundSet(true))
  }, [theme.colors.paper])

  useEffect(() => {
    if (!isRestoring && isBackgroundSet) SplashScreen.hide()
  }, [isRestoring, isBackgroundSet])

  if (isRestoring) return null

  return (
    <ThemeProvider value={navigationTheme(theme)}>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.colors.paper } }}>
        <Stack.Protected guard={!!token}>
          <Stack.Screen name="(app)" />
          <Stack.Screen name="drafts" />
        </Stack.Protected>
        <Stack.Protected guard={!token}>
          <Stack.Screen name="sign-in" />
        </Stack.Protected>
      </Stack>
    </ThemeProvider>
  )
}

export default function RootLayout() {
  const [queryClient] = useState(createQueryClient)
  return (
    <SafeAreaProvider>
      <KeyboardProvider>
        <QueryClientProvider client={queryClient}>
          <SessionProvider>
            <RootNavigator />
          </SessionProvider>
        </QueryClientProvider>
      </KeyboardProvider>
    </SafeAreaProvider>
  )
}

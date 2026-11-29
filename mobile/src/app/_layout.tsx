// The root: providers, the splash held until the stored token has been read, and the two guarded
// branches — the sign-in screen without a token, the tabs with one. A sign-out anywhere (a 401
// included) flips the guard and the router shows the sign-in screen.
import { QueryClientProvider } from '@tanstack/react-query'
import { SplashScreen, Stack, ThemeProvider } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useState } from 'react'
import { KeyboardProvider } from 'react-native-keyboard-controller'
import { SafeAreaProvider } from 'react-native-safe-area-context'

import { createQueryClient, wireQueryToNative } from '@/api/query-client'
import { navigationTheme } from '@/navigation/theme'
import { SessionProvider, useSession } from '@/session'
import { useTheme } from '@/theme'

void SplashScreen.preventAutoHideAsync()
wireQueryToNative()

function RootNavigator() {
  const { token, isRestoring } = useSession()
  const theme = useTheme()

  useEffect(() => {
    if (!isRestoring) SplashScreen.hide()
  }, [isRestoring])

  if (isRestoring) return null

  return (
    <ThemeProvider value={navigationTheme(theme)}>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.colors.paper } }}>
        <Stack.Protected guard={!!token}>
          <Stack.Screen name="(app)" />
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

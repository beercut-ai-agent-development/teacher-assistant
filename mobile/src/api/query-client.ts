// TanStack Query for React Native: the app's focus follows AppState and its online state follows
// expo-network, so queries refetch when the app comes back and pause without a network.
import { focusManager, onlineManager, QueryClient } from '@tanstack/react-query'
import * as Network from 'expo-network'
import { AppState, Platform, type AppStateStatus } from 'react-native'

import { ApiError } from './errors'

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // An answer the server explained with a code (503 source_unavailable included) is shown
        // at once; only a dropped connection or an unreadable answer is tried once more.
        retry: (count, error) => !(error instanceof ApiError && error.isFromServer) && count < 1,
      },
      mutations: { retry: false },
    },
  })
}

let wired = false

/** Connects focus and online state once per process; returns nothing to undo (they live as long as the app). */
export function wireQueryToNative() {
  if (wired || Platform.OS === 'web') return
  wired = true

  focusManager.setEventListener(handleFocus => {
    const subscription = AppState.addEventListener('change', (status: AppStateStatus) => {
      handleFocus(status === 'active')
    })
    return () => subscription.remove()
  })

  onlineManager.setEventListener(setOnline => {
    let active = true
    Network.getNetworkStateAsync()
      .then(state => {
        if (active) setOnline(state.isConnected !== false)
      })
      .catch(() => {
        // Unknown state: leave the manager's default (online).
      })
    const subscription = Network.addNetworkStateListener(state => {
      setOnline(state.isConnected !== false)
    })
    return () => {
      active = false
      subscription.remove()
    }
  })
}

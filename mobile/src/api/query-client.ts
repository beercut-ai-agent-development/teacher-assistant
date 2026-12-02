// TanStack Query for React Native: the app's focus follows AppState and its online state follows
// expo-network, so queries refetch when the app comes back and pause without a network.
import { focusManager, isCancelledError, onlineManager, QueryClient, type Query } from '@tanstack/react-query'
import * as Network from 'expo-network'
import { AppState, Platform, type AppStateStatus } from 'react-native'

import { ApiError } from './errors'
import { chatKeys } from './queries/chat'

export function createQueryClient(): QueryClient {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        // An answer the server explained with a code (503 source_unavailable included) is shown
        // at once; only a dropped connection or an unreadable answer is tried once more.
        retry: (count, error) => !(error instanceof ApiError && error.isFromServer) && count < 1,
      },
      mutations: { retry: false },
    },
  })
  // The replies of this session exist only here: a turn writes them, nothing can read them again
  // (the stored history has their text only). A reply that lands after the teacher left its
  // conversation has no observer, so the default 5 minutes would drop its cards; they are kept
  // until sign-out removes them.
  queryClient.setQueryDefaults(chatKeys.lives, { gcTime: Infinity, staleTime: Infinity })
  keepFailedReadsWhileReadAgain(queryClient)
  return queryClient
}

/**
 * A read that failed with nothing to show stays failed while it is read again, until a read
 * succeeds; one that fails again replaces the error. TanStack Query 5 puts such a query back to
 * `pending` at the start of every new read (the return to the app, the minute's poll, an
 * invalidation after a turn, «Повторить»), so the error, and the line VoiceOver was told, would
 * vanish for the length of the read and come back. The read in flight still shows (`isFetching`:
 * «Повторить» is busy meanwhile). `setState` is the query's own way to restore a state; a cancelled
 * read reverts to the error by itself.
 */
function keepFailedReadsWhileReadAgain(queryClient: QueryClient) {
  const failures = new WeakMap<Query, unknown>()
  queryClient.getQueryCache().subscribe(event => {
    if (event.type !== 'updated') return
    const { query, action } = event
    if (action.type === 'error' && !isCancelledError(action.error)) failures.set(query, action.error)
    else if (action.type === 'success') failures.delete(query)
    // A reset (or any state set from outside) that leaves no error: the next read is a first one.
    else if (action.type === 'setState' && query.state.status !== 'error') failures.delete(query)
    else if (action.type === 'fetch' && query.state.status === 'pending' && failures.has(query)) {
      query.setState({ status: 'error', error: failures.get(query) })
    }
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

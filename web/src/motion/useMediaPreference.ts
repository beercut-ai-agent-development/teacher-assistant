import { useMemo, useSyncExternalStore } from 'react'

function subscribe(query: string) {
  return (onChange: () => void) => {
    const list = window.matchMedia(query)
    list.addEventListener('change', onChange)
    return () => list.removeEventListener('change', onChange)
  }
}

/**
 * Whether a media query matches, correct from the first render. Unlike a hook that starts at
 * false, it never mounts something for one frame that the user asked not to see.
 */
export function useMediaPreference(query: string): boolean {
  const onSubscribe = useMemo(() => subscribe(query), [query])
  return useSyncExternalStore(
    onSubscribe,
    () => window.matchMedia(query).matches,
    () => false,
  )
}

export function usePrefersReducedMotion(): boolean {
  return useMediaPreference('(prefers-reduced-motion: reduce)')
}

/** Below this width the navigation is a drawer and dense rows fold into one column. */
export const PHONE_QUERY = '(max-width: 640px)'

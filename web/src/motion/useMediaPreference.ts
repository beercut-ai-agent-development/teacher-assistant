import { useMemo, useSyncExternalStore } from 'react'
import { DEFAULT_WIDTH_BREAKPOINTS } from '@astryxdesign/core/theme'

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

// Width tiers come from Astryx (the «Кафедра» theme keeps its default widthBreakpoints), so the
// app's own layout switches happen exactly where AppShell switches.

/** The AppShell `mobileNav.breakpoint`: below it the navigation is a drawer (the Design's 640 px). */
export const PHONE_BREAKPOINT = 'sm' as const

/** Below 640 px: phone layout, compact top bar. */
export const PHONE_QUERY = `(width < ${DEFAULT_WIDTH_BREAKPOINTS[PHONE_BREAKPOINT]}px)`

/** Below 1024 px: the content column beside the navigation is too narrow for wide tables. */
export const NARROW_QUERY = `(width < ${DEFAULT_WIDTH_BREAKPOINTS.lg}px)`

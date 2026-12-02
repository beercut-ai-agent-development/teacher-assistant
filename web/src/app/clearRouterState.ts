// Clearing one-shot router state (a work to attach, the wish to focus the composer) once the page
// has used it. The address a page rendered can lag behind the router: React renders a navigation in
// a transition, and a query that settles in between renders the page at the old address. A replace
// made from that render would send the teacher back to where they just left, so it is made only
// while the router is still at the location the page read; the path itself is never changed.
// The replace carries `cleared`, so a page can tell its own housekeeping from a visit.
import { useCallback, useContext } from 'react'
import { UNSAFE_DataRouterContext, useNavigate, type Location } from 'react-router'

const CLEARED = { cleared: true } as const

/** True for the state a clearing replace leaves behind. */
export function isClearedState(state: unknown): boolean {
  return Boolean(state && typeof state === 'object' && (state as { cleared?: unknown }).cleared === true)
}

/** Returns `clear(location)`: drops that location's state, if the router is still there. */
export function useClearRouterState() {
  // The data router itself is the only place that knows where navigation is now, ahead of React.
  const router = useContext(UNSAFE_DataRouterContext)?.router
  const navigate = useNavigate()
  return useCallback(
    (read: Location) => {
      const now = router?.state.location
      if (now && now.key !== read.key) return
      void navigate({ pathname: read.pathname, search: read.search, hash: read.hash }, { replace: true, state: CLEARED })
    },
    [router, navigate],
  )
}

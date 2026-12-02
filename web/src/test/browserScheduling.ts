// Browser-like scheduling for the few tests that depend on it. Testing Library wraps each event in
// a synchronous `act`, which flushes every React update into a commit before the next microtask; a
// browser does not, so the router's navigation (microtasks) can finish before React commits. Inside
// `withBrowserScheduling` the act environment is off and events are native clicks: React and the
// router run in the order a browser gives them.
import { vi } from 'vitest'

/** Runs `steps` with React's act environment off, then restores it. */
export async function withBrowserScheduling(steps: () => Promise<void>) {
  const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  const before = scope.IS_REACT_ACT_ENVIRONMENT
  scope.IS_REACT_ACT_ENVIRONMENT = false
  try {
    await steps()
  } finally {
    scope.IS_REACT_ACT_ENVIRONMENT = before
  }
}

/** A click as the browser delivers it: no `act` around it. */
export function nativeClick(element: HTMLElement) {
  element.click()
}

/** Collects what React and the router report through `console.error` during the test. */
export function collectConsoleErrors() {
  const errors: string[] = []
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    errors.push(args.map(arg => (arg instanceof Error ? arg.message : String(arg))).join(' '))
  })
  return errors
}

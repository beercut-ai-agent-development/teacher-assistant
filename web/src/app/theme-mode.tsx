// The theme choice of the top bar: follow the system, or force light or dark. Kept in
// localStorage because it is a preference of the device, not of the session.
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import { useMediaPreference } from '../motion/useMediaPreference'

export type ThemeMode = 'system' | 'light' | 'dark'

const MODE_KEY = 'kafedra.theme-mode'

interface ThemeModeValue {
  mode: ThemeMode
  /** The appearance actually shown once `system` is resolved. */
  appearance: 'light' | 'dark'
  setMode: (mode: ThemeMode) => void
}

const ThemeModeContext = createContext<ThemeModeValue | null>(null)

function readMode(): ThemeMode {
  try {
    const stored = localStorage.getItem(MODE_KEY)
    return stored === 'light' || stored === 'dark' ? stored : 'system'
  } catch {
    return 'system'
  }
}

export function ThemeModeProvider({ children }: { children: (mode: ThemeMode) => ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(readMode)
  const systemDark = useMediaPreference('(prefers-color-scheme: dark)')
  const appearance = mode === 'system' ? (systemDark ? 'dark' : 'light') : mode

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next)
    try {
      if (next === 'system') localStorage.removeItem(MODE_KEY)
      else localStorage.setItem(MODE_KEY, next)
    } catch {
      // Storage may be unavailable (private mode); the choice still applies to this tab.
    }
  }, [])

  const value = useMemo(() => ({ mode, appearance, setMode }), [mode, appearance, setMode])
  return <ThemeModeContext.Provider value={value}>{children(mode)}</ThemeModeContext.Provider>
}

export function useThemeMode(): ThemeModeValue {
  const value = useContext(ThemeModeContext)
  if (!value) throw new Error('useThemeMode must be used inside ThemeModeProvider')
  return value
}

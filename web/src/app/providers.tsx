import { useState, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Theme } from '@astryxdesign/core/theme'
import { InternationalizationProvider, type MessagesByLocale } from '@astryxdesign/core/i18n'
import ruRU from '@astryxdesign/core/locales/ru-RU.json'
import { ApiError } from '../api/client'
import { defaultThemeSlug, themes } from '../astryx-themes'
import { SessionProvider } from './session'
import { ThemeModeProvider } from './theme-mode'

// Astryx's own strings (field marks, dialog buttons, table states) in Russian.
const messages: MessagesByLocale = { 'ru-RU': ruRU }

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // An answer the server explained with a code (503 source_unavailable included) is shown
        // at once; only a dropped connection or an unreadable answer is tried once more.
        retry: (count, error) => !(error instanceof ApiError && error.isFromServer) && count < 1,
        refetchOnWindowFocus: false,
      },
    },
  })
}

/** Everything a screen needs around it except the router. */
export function AppProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(createQueryClient)
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeModeProvider>
        {mode => (
          <Theme theme={themes[defaultThemeSlug]} mode={mode}>
            <InternationalizationProvider locale="ru-RU" messages={messages}>
              <SessionProvider>{children}</SessionProvider>
            </InternationalizationProvider>
          </Theme>
        )}
      </ThemeModeProvider>
    </QueryClientProvider>
  )
}

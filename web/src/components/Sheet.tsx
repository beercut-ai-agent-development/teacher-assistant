// A document as a printed sheet: drafts, previews, publications and materials. The «Кафедра» theme
// gives a low-elevation Card square corners and the Literata face (`--on card --when elevation:low`),
// so every sheet in the application is this one component and nothing else uses that elevation.
import type { ReactNode } from 'react'
import { Card } from '@astryxdesign/core/Card'

export interface SheetProps {
  children: ReactNode
  /** Inner padding on the spacing scale; 4 suits a side panel, 6 a full page. */
  padding?: 4 | 6
}

export function Sheet({ children, padding = 6 }: SheetProps) {
  return (
    <Card elevation="low" padding={padding} width="100%">
      {children}
    </Card>
  )
}

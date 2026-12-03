// Text exactly as the server returned it: every line stays a line, blank lines separate
// paragraphs, and text between backticks is shown as code. Nothing is added, reworded or
// interpreted: React Native's Text shows markup as the characters it is, so nothing can be injected.
// The whole text is one selectable Text (a teacher can select and copy all of it), with the code
// spans and any `renderText` pieces nested inside it.
import { Fragment, type ReactNode } from 'react'

import { useTheme, type TextVariant } from '@/theme'
import { AppText, type TextTone } from '@/ui'

export interface PlainTextProps {
  text: string
  /** `reading` (Literata) on paper sheets, `body` elsewhere. */
  variant?: Extract<TextVariant, 'reading' | 'body' | 'caption'>
  tone?: TextTone
  /** Renders a piece of plain text (outside code spans), e.g. to turn `[n]` into a citation. */
  renderText?: (text: string) => ReactNode
  /** Leading other than the variant's: a reply reads at 26 pt, as on the web. */
  lineHeight?: number
  testID?: string
}

function Line({ line, renderText }: { line: string; renderText?: (text: string) => ReactNode }) {
  const theme = useTheme()
  const plain = (part: string) => (renderText ? renderText(part) : part)
  // An odd number of backticks leaves the tail as plain text.
  const parts = line.split('`')
  if (parts.length % 2 === 0) return <>{plain(line)}</>
  return (
    <>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <AppText key={index} variant="mono" style={{ fontSize: theme.type.mono.fontSize, backgroundColor: theme.colors.surface }}>
            {part}
          </AppText>
        ) : (
          <Fragment key={index}>{plain(part)}</Fragment>
        ),
      )}
    </>
  )
}

export function PlainText({ text, variant = 'reading', tone = 'ink', renderText, lineHeight, testID }: PlainTextProps) {
  // Paragraphs are separated by one empty line however many the server sent; lines keep their breaks.
  const paragraphs = text
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n/)
    .map(paragraph => paragraph.replace(/^\n+|\n+$/g, ''))
  return (
    <AppText testID={testID} variant={variant} tone={tone} selectable style={lineHeight ? { lineHeight } : undefined}>
      {paragraphs.map((paragraph, p) => (
        <Fragment key={p}>
          {p > 0 ? '\n\n' : null}
          {paragraph.split('\n').map((line, l) => (
            <Fragment key={l}>
              {l > 0 ? '\n' : null}
              <Line line={line} renderText={renderText} />
            </Fragment>
          ))}
        </Fragment>
      ))}
    </AppText>
  )
}

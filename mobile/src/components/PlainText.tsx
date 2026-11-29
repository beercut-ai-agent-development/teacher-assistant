// Text exactly as the server returned it: every line stays a line, blank lines separate
// paragraphs, and text between backticks is shown as code. Nothing is added, reworded or
// interpreted: React Native's Text shows markup as the characters it is, so nothing can be injected.
import { Fragment } from 'react'
import { StyleSheet, View } from 'react-native'

import { useTheme, type TextVariant } from '@/theme'
import { AppText, type TextTone } from '@/ui'

export interface PlainTextProps {
  text: string
  /** `reading` (Literata) on paper sheets, `body` elsewhere. */
  variant?: Extract<TextVariant, 'reading' | 'body' | 'caption'>
  tone?: TextTone
  testID?: string
}

function Inline({ line }: { line: string }) {
  const theme = useTheme()
  // An odd number of backticks leaves the tail as plain text.
  const parts = line.split('`')
  if (parts.length % 2 === 0) return <>{line}</>
  return (
    <>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <AppText
            key={index}
            variant="mono"
            style={{ fontSize: theme.type.mono.fontSize, backgroundColor: theme.colors.surface }}>
            {part}
          </AppText>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
    </>
  )
}

export function PlainText({ text, variant = 'reading', tone = 'ink', testID }: PlainTextProps) {
  const theme = useTheme()
  const paragraphs = text.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/)
  return (
    <View testID={testID} style={{ gap: theme.space.md }}>
      {paragraphs.map((paragraph, p) => (
        <View key={p} style={styles.paragraph}>
          {paragraph.split('\n').map((line, l) => (
            <AppText key={l} variant={variant} tone={tone} selectable>
              <Inline line={line} />
            </AppText>
          ))}
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  paragraph: { gap: 2 },
})

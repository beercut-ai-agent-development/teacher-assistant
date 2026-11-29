// Text exactly as the server returned it: every line stays a line, blank lines separate
// paragraphs, and text between backticks is shown as code. Nothing is added or reworded.
import { Fragment, type ReactNode } from 'react'
import { Code } from '@astryxdesign/core/Code'
import { VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'

function inline(line: string, renderText: ((text: string) => ReactNode) | undefined) {
  const plain = (text: string) => (renderText ? renderText(text) : text)
  // An odd number of backticks leaves the tail as plain text.
  const parts = line.split('`')
  if (parts.length % 2 === 0) return plain(line)
  return parts.map((part, index) =>
    index % 2 === 1 ? <Code key={index} size="inherit">{part}</Code> : <Fragment key={index}>{plain(part)}</Fragment>,
  )
}

export interface PlainTextProps {
  text: string
  /**
   * Renders the plain parts of a line (outside backticks), e.g. to turn the citations of a reply
   * into buttons. Without it the text is shown as it is.
   */
  renderText?: (text: string) => ReactNode
}

export function PlainText({ text, renderText }: PlainTextProps) {
  const paragraphs = text.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/)
  return (
    <VStack gap={3}>
      {paragraphs.map((paragraph, p) => (
        <VStack key={p} gap={1}>
          {paragraph.split('\n').map((line, l) => (
            <Text key={l} display="block" wordBreak="break-word">
              {inline(line, renderText)}
            </Text>
          ))}
        </VStack>
      ))}
    </VStack>
  )
}

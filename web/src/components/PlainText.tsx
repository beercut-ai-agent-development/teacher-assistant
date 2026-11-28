// Text exactly as the server returned it: every line stays a line, blank lines separate
// paragraphs, and text between backticks is shown as code. Nothing is added or reworded.
import { Fragment } from 'react'
import { Code } from '@astryxdesign/core/Code'
import { VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'

function inline(line: string) {
  // An odd number of backticks leaves the tail as plain text.
  const parts = line.split('`')
  if (parts.length % 2 === 0) return line
  return parts.map((part, index) =>
    index % 2 === 1 ? <Code key={index} size="inherit">{part}</Code> : <Fragment key={index}>{part}</Fragment>,
  )
}

export interface PlainTextProps {
  text: string
}

export function PlainText({ text }: PlainTextProps) {
  const paragraphs = text.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/)
  return (
    <VStack gap={3}>
      {paragraphs.map((paragraph, p) => (
        <VStack key={p} gap={1}>
          {paragraph.split('\n').map((line, l) => (
            <Text key={l} display="block" wordBreak="break-word">
              {inline(line)}
            </Text>
          ))}
        </VStack>
      ))}
    </VStack>
  )
}

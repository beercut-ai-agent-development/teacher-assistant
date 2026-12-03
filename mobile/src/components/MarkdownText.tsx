// A course document's Markdown in the reading view: headings in Literata, paragraphs, lists,
// fenced code and tables in JetBrains Mono (scrolling sideways inside their block, never widening
// the screen), `code` and **bold** inline. Anything else is shown as the characters it is.
// The section a citation points to is marked with the highlighter and reports where it is.
import { Fragment, type ReactNode } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'

import { sectionAnchors } from '@/lib/anchors'
import { useTheme } from '@/theme'
import { AppText } from '@/ui'

type Block =
  | { kind: 'heading'; level: number; text: string; slug: string | null }
  | { kind: 'paragraph'; text: string }
  | { kind: 'item'; marker: string; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'table'; text: string }

const FENCE = /^\s*(```|~~~)/

export function parseMarkdown(markdown: string, courseId: string, slug: string): Block[] {
  const sections = sectionAnchors(courseId, slug, markdown).filter(s => s.title !== null)
  let sectionIndex = 0
  let seenTitle = false
  const blocks: Block[] = []
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  let paragraph: string[] = []
  const flush = () => {
    if (paragraph.length) blocks.push({ kind: 'paragraph', text: paragraph.join(' ') })
    paragraph = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (FENCE.test(line)) {
      flush()
      const code: string[] = []
      i++
      while (i < lines.length && !FENCE.test(lines[i])) code.push(lines[i++])
      blocks.push({ kind: 'code', text: code.join('\n') })
      continue
    }
    const heading = /^(#{1,6})\s+(.*\S)\s*$/.exec(line)
    if (heading) {
      flush()
      const level = heading[1].length
      let sectionSlug: string | null = null
      if (level === 1 && !seenTitle) seenTitle = true
      else if (level === 2 || level === 3) sectionSlug = sections[sectionIndex++]?.anchor.split('#')[1] ?? null
      blocks.push({ kind: 'heading', level, text: heading[2], slug: sectionSlug })
      continue
    }
    if (/^\s*\|/.test(line)) {
      flush()
      const rows: string[] = []
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(lines[i++].trim())
      i--
      blocks.push({ kind: 'table', text: rows.filter(row => !/^\|[\s:|-]+\|$/.test(row)).join('\n') })
      continue
    }
    const item = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(line)
    if (item) {
      flush()
      blocks.push({ kind: 'item', marker: /\d/.test(item[1]) ? item[1] : '•', text: item[2] })
      continue
    }
    if (!line.trim()) flush()
    else paragraph.push(line.trim())
  }
  flush()
  return blocks
}

function Inline({ text }: { text: string }): ReactNode {
  const theme = useTheme()
  // `code` first, then **bold** inside the plain parts.
  const parts = text.split('`')
  const codeOk = parts.length % 2 === 1
  return (
    <>
      {parts.map((part, index) => {
        if (codeOk && index % 2 === 1) {
          return (
            <AppText key={index} variant="mono" style={{ backgroundColor: theme.colors.surface }}>
              {part}
            </AppText>
          )
        }
        const plain = codeOk ? part : index > 0 ? `\`${part}` : part
        const strong = plain.split('**')
        if (strong.length % 2 === 0) return <Fragment key={index}>{plain}</Fragment>
        return (
          <Fragment key={index}>
            {strong.map((piece, j) =>
              j % 2 === 1 ? (
                <AppText key={j} variant="reading" style={{ fontFamily: theme.fonts.serifSemiBold }}>
                  {piece}
                </AppText>
              ) : (
                <Fragment key={j}>{piece}</Fragment>
              ),
            )}
          </Fragment>
        )
      })}
    </>
  )
}

export interface MarkdownTextProps {
  markdown: string
  courseId: string
  slug: string
  /** The section slug to mark with the highlighter («zadanie»). */
  highlight?: string | null
  /** Where the highlighted section starts inside this view, to scroll to it. */
  onHighlightLayout?: (y: number) => void
}

export function MarkdownText({ markdown, courseId, slug, highlight, onHighlightLayout }: MarkdownTextProps) {
  const theme = useTheme()
  const blocks = parseMarkdown(markdown, courseId, slug)
  return (
    <View style={{ gap: theme.space.md }}>
      {blocks.map((block, index) => {
        switch (block.kind) {
          case 'heading': {
            const isMarked = Boolean(highlight && block.slug === highlight)
            return (
              <View
                key={index}
                testID={block.slug ? `section-${block.slug}` : undefined}
                onLayout={isMarked ? event => onHighlightLayout?.(event.nativeEvent.layout.y) : undefined}
                style={[
                  { marginTop: index === 0 ? 0 : theme.space.sm },
                  isMarked ? { backgroundColor: theme.colors.highlighter, paddingHorizontal: theme.space.xs, marginHorizontal: -theme.space.xs } : null,
                ]}>
                <AppText
                  variant={block.level <= 2 ? 'title' : 'heading'}
                  accessibilityRole="header"
                  style={[
                    // A heading on paper keeps Literata, the interface's headings are in Golos.
                    block.level <= 2
                      ? { fontFamily: theme.fonts.serifSemiBold, letterSpacing: -0.2 }
                      : { fontFamily: theme.fonts.serifMedium },
                    block.level <= 1 ? null : block.level === 2 ? { fontSize: 21, lineHeight: 27 } : null,
                    isMarked ? { color: theme.colors.onHighlighter } : null,
                  ]}>
                  {block.text}
                </AppText>
              </View>
            )
          }
          case 'paragraph':
            return (
              <AppText key={index} variant="reading" selectable>
                <Inline text={block.text} />
              </AppText>
            )
          case 'item':
            return (
              <View key={index} style={[styles.item, { gap: theme.space.sm, paddingLeft: theme.space.xs }]}>
                <AppText variant="reading" tone="graphite" tabular>
                  {block.marker}
                </AppText>
                <AppText variant="reading" style={styles.flex} selectable>
                  <Inline text={block.text} />
                </AppText>
              </View>
            )
          case 'code':
          case 'table':
            return (
              <ScrollView
                key={index}
                horizontal
                style={{ backgroundColor: theme.colors.surface, borderRadius: theme.radius.control }}
                contentContainerStyle={{ padding: theme.space.md }}>
                <AppText variant="mono" selectable>
                  {block.text}
                </AppText>
              </ScrollView>
            )
        }
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  item: { flexDirection: 'row' },
  flex: { flex: 1 },
})

// The text of a reply exactly as the server returned it, with every `[n]` that matches a source of
// the reply turned into a highlighted button that opens that source in the desk panel.
import { Fragment, useId } from 'react'
import { Token } from '@astryxdesign/core/Token'
import { VisuallyHidden } from '@astryxdesign/core/VisuallyHidden'
import type { SourceRef } from '../../api/types'
import { PlainText } from '../../components/PlainText'
import { splitCitations } from './citations'

export interface ReplyTextProps {
  text: string
  /** The reply's sources; empty for a stored message, so its `[n]` stay plain text. */
  sources: readonly SourceRef[]
  onOpenSource?: (index: number) => void
}

/** A citation: the server's «[n]» on the highlighter, named by what it opens. */
function Citation({ mark, index, title, onOpen }: { mark: string; index: number; title: string; onOpen: (index: number) => void }) {
  const id = useId()
  return (
    <>
      <Token
        size="sm"
        color="yellow"
        label={mark}
        aria-labelledby={id}
        onClick={() => onOpen(index)}
        data-citation={index + 1}
      />
      <VisuallyHidden id={id}>{`Источник ${index + 1}: ${title}`}</VisuallyHidden>
    </>
  )
}

export function ReplyText({ text, sources, onOpenSource }: ReplyTextProps) {
  if (!sources.length || !onOpenSource) return <PlainText text={text} />
  const renderText = (part: string) =>
    splitCitations(part, sources.length).map((piece, i) =>
      piece.kind === 'text' ? (
        <Fragment key={i}>{piece.text}</Fragment>
      ) : (
        <Citation key={i} mark={piece.raw} index={piece.index} title={sources[piece.index].title} onOpen={onOpenSource} />
      ),
    )
  return <PlainText text={text} renderText={renderText} />
}

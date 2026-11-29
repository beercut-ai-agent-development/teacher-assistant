// The text of a reply exactly as the server returned it, with every `[n]` that matches a source of
// the reply turned into a highlighted button that opens that source in the desk panel.
import { Fragment } from 'react'
import { Token } from '@astryxdesign/core/Token'
import type { SourceRef } from '../../api/types'
import { PlainText } from '../../components/PlainText'
import { splitCitations } from './citations'

export interface ReplyTextProps {
  text: string
  /** The reply's sources; empty for a stored message, so its `[n]` stay plain text. */
  sources: readonly SourceRef[]
  onOpenSource?: (index: number) => void
}

export function ReplyText({ text, sources, onOpenSource }: ReplyTextProps) {
  if (!sources.length || !onOpenSource) return <PlainText text={text} />
  const renderText = (part: string) =>
    splitCitations(part, sources.length).map((piece, i) =>
      piece.kind === 'text' ? (
        <Fragment key={i}>{piece.text}</Fragment>
      ) : (
        <Token
          key={i}
          size="sm"
          color="yellow"
          label={piece.raw}
          description={`Источник: ${sources[piece.index].title}`}
          onClick={() => onOpenSource(piece.index)}
          data-citation={piece.index + 1}
        />
      ),
    )
  return <PlainText text={text} renderText={renderText} />
}

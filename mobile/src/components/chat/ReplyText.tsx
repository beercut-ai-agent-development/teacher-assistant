// The text of a reply exactly as the server returned it, with each citation `[n]` that has a
// source marked and pressable: it opens that source's fragment. A number with no such source stays
// plain text. The text reads at 16/26 (the web's reply); a citation is a 14 pt token on the marker,
// kept inline in the text so it wraps with it at any text size.
import { Fragment } from 'react'

import type { SourceRef } from '@/api/types'
import { splitCitations } from '@/lib/replyParts'
import { useTheme } from '@/theme'
import { AppText } from '@/ui'
import { PlainText } from '../PlainText'

export function ReplyText({ text, sources, onOpenSource }: { text: string; sources: readonly SourceRef[]; onOpenSource?: (index: number) => void }) {
  const theme = useTheme()
  return (
    <PlainText
      text={text}
      variant="body"
      lineHeight={26}
      testID="reply-text"
      renderText={piece =>
        splitCitations(piece, onOpenSource ? sources.length : 0).map((part, index) =>
          part.kind === 'text' ? (
            <Fragment key={index}>{part.text}</Fragment>
          ) : (
            <AppText
              key={index}
              accessibilityRole="link"
              accessibilityLabel={`Источник ${part.index + 1}: ${sources[part.index].title}`}
              onPress={() => onOpenSource?.(part.index)}
              suppressHighlighting={false}
              variant="caption"
              tabular
              style={{ backgroundColor: theme.colors.marker, color: theme.colors.onMarker, fontFamily: theme.fonts.uiMedium }}>
              {part.raw}
            </AppText>
          ),
        )
      }
    />
  )
}

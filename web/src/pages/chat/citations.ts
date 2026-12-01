// Citations in a reply: `[n]` points to the n-th entry of the reply's `sources`. A number with no
// such source stays plain text, so nothing links to a source the server did not return.

export type CitationPart = { kind: 'text'; text: string } | { kind: 'citation'; index: number; raw: string }

const CITATION = /\[(\d{1,3})\]/g

export function splitCitations(text: string, sourceCount: number): CitationPart[] {
  const parts: CitationPart[] = []
  let last = 0
  for (const match of text.matchAll(CITATION)) {
    const n = Number(match[1])
    if (n < 1 || n > sourceCount) continue
    const at = match.index
    if (at > last) parts.push({ kind: 'text', text: text.slice(last, at) })
    parts.push({ kind: 'citation', index: n - 1, raw: match[0] })
    last = at + match[0].length
  }
  if (last < text.length) parts.push({ kind: 'text', text: text.slice(last) })
  return parts
}

import { describe, expect, it } from 'vitest'
import { splitCitations } from './citations'
import { withoutPreviewBody } from './replyParts'

describe('splitCitations', () => {
  it('keeps [0] and a number past the sources as text', () => {
    expect(splitCitations('см. [0] и [999]', 2)).toEqual([{ kind: 'text', text: 'см. [0] и [999]' }])
  })

  it('splits adjacent citations', () => {
    expect(splitCitations('[1][2]', 2)).toEqual([
      { kind: 'citation', index: 0, raw: '[1]' },
      { kind: 'citation', index: 1, raw: '[2]' },
    ])
  })

  it('turns a number with a source into a citation and leaves the rest', () => {
    expect(splitCitations('Сдать SQL [1].', 1)).toEqual([
      { kind: 'text', text: 'Сдать SQL ' },
      { kind: 'citation', index: 0, raw: '[1]' },
      { kind: 'text', text: '.' },
    ])
  })

  it('has no citations without sources', () => {
    expect(splitCitations('[1]', 0)).toEqual([{ kind: 'text', text: '[1]' }])
  })
})

describe('withoutPreviewBody', () => {
  it('takes out the body found word for word', () => {
    expect(withoutPreviewBody('Предпросмотр:\nТекст:\nУсловие\nДва запроса.\n\nНичего не опубликовано.', 'Условие\nДва запроса.')).toBe(
      'Предпросмотр:\nТекст:\n\nНичего не опубликовано.',
    )
  })

  it('leaves the text when the body is not in it verbatim', () => {
    expect(withoutPreviewBody('Условие: два запроса.', 'Условие\nДва запроса.')).toBe('Условие: два запроса.')
  })
})

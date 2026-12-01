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
  it('removes a long standalone body and its label, preserving unrelated paragraph breaks', () => {
    const body = 'Условие задания\nНапишите два запроса и сравните результаты.'
    expect(withoutPreviewBody(`Первая строка\n\n\nПредпросмотр:\nТекст:\n${body}\n\nНичего не опубликовано.`, body)).toBe(
      'Первая строка\n\n\nПредпросмотр:\n\nНичего не опубликовано.',
    )
  })

  it('keeps a short body and a body inside a longer line', () => {
    const body = 'Напишите два запроса и сравните полученные результаты.'
    expect(withoutPreviewBody('Условие: два запроса.', 'два запроса.')).toBe('Условие: два запроса.')
    expect(withoutPreviewBody(`Условие: ${body}`, body)).toBe(`Условие: ${body}`)
  })

  it('leaves the text when the body is not in it verbatim', () => {
    expect(withoutPreviewBody('Условие: два запроса.', 'Условие\nДва запроса.')).toBe('Условие: два запроса.')
  })
})

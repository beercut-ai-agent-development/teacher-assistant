import { render, screen } from '@testing-library/react-native'

import { parseMarkdown } from './MarkdownText'
import { PlainText } from './PlainText'

describe('PlainText', () => {
  it('keeps line breaks and paragraphs, shows backticks as code and markup as plain characters', async () => {
    await render(<PlainText text={'Условие\nНапишите запрос к `orders`.\n\n<b>не жирный</b> **и не это**'} />)
    expect(screen.getByText('Условие')).toBeOnTheScreen()
    expect(screen.getByText('orders')).toBeOnTheScreen()
    expect(screen.getByText(/Напишите запрос к/)).toBeOnTheScreen()
    expect(screen.getByText('<b>не жирный</b> **и не это**')).toBeOnTheScreen()
  })

  it('leaves an odd backtick as it is', async () => {
    await render(<PlainText text={'SELECT `a FROM t'} />)
    expect(screen.getByText('SELECT `a FROM t')).toBeOnTheScreen()
  })
})

describe('parseMarkdown', () => {
  it('names the sections as the backend does, so a citation finds its heading', () => {
    const blocks = parseMarkdown('# Практика 4\n\nВступление.\n\n## Задание\n\nТекст.\n\n```sql\n## не раздел\n```\n\n## Задание', 'db', 'praktika-4')
    const headings = blocks.filter(b => b.kind === 'heading')
    expect(headings.map(h => (h.kind === 'heading' ? h.slug : null))).toEqual([null, 'zadanie', 'zadanie-2'])
    expect(blocks.some(b => b.kind === 'code' && b.text === '## не раздел')).toBe(true)
  })
})

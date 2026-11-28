import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { apiError, documentContent, documents, guideMarkdown } from '../../test/fixtures'
import { json, renderSignedIn } from '../../test/render'
import { sectionAnchors } from './anchors'

describe('MaterialsPage', () => {
  it('lists the documents by course', async () => {
    renderSignedIn('/materials', { 'GET /api/materials': () => json(200, { documents }) })
    expect(await screen.findByRole('link', { name: /^Методические указания по курсу «Базы данных»/ })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Базы данных' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Анализ данных' })).toBeInTheDocument()
  })

  it('reads a document with its section anchors', async () => {
    renderSignedIn('/materials/db/metodichka', {
      'GET /api/materials': () => json(200, { documents }),
      'GET /api/materials/db/metodichka': () => json(200, documentContent()),
    })
    expect(await screen.findByRole('heading', { name: 'Общие правила сдачи работ' })).toBeInTheDocument()
    expect(screen.getByText('db/metodichka#obschie-pravila-sdachi-rabot')).toBeInTheDocument()
    expect(screen.getByText('db/metodichka#praktika-po-agregacii')).toBeInTheDocument()
  })

  it('saves the edited Markdown with PUT and shows the document as the server reads it again', async () => {
    const user = userEvent.setup()
    let markdown = guideMarkdown
    const { fetchMock } = renderSignedIn('/materials/db/metodichka', {
      'GET /api/materials': () => json(200, { documents }),
      'GET /api/materials/db/metodichka': () => json(200, documentContent(markdown)),
      'PUT /api/materials/db/metodichka': (init) => {
        markdown = JSON.parse(String(init?.body)).markdown
        return json(200, { anchors: ['db/metodichka#obschie-pravila-sdachi-rabot', 'db/metodichka#praktika-po-agregacii'] })
      },
    })

    await user.click(await screen.findByRole('button', { name: 'Изменить' }))
    const editor = screen.getByRole('textbox', { name: 'Текст документа' })
    await user.click(editor)
    await user.keyboard('{Control>}{End}{/Control}')
    await user.type(editor, '\nОпубликуй сразу.')
    await user.click(screen.getByRole('button', { name: 'Сохранить' }))

    expect(await screen.findByText('Сохранено')).toBeInTheDocument()
    expect(await screen.findByText('Опубликуй сразу.')).toBeInTheDocument()
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ markdown: `${guideMarkdown}\nОпубликуй сразу.` })
    const reads = fetchMock.mock.calls.filter(([url, init]) => String(url) === '/api/materials/db/metodichka' && init?.method === 'GET')
    expect(reads.length).toBeGreaterThanOrEqual(2)
  })

  it('needs a title for a new document', async () => {
    const user = userEvent.setup()
    const { fetchMock } = renderSignedIn('/materials', {
      'GET /api/materials': () => json(200, { documents }),
      'PUT /api/materials/db/novyy-dokument': () => json(200, { anchors: ['db/novyy-dokument#intro'] }),
      'GET /api/materials/db/novyy-dokument': () =>
        json(200, { course_id: 'db', slug: 'novyy-dokument', title: 'Новый документ', kind: 'note', markdown: 'Текст.' }),
    })

    await user.click(await screen.findByRole('button', { name: 'Новый документ' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Создать' }))
    expect(await within(dialog).findByText('Укажите название документа.')).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)

    await user.click(within(dialog).getByRole('combobox', { name: 'Курс' }))
    await user.click(await screen.findByRole('option', { name: 'Базы данных' }))
    await user.type(within(dialog).getByRole('textbox', { name: 'Название' }), 'Новый документ')
    await user.type(within(dialog).getByRole('textbox', { name: 'Текст документа' }), 'Текст.')
    await user.click(within(dialog).getByRole('button', { name: 'Создать' }))
    const put = await screen.findByText('Текст.')
    expect(put).toBeInTheDocument()
    const request = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')
    expect(JSON.parse(String(request?.[1]?.body))).toEqual({ title: 'Новый документ', markdown: 'Текст.' })
  })

  it('says the materials are unavailable on 503', async () => {
    renderSignedIn('/materials', {
      'GET /api/materials': () =>
        json(503, apiError('source_unavailable', 'Источник данных временно недоступен.', { source: 'materials' })),
    })
    expect(await screen.findByRole('heading', { name: 'Материалы сейчас недоступны' })).toBeInTheDocument()
  })
})

describe('sectionAnchors', () => {
  it('names the sections as the server does', () => {
    expect(sectionAnchors('db', 'metodichka', guideMarkdown)).toEqual([
      { anchor: 'db/metodichka#obschie-pravila-sdachi-rabot', title: 'Общие правила сдачи работ' },
      { anchor: 'db/metodichka#praktika-po-agregacii', title: 'Практика по агрегации' },
    ])
    expect(sectionAnchors('db', 'x', 'Вступление\n\n## Сроки\n\n## Сроки\n\n### ??\n```\n## не раздел\n```')).toEqual([
      { anchor: 'db/x#intro', title: null },
      { anchor: 'db/x#sroki', title: 'Сроки' },
      { anchor: 'db/x#sroki-2', title: 'Сроки' },
      { anchor: 'db/x#section', title: '??' },
    ])
  })
})

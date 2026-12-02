import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { apiError, documentContent, documents, guideMarkdown } from '../../test/fixtures'
import { expectAnnounced, findVisibleText } from '../../test/a11y'
import { deferred, json, renderSignedIn } from '../../test/render'
import { collectConsoleErrors, nativeClick, withBrowserScheduling } from '../../test/browserScheduling'
import { sectionAnchors, sectionFromHash } from './anchors'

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

    expect(await findVisibleText('Сохранено')).toBeInTheDocument()
    await expectAnnounced('Сохранено', 'polite')
    expect(await screen.findByText('Опубликуй сразу.')).toBeInTheDocument()
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ markdown: `${guideMarkdown}\nОпубликуй сразу.` })
    const reads = fetchMock.mock.calls.filter(([url, init]) => String(url) === '/api/materials/db/metodichka' && init?.method === 'GET')
    expect(reads.length).toBeGreaterThanOrEqual(2)
  })

  it('shows the saved text at once, before the server is read again', async () => {
    const user = userEvent.setup()
    const reread = deferred()
    let reads = 0
    renderSignedIn('/materials/db/metodichka', {
      'GET /api/materials': () => json(200, { documents }),
      'GET /api/materials/db/metodichka': () => (++reads === 1 ? json(200, documentContent()) : reread.promise),
      'PUT /api/materials/db/metodichka': () => json(200, { anchors: [] }),
    })

    await user.click(await screen.findByRole('button', { name: 'Изменить' }))
    const editor = screen.getByRole('textbox', { name: 'Текст документа' })
    await user.clear(editor)
    await user.type(editor, 'Новый текст документа.')
    await user.click(screen.getByRole('button', { name: 'Сохранить' }))

    // The re-read is still in flight; the reading view already shows what was saved.
    expect(await screen.findByText('Новый текст документа.')).toBeInTheDocument()
    expect(reads).toBe(2)
    reread.resolve(json(200, documentContent('Новый текст документа.')))
  })

  it('asks before leaving the editor with unsaved changes', async () => {
    const user = userEvent.setup()
    const { router } = renderSignedIn('/materials/db/metodichka', {
      'GET /api/materials': () => json(200, { documents }),
      'GET /api/materials/db/metodichka': () => json(200, documentContent()),
    })

    await user.click(await screen.findByRole('button', { name: 'Изменить' }))
    await user.type(screen.getByRole('textbox', { name: 'Текст документа' }), 'Ещё строка.')
    await user.click(screen.getByRole('link', { name: 'Все материалы' }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: 'Остаться' }))
    expect(router.state.location.pathname).toBe('/materials/db/metodichka')
    expect(screen.getByRole('textbox', { name: 'Текст документа' })).toHaveValue(`${guideMarkdown}Ещё строка.`)

    await user.click(screen.getByRole('button', { name: 'Отменить правку' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Уйти без сохранения' }))
    expect(await screen.findByRole('button', { name: 'Изменить' })).toBeInTheDocument()
  })

  it('goes on with a route change made during a save once the save lands, without asking', async () => {
    const user = userEvent.setup()
    const put = deferred()
    const { router } = renderSignedIn('/materials/db/metodichka', {
      'GET /api/materials': () => json(200, { documents }),
      'GET /api/materials/db/metodichka': () => json(200, documentContent()),
      'PUT /api/materials/db/metodichka': () => put.promise,
    })

    await user.click(await screen.findByRole('button', { name: 'Изменить' }))
    await user.type(screen.getByRole('textbox', { name: 'Текст документа' }), 'Ещё строка.')
    await user.click(screen.getByRole('button', { name: 'Сохранить' }))
    await user.click(screen.getByRole('link', { name: 'Все материалы' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(router.state.location.pathname).toBe('/materials/db/metodichka')

    put.resolve(json(200, { anchors: [] }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/materials'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('scrolls to the section a link points to and marks it with the highlighter', async () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView')
    renderSignedIn('/materials/db/metodichka#praktika-po-agregacii', {
      'GET /api/materials': () => json(200, { documents }),
      'GET /api/materials/db/metodichka': () => json(200, documentContent()),
    })

    const heading = await screen.findByRole('heading', { name: 'Практика по агрегации' })
    expect(heading).toHaveAttribute('id', 'section-praktika-po-agregacii')
    expect(heading.closest('[data-highlighted]')).not.toBeNull()
    expect(screen.getByRole('heading', { name: 'Общие правила сдачи работ' }).closest('[data-highlighted]')).toBeNull()
    await waitFor(() => expect(scroll.mock.contexts).toContain(heading))
  })

  it('shows the document when the link carries a malformed section', async () => {
    renderSignedIn('/materials/db/metodichka#%E0%A4%A', {
      'GET /api/materials': () => json(200, { documents }),
      'GET /api/materials/db/metodichka': () => json(200, documentContent()),
    })
    expect(await screen.findByRole('heading', { name: 'Общие правила сдачи работ' })).toBeInTheDocument()
    expect(sectionFromHash('#%E0%A4%A')).toBeNull()
    expect(sectionFromHash('#sroki')).toBe('sroki')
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
    await waitFor(() =>
      expect(within(dialog).getByRole('textbox', { name: 'Название' })).toHaveAccessibleDescription(
        /Укажите название документа\./,
      ),
    )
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

// Leaving the document editor under both orderings a click can have (Testing Library's `act`, and a
// browser's, where the router's navigation finishes before React commits): the list is shown, no
// route error page, no invalid blocker transition, unmount included.
describe.each(['act', 'browser'] as const)('leaving the document editor (%s scheduling)', scheduling => {
  const run = (steps: () => Promise<void>) => (scheduling === 'browser' ? withBrowserScheduling(steps) : steps())
  const click = async (element: HTMLElement) => {
    if (scheduling === 'browser') nativeClick(element)
    else await userEvent.click(element)
  }

  function renderDocument(path: string, put?: () => Promise<Response>) {
    return renderSignedIn(path, {
      'GET /api/materials': () => json(200, { documents }),
      'GET /api/materials/db/metodichka': () => json(200, documentContent()),
      ...(put ? { 'PUT /api/materials/db/metodichka': put } : {}),
    })
  }

  async function edit() {
    await userEvent.click(await screen.findByRole('button', { name: 'Изменить' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Текст документа' }), 'Ещё строка.')
  }

  async function expectList() {
    expect(await screen.findByRole('link', { name: /^Методические указания по курсу «Базы данных»/ })).toBeInTheDocument()
    expect(screen.queryByText('На этом экране что-то пошло не так')).toBeNull()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  }

  it('«Уйти без сохранения» on a link lands on the list', async () => {
    const errors = collectConsoleErrors()
    const { router, unmount } = renderDocument('/materials/db/metodichka')
    await edit()
    await run(async () => {
      await click(screen.getByRole('link', { name: 'Все материалы' }))
      await click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Уйти без сохранения' }))
      await expectList()
    })
    expect(router.state.location.pathname).toBe('/materials')
    unmount()
    expect(errors.filter(error => /Invalid blocker/.test(error))).toEqual([])
  })

  it('«Уйти без сохранения» on browser Back lands on the list', async () => {
    const errors = collectConsoleErrors()
    const { router, unmount } = renderDocument('/materials')
    await userEvent.click(await screen.findByRole('link', { name: /^Методические указания по курсу «Базы данных»/ }))
    await edit()
    await run(async () => {
      void router.navigate(-1)
      await click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Уйти без сохранения' }))
      await expectList()
    })
    expect(router.state.location.pathname).toBe('/materials')
    unmount()
    expect(errors.filter(error => /Invalid blocker/.test(error))).toEqual([])
  })

  it('a link clicked during a save goes on once the save lands, without asking', async () => {
    const errors = collectConsoleErrors()
    const put = deferred()
    const { router, unmount } = renderDocument('/materials/db/metodichka', () => put.promise)
    await edit()
    await run(async () => {
      await click(screen.getByRole('button', { name: 'Сохранить' }))
      await click(screen.getByRole('link', { name: 'Все материалы' }))
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(screen.queryByRole('alertdialog')).toBeNull()
      expect(router.state.location.pathname).toBe('/materials/db/metodichka')
      put.resolve(json(200, { anchors: [] }))
      await expectList()
    })
    expect(router.state.location.pathname).toBe('/materials')
    unmount()
    expect(errors.filter(error => /Invalid blocker/.test(error))).toEqual([])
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

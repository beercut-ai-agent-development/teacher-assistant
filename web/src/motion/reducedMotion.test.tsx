// Review Focus 4: with `prefers-reduced-motion: reduce` the WebGL background is never mounted,
// the line of the turn shows every node at once, and nothing runs longer than a short fade. The
// same places without the preference are checked too, so each assertion can fail.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { animate } from 'motion'
import { describe, expect, it, vi } from 'vitest'
import { AnimatedNumber } from '../components/AnimatedNumber'
import { PreviewCard } from '../components/PreviewCard'
import { LoginPage } from '../pages/login/LoginPage'
import { TurnLine } from '../pages/chat/TurnLine'
import { preview, publication } from '../test/fixtures'
import { json, renderRoutes, stubApi } from '../test/render'
import { SHORT_FADE_S } from './stamp'

vi.mock('motion', async importOriginal => {
  const actual = await importOriginal<typeof import('motion')>()
  return { ...actual, animate: vi.fn(actual.animate) }
})

/** The browser as one that asks for less motion (or not), every other query unmatched. */
function prefersReducedMotion(isReduced: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    query =>
      ({
        matches: isReduced && query.includes('prefers-reduced-motion: reduce'),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  )
}

const health = () => json(200, { status: 'ok', now: '2026-12-02T08:00:00+09:00' })
const profile = {
  token: 'issued-token',
  teacher: { id: 'teacher-demo', name: 'Демо-преподаватель' },
  courses: [{ id: 'db', title: 'Базы данных', can_publish: true, groups: ['ИС-21'] }],
}

function renderLogin() {
  stubApi({ 'GET /api/health': health, 'POST /api/auth/demo-login': () => json(200, profile) })
  return renderRoutes(
    [
      { path: '/login', element: <LoginPage /> },
      { path: '/', element: <p>Главный экран</p> },
    ],
    '/login',
  )
}

const trace = [
  { tool: 'get_schedule', status: 'ok', detail_code: null, sources: [] },
  { tool: 'search_course', status: 'ok', detail_code: null, sources: [] },
  { tool: 'save_draft', status: 'ok', detail_code: null, sources: [] },
]

const animateMock = vi.mocked(animate)

describe('sign-in background', () => {
  it('is not mounted, and the headline is plain text, when the user prefers reduced motion', async () => {
    prefersReducedMotion(true)
    renderLogin()
    const heading = await screen.findByRole('heading', { level: 1, name: 'Помощник преподавателя' })
    expect(document.querySelector('canvas')).toBeNull()
    expect(heading.textContent).toBe('Помощник преподавателя')
    // BlurText splits the headline into words; plain text has none.
    expect(heading.querySelectorAll('[style]')).toHaveLength(0)
  })

  it('is mounted otherwise, and unmounted once the teacher has signed in', async () => {
    prefersReducedMotion(false)
    const user = userEvent.setup()
    renderLogin()
    await screen.findByRole('heading', { level: 1, name: 'Помощник преподавателя' })
    expect(document.querySelector('canvas')).not.toBeNull()

    await user.click(screen.getByRole('button', { name: 'Войти' }))
    expect(await screen.findByText('Главный экран')).toBeInTheDocument()
    expect(document.querySelector('canvas')).toBeNull()
  })
})

describe('line of the turn', () => {
  it('shows every node at once with reduced motion', () => {
    prefersReducedMotion(true)
    animateMock.mockClear()
    render(<TurnLine trace={trace} replyKey="reduced-reply" isFresh onOpenSources={() => {}} />)
    const nodes = within(screen.getByRole('list', { name: 'Что сервер сделал за этот ход' })).getAllByRole('listitem')
    expect(nodes).toHaveLength(3)
    expect(animateMock).not.toHaveBeenCalled()
    nodes.forEach(node => expect(node.style.opacity).toBe(''))
  })

  it('brings the nodes in one after another, 60 ms apart, for a fresh reply otherwise', () => {
    prefersReducedMotion(false)
    animateMock.mockClear()
    render(<TurnLine trace={trace} replyKey="fresh-reply" isFresh onOpenSources={() => {}} />)
    expect(animateMock).toHaveBeenCalled()
    const [targets, , options] = animateMock.mock.calls.at(-1) as unknown as [HTMLElement[], unknown, { delay: (i: number, n: number) => number }]
    expect(targets).toHaveLength(3)
    expect(options.delay(1, 3) - options.delay(0, 3)).toBeCloseTo(0.06)
  })

  it('shows a stored reply at once', () => {
    prefersReducedMotion(false)
    animateMock.mockClear()
    render(<TurnLine trace={trace} replyKey="stored-reply" isFresh={false} onOpenSources={() => {}} />)
    expect(animateMock).not.toHaveBeenCalled()
  })
})

describe('the stamp «Опубликовано»', () => {
  async function confirmOnce() {
    const user = userEvent.setup()
    stubApi({ 'POST /api/previews/prv_1/confirm': () => json(200, { publication: publication({ id: `pub_${Math.random()}` }), created: true }) })
    renderRoutes([{ path: '/', element: <PreviewCard preview={preview()} /> }], '/')
    animateMock.mockClear()
    await user.click(screen.getByRole('button', { name: 'Подтвердить публикацию' }))
    await screen.findByText(/Запись в журнале/, { selector: '[data-result] *' })
    const stampCalls = animateMock.mock.calls.filter(([target]) => target instanceof HTMLElement && target.hasAttribute('data-stamp'))
    return stampCalls as unknown as [HTMLElement, Record<string, unknown>, { duration: number }][]
  }

  it('presses in once per confirmation', async () => {
    prefersReducedMotion(false)
    const calls = await confirmOnce()
    expect(calls.length).toBeGreaterThan(0)
    const [, keyframes] = calls[0]
    expect(keyframes).toHaveProperty('scale')
  })

  it('is a plain short fade with reduced motion', async () => {
    prefersReducedMotion(true)
    const calls = await confirmOnce()
    expect(calls.length).toBeGreaterThan(0)
    for (const [, keyframes, options] of calls) {
      expect(Object.keys(keyframes)).toEqual(['opacity'])
      expect(options.duration).toBeLessThanOrEqual(SHORT_FADE_S)
    }
  })

  it('does not press in again for a preview the server already reports as published', () => {
    prefersReducedMotion(false)
    stubApi({})
    animateMock.mockClear()
    renderRoutes(
      [
        {
          path: '/',
          element: <PreviewCard preview={preview()} settled={{ kind: 'published', publication: publication(), created: true }} />,
        },
      ],
      '/',
    )
    expect(screen.getByText('Опубликовано', { selector: '[data-result] *' })).toBeInTheDocument()
    expect(animateMock.mock.calls.filter(([target]) => target instanceof HTMLElement && target.hasAttribute('data-stamp'))).toHaveLength(0)
  })
})

describe('counters', () => {
  it('show a changed value at once with reduced motion', () => {
    prefersReducedMotion(true)
    const { rerender } = render(<AnimatedNumber value={0} label="Записей в журнале" />)
    rerender(<AnimatedNumber value={1} label="Записей в журнале" />)
    const digits = screen.getByRole('status', { name: 'Записей в журнале' }).parentElement?.querySelector('[aria-hidden="true"]')
    expect(digits?.textContent).toBe('1')
  })
})

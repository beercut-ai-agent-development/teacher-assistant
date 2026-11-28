// Rendering and API stubs for screen tests. The API is stubbed at the fetch boundary with the
// real response shapes, so the client, the session and the queries run as in the app.
import { render } from '@testing-library/react'
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router'
import { onTestFinished, vi } from 'vitest'
import { tokenStore } from '../api/client'
import { sessionValue } from '../api/storage'
import { AppProviders } from '../app/providers'
import { RouteErrorPage } from '../app/RouteErrorPage'
import { RootLayout, routes as appRoutes } from '../app/router'

function mount(routes: RouteObject[], path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  const result = render(
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>,
  )
  return { ...result, router }
}

/** Renders the given routes inside the application's providers and root layout, at `path`. */
export function renderRoutes(routes: RouteObject[], path: string) {
  return mount([{ element: <RootLayout />, errorElement: <RouteErrorPage />, children: routes }], path)
}

/** Renders the whole application (all routes, the shell, sign-in) at `path`. */
export function renderApp(path: string) {
  return mount(appRoutes, path)
}

export const testTeacher = { id: 'teacher-demo', name: 'Демо-преподаватель' }

export const testProfile = {
  teacher: testTeacher,
  courses: [
    { id: 'da', title: 'Анализ данных', can_publish: true, groups: ['ПИ-22'] },
    { id: 'db', title: 'Базы данных', can_publish: true, groups: ['ИС-21'] },
  ],
}

/** Stubs the requests every signed-in screen makes (shell and session). */
export const shellStubs: Record<string, Handler> = {
  'GET /api/health': () => json(200, { status: 'ok', now: '2026-12-02T08:00:00+09:00' }),
  'GET /api/me': () => json(200, testProfile),
  'GET /api/model/usage': () =>
    json(200, { configured: false, offline: true, used: null, remaining: null, tokens: null, remaining_tokens: null }),
}

/** Signs a test teacher in (token in storage, as after a real sign-in) and renders the app at `path`. */
export function renderSignedIn(path: string, stubs: Record<string, Handler> = {}, token = 'test-token') {
  tokenStore.set(token)
  sessionValue.set('kafedra.session.teacher', JSON.stringify(testTeacher))
  const fetchMock = stubApi({ ...shellStubs, ...stubs })
  return { ...renderApp(path), fetchMock }
}

export type Handler = (init: RequestInit | undefined, url: string) => Response | Promise<Response>

/**
 * Stubs `fetch` with a handler per "METHOD /path" (the query string is ignored). A request no
 * handler covers fails the test when it ends, naming the request.
 */
export function stubApi(handlers: Record<string, Handler>) {
  const unexpected: string[] = []
  onTestFinished(() => {
    if (unexpected.length) throw new Error(`Requests nobody stubbed: ${[...new Set(unexpected)].join(', ')}`)
  })
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const key = `${init?.method ?? 'GET'} ${url.split('?')[0]}`
    const handler = handlers[key]
    if (!handler) {
      unexpected.push(key)
      throw new Error(`Unexpected request: ${key}`)
    }
    return handler(init, url)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

export function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/** A response the test resolves later, to order events around a request in flight. */
export function deferred() {
  let resolve!: (response: Response) => void
  const promise = new Promise<Response>(r => {
    resolve = r
  })
  return { promise, resolve }
}

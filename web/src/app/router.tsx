import { lazy, Suspense, type ComponentType } from 'react'
import { Navigate, Outlet, createBrowserRouter, useLocation, type RouteObject } from 'react-router'
import { LinkProvider } from '@astryxdesign/core/Link'
import { RouteErrorPage } from './RouteErrorPage'
import { RouterLink } from './RouterLink'
import { ScreenLoading } from './ScreenLoading'
import { useSession } from './session'
import { Shell } from './shell'

/** Each screen is its own chunk, so the first load carries only the shell and the open screen. */
function lazyScreen<K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) {
  return lazy(async () => ({ default: (await load())[name] }))
}

const LoginPage = lazyScreen(() => import('../pages/login/LoginPage'), 'LoginPage')
const ChatPage = lazyScreen(() => import('../pages/chat/ChatPage'), 'ChatPage')
const SchedulePage = lazyScreen(() => import('../pages/schedule/SchedulePage'), 'SchedulePage')
const DraftsPage = lazyScreen(() => import('../pages/drafts/DraftsPage'), 'DraftsPage')
const PublicationsPage = lazyScreen(() => import('../pages/publications/PublicationsPage'), 'PublicationsPage')
const MaterialsPage = lazyScreen(() => import('../pages/materials/MaterialsPage'), 'MaterialsPage')
const SubmissionsPage = lazyScreen(() => import('../pages/submissions/SubmissionsPage'), 'SubmissionsPage')
const FilesPage = lazyScreen(() => import('../pages/files/FilesPage'), 'FilesPage')
const AuditPage = lazyScreen(() => import('../pages/audit/AuditPage'), 'AuditPage')
const StandPage = lazyScreen(() => import('../pages/stand/StandPage'), 'StandPage')

/** Every Astryx link below navigates through the router. */
export function RootLayout() {
  return (
    <LinkProvider component={RouterLink}>
      <Suspense fallback={<ScreenLoading />}>
        <Outlet />
      </Suspense>
    </LinkProvider>
  )
}

/** Screens behind sign-in; without a session the user goes to /login and comes back after. */
function RequireSession() {
  const { token } = useSession()
  const location = useLocation()
  if (!token) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  return <Shell />
}

/** The ten screens of the Design's «Screens» table. */
export const routes: RouteObject[] = [
  {
    element: <RootLayout />,
    errorElement: <RouteErrorPage />,
    children: [
      { path: '/login', element: <LoginPage /> },
      {
        element: <RequireSession />,
        children: [
          {
            // A failing screen keeps the shell around its error message.
            errorElement: <RouteErrorPage />,
            children: [
              { path: '/', element: <ChatPage /> },
              { path: '/c/:id', element: <ChatPage /> },
              { path: '/schedule', element: <SchedulePage /> },
              { path: '/drafts', element: <DraftsPage /> },
              { path: '/drafts/:id', element: <DraftsPage /> },
              { path: '/publications', element: <PublicationsPage /> },
              { path: '/materials', element: <MaterialsPage /> },
              { path: '/materials/:course/:slug', element: <MaterialsPage /> },
              { path: '/submissions', element: <SubmissionsPage /> },
              { path: '/files', element: <FilesPage /> },
              { path: '/audit', element: <AuditPage /> },
              { path: '/stand', element: <StandPage /> },
              { path: '*', element: <Navigate to="/" replace /> },
            ],
          },
        ],
      },
    ],
  },
]

export function createAppRouter() {
  return createBrowserRouter(routes)
}

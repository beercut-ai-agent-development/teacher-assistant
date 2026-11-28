import { Navigate, Outlet, createBrowserRouter, useLocation, type RouteObject } from 'react-router'
import { LinkProvider } from '@astryxdesign/core/Link'
import { AuditPage } from '../pages/audit/AuditPage'
import { ChatPage } from '../pages/chat/ChatPage'
import { DraftsPage } from '../pages/drafts/DraftsPage'
import { FilesPage } from '../pages/files/FilesPage'
import { LoginPage } from '../pages/login/LoginPage'
import { MaterialsPage } from '../pages/materials/MaterialsPage'
import { PublicationsPage } from '../pages/publications/PublicationsPage'
import { SchedulePage } from '../pages/schedule/SchedulePage'
import { StandPage } from '../pages/stand/StandPage'
import { SubmissionsPage } from '../pages/submissions/SubmissionsPage'
import { RouterLink } from './RouterLink'
import { useSession } from './session'
import { Shell } from './shell'

/** Every Astryx link below navigates through the router. */
export function RootLayout() {
  return (
    <LinkProvider component={RouterLink}>
      <Outlet />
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
    children: [
      { path: '/login', element: <LoginPage /> },
      {
        element: <RequireSession />,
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
]

export function createAppRouter() {
  return createBrowserRouter(routes)
}

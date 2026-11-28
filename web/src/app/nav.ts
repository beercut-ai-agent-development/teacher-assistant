import {
  BookOpenIcon,
  CalendarDaysIcon,
  ChatBubbleLeftRightIcon,
  ClipboardDocumentCheckIcon,
  DocumentDuplicateIcon,
  DocumentTextIcon,
  ListBulletIcon,
  MegaphoneIcon,
  WrenchScrewdriverIcon,
} from '@heroicons/react/24/outline'
import type { ComponentType, SVGProps } from 'react'

export interface NavEntry {
  path: string
  label: string
  icon: ComponentType<SVGProps<SVGSVGElement>>
  /** Paths below this one that keep the entry selected (`/drafts/12`). */
  matchPrefix?: boolean
}

/** The navigation of the «Layout» section, in its order. */
export const NAV: NavEntry[] = [
  { path: '/', label: 'Чат', icon: ChatBubbleLeftRightIcon },
  { path: '/schedule', label: 'Расписание', icon: CalendarDaysIcon },
  { path: '/drafts', label: 'Черновики', icon: DocumentTextIcon, matchPrefix: true },
  { path: '/publications', label: 'Публикации', icon: MegaphoneIcon },
  { path: '/materials', label: 'Материалы', icon: BookOpenIcon, matchPrefix: true },
  { path: '/submissions', label: 'Работы', icon: ClipboardDocumentCheckIcon },
  { path: '/files', label: 'Файлы', icon: DocumentDuplicateIcon },
  { path: '/audit', label: 'Журнал действий', icon: ListBulletIcon },
  { path: '/stand', label: 'Стенд', icon: WrenchScrewdriverIcon },
]

export function isNavSelected(entry: NavEntry, pathname: string): boolean {
  if (entry.path === '/') return pathname === '/' || pathname.startsWith('/c/')
  return pathname === entry.path || (entry.matchPrefix === true && pathname.startsWith(`${entry.path}/`))
}


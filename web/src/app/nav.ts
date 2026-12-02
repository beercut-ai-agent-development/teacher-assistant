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
  /** The navigation's section: the teacher's work, or the stand's own pages. */
  section: 'workspace' | 'system'
  /** Paths below this one that keep the entry selected (`/drafts/12`). */
  matchPrefix?: boolean
}

/** The navigation of the «Layout» section, in its order. */
export const NAV: NavEntry[] = [
  { path: '/', label: 'Чат', section: 'workspace', icon: ChatBubbleLeftRightIcon },
  { path: '/schedule', label: 'Расписание', section: 'workspace', icon: CalendarDaysIcon },
  { path: '/drafts', label: 'Черновики', section: 'workspace', icon: DocumentTextIcon, matchPrefix: true },
  { path: '/publications', label: 'Публикации', section: 'workspace', icon: MegaphoneIcon },
  { path: '/materials', label: 'Материалы', section: 'workspace', icon: BookOpenIcon, matchPrefix: true },
  { path: '/submissions', label: 'Работы', section: 'workspace', icon: ClipboardDocumentCheckIcon },
  { path: '/files', label: 'Файлы', section: 'workspace', icon: DocumentDuplicateIcon },
  { path: '/audit', label: 'Журнал действий', section: 'system', icon: ListBulletIcon },
  { path: '/stand', label: 'Стенд', section: 'system', icon: WrenchScrewdriverIcon },
]

export function isNavSelected(entry: NavEntry, pathname: string): boolean {
  if (entry.path === '/') return pathname === '/' || pathname.startsWith('/c/')
  return pathname === entry.path || (entry.matchPrefix === true && pathname.startsWith(`${entry.path}/`))
}

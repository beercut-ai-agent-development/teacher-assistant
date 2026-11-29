// A draft as a printed sheet: the reading view, the editor (title, text, group, deadline), the
// version, the list of versions with any older one readable, the sources and the publication.
// It takes the draft's id and renders without a scroll view of its own, so it fits a pushed
// screen (drafts/[id]) and a card in the conversation alike.
import { router } from 'expo-router'
import { useState } from 'react'
import { AccessibilityInfo, View } from 'react-native'

import { ApiError } from '@/api/errors'
import { useDraft, useDraftVersions, useHealth, useMe } from '@/api/queries'
import type { CourseInfo, DraftVersion, Preview } from '@/api/types'
import { formatDayTime, isoOffset } from '@/lib/format'
import { DRAFT_KIND_LABELS } from '@/lib/labels'
import { useTheme } from '@/theme'
import { AppText, Button, EmptyView, ErrorView, LoadingView, Notice, PaperSheet, Row } from '@/ui'
import { DraftEditor } from './draft/DraftEditor'
import { DraftPublication } from './draft/DraftPublication'
import { Versions } from './draft/Versions'
import { PlainText } from './PlainText'

/** The stand's offset when neither the draft nor the stand time carries one (Asia/Yakutsk). */
const STAND_OFFSET = '+09:00'

export function courseTitle(courses: CourseInfo[], id: string): string {
  return courses.find(course => course.id === id)?.title ?? id
}

/** Opens a cited section of a course document: `db/praktika-4#zadanie`. */
export function openSource(anchor: string) {
  const [path, section] = anchor.split('#')
  const [courseId, slug] = path.split('/')
  if (!courseId || !slug) return
  router.navigate({ pathname: '/more/materials/[courseId]/[slug]', params: { courseId, slug, ...(section ? { section } : {}) } })
}

export interface DraftSheetProps {
  draftId: string
  /** Where a prepared preview opens; the preview screen of the drafts tab by default. */
  onOpenPreview?: (preview: Preview) => void
  /** Where a source opens; the material's section by default. */
  onOpenSource?: (anchor: string) => void
  /** Tells the screen the editor opened or closed (e.g. to hide its own actions). */
  onEditingChange?: (isEditing: boolean) => void
}

function DraftReading({ version }: { version: DraftVersion }) {
  const theme = useTheme()
  return (
    <PaperSheet testID="draft-sheet">
      <View style={{ gap: theme.space.md }}>
        <AppText variant="heading" accessibilityRole="header" style={{ fontSize: 21, lineHeight: 28 }}>
          {version.title}
        </AppText>
        <AppText variant="caption" tone="graphite">
          {version.group_id ? `Группа ${version.group_id}` : 'Группа не выбрана'}
          {', '}
          {version.deadline ? `срок сдачи ${formatDayTime(version.deadline)}` : 'срок не задан'}
        </AppText>
        <PlainText text={version.body} testID="draft-body" />
      </View>
    </PaperSheet>
  )
}

export function DraftSheet({ draftId, onOpenPreview, onOpenSource = openSource, onEditingChange }: DraftSheetProps) {
  const theme = useTheme()
  const draftQuery = useDraft(draftId)
  const versionsQuery = useDraftVersions(draftId)
  const me = useMe()
  const health = useHealth()
  const [mode, setModeState] = useState<'read' | 'edit'>('read')
  const [shown, setShown] = useState<number | null>(null)
  const [savedVersion, setSavedVersion] = useState<number | null>(null)

  const setMode = (next: 'read' | 'edit') => {
    setModeState(next)
    onEditingChange?.(next === 'edit')
  }

  if (draftQuery.isPending) return <LoadingView label="Загружаю черновик" />
  if (draftQuery.error) {
    const error = draftQuery.error
    if (error instanceof ApiError && error.code === 'draft_not_found') {
      return (
        <EmptyView
          icon="document-outline"
          title="Черновик не найден"
          description="Возможно, стенд сбросили. Откройте список черновиков."
          action={{ label: 'Все черновики', onPress: () => router.navigate('/drafts') }}
        />
      )
    }
    return <ErrorView title="Не удалось загрузить черновик" error={error} onRetry={() => void draftQuery.refetch()} isRetrying={draftQuery.isFetching} />
  }

  const draft = draftQuery.data
  const current = draft.current
  const versions = versionsQuery.data?.versions ?? []
  const older = shown !== null && shown !== current.version ? versions.find(v => v.version === shown) : undefined
  const courses = me.data?.courses ?? []
  const course = courses.find(c => c.id === draft.course_id)
  const title = courseTitle(courses, draft.course_id)
  const offset = (current.deadline && isoOffset(current.deadline)) || (health.data && isoOffset(health.data.now)) || STAND_OFFSET
  const reading = older ?? current
  const savedText = savedVersion === null ? null : savedVersion === current.version ? `Сохранено, версия ${savedVersion}` : 'Сохранено'

  return (
    <View style={{ gap: theme.space.xl }}>
      <View style={{ gap: theme.space.lg, paddingHorizontal: theme.space.lg }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: theme.space.sm }}>
          <AppText variant="bodyStrong">{DRAFT_KIND_LABELS[draft.kind]}</AppText>
          <AppText
            variant="caption"
            tone="blue"
            testID="draft-version"
            style={{
              fontFamily: theme.fonts.uiMedium,
              borderWidth: 1,
              borderColor: theme.colors.blue,
              borderRadius: theme.radius.pill,
              paddingHorizontal: theme.space.sm,
              paddingVertical: 1,
            }}>
            {`Версия ${current.version}`}
          </AppText>
          <AppText variant="caption" tone="graphite" style={{ flexShrink: 1 }}>
            {title}
          </AppText>
        </View>
        {savedText && mode === 'read' ? (
          <AppText tone="stamp" accessibilityLiveRegion="polite">
            {savedText}
          </AppText>
        ) : null}
        {older ? (
          <Notice tone="info" title={`Вы читаете версию ${older.version}. Текущая — версия ${current.version}.`}>
            <Button label="Вернуться к текущей" variant="secondary" onPress={() => setShown(null)} />
          </Notice>
        ) : null}
        {mode === 'edit' ? (
          <DraftEditor
            draft={draft}
            groups={course?.groups ?? []}
            offset={offset}
            onSaved={saved => {
              setSavedVersion(saved.current.version)
              setMode('read')
              AccessibilityInfo.announceForAccessibility(
                saved.current.version !== current.version ? `Сохранено, версия ${saved.current.version}` : 'Сохранено',
              )
            }}
            onClose={() => setMode('read')}
          />
        ) : (
          <>
            {!older ? <Button label="Изменить" variant="secondary" icon="create-outline" onPress={() => setMode('edit')} /> : null}
            <DraftReading version={reading} />
          </>
        )}
      </View>
      {mode === 'read' && reading.sources.length ? (
        <View style={{ gap: theme.space.xs }}>
          <AppText variant="heading" accessibilityRole="header" style={{ paddingHorizontal: theme.space.lg }}>
            Источники
          </AppText>
          <View style={{ borderTopWidth: 1, borderTopColor: theme.colors.hairline }}>
            {reading.sources.map(source => (
              <Row
                key={source.anchor}
                title={source.title}
                subtitle={source.anchor}
                accessibilityHint="Открывает раздел материала"
                onPress={() => onOpenSource(source.anchor)}
              />
            ))}
          </View>
        </View>
      ) : null}
      {mode === 'read' && !older ? (
        <View style={{ paddingHorizontal: theme.space.lg }}>
          <DraftPublication draft={draft} canPublish={course ? course.can_publish : null} courseTitle={title} onOpenPreview={onOpenPreview} />
        </View>
      ) : null}
      {versionsQuery.error ? (
        <AppText tone="graphite" style={{ paddingHorizontal: theme.space.lg }}>
          Версии не загрузились: {versionsQuery.error.message}
        </AppText>
      ) : versions.length ? (
        <Versions
          versions={versions}
          currentVersion={current.version}
          shownVersion={older?.version ?? current.version}
          isDisabled={mode === 'edit'}
          onShow={version => setShown(version === current.version ? null : version)}
        />
      ) : null}
    </View>
  )
}

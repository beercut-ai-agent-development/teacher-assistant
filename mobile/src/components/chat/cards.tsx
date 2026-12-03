// The cards under a reply, each from a part of the server's answer: the drafts it saved, the files
// it made, the review of an attached work, and the publication it recorded. (The preview is the
// shared PreviewCard.) A card shows only what the server returned; the draft card named by
// `draft_id` alone reads the draft.
import Ionicons from '@expo/vector-icons/Ionicons'
import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { View } from 'react-native'

import { errorMessage } from '@/api/client'
import { useDraft } from '@/api/queries'
import type { Publication, ReplyDraft, ReplyFile, ReviewReply } from '@/api/types'
import { formatBytes, formatDayTime } from '@/lib/format'
import { draftKindLabel } from '@/lib/labels'
import { criterionPoints } from '@/lib/replyParts'
import { saveFailure, saveFile } from '@/lib/saveFile'
import { useTheme } from '@/theme'
import { AppText, Button, Notice } from '@/ui'
import { Stamp } from '../Stamp'

/** A card: paper with an edge, radius 14 and a light shadow, with one group label for screen readers. */
export function Card({ label, children, testID }: { label: string; children: ReactNode; testID?: string }) {
  const theme = useTheme()
  return (
    <View
      accessibilityLabel={label}
      testID={testID}
      style={{
        gap: theme.space.md,
        padding: theme.space.md,
        borderRadius: theme.radius.card,
        borderWidth: 1,
        borderColor: theme.colors.hairline,
        backgroundColor: theme.colors.paper,
        boxShadow: theme.shadow.card,
      }}>
      {children}
    </View>
  )
}

/** The kind of a card, as an icon on a marker tile. */
function CardIcon({ icon }: { icon: ComponentProps<typeof Ionicons>['name'] }) {
  const theme = useTheme()
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: 40, height: 40, borderRadius: theme.radius.tile, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.marker }}>
      <Ionicons name={icon} size={20} color={theme.colors.onMarker} />
    </View>
  )
}

/** What the card is, beside its icon; the action goes under it at full width (a phone is narrow). */
function CardRow({ icon, children }: { icon: ComponentProps<typeof Ionicons>['name']; children: ReactNode }) {
  const theme = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.md }}>
      <CardIcon icon={icon} />
      <View style={{ flex: 1, gap: theme.space.xxs }}>{children}</View>
    </View>
  )
}

const openDraft = (id: string) => router.push({ pathname: '/drafts/[id]', params: { id } })

function DraftCardFrame({ title, kindLine, draftId }: { title: string; kindLine: string; draftId: string }) {
  return (
    <Card label="Черновик" testID="draft-card">
      <CardRow icon="document-text-outline">
        <AppText variant="caption" tone="graphite">
          {kindLine}
        </AppText>
        <AppText variant="bodyStrong">{title}</AppText>
      </CardRow>
      <Button label="Открыть" variant="secondary" size="sm" accessibilityHint={`Открывает черновик «${title}»`} onPress={() => openDraft(draftId)} />
    </Card>
  )
}

/** A draft named only by `draft_id`: the card reads it and shows its current version. */
function ReadDraftCard({ draftId }: { draftId: string }) {
  const draft = useDraft(draftId)
  if (draft.isPending) return <DraftCardFrame title="Загружаю черновик…" kindLine="Черновик" draftId={draftId} />
  if (draft.error) return <DraftCardFrame title={`Черновик ${draftId}`} kindLine={`Не загрузился: ${errorMessage(draft.error)}`} draftId={draftId} />
  return (
    <DraftCardFrame
      title={draft.data.current.title}
      kindLine={`${draftKindLabel(draft.data.kind)}, текущая версия ${draft.data.current.version}`}
      draftId={draftId}
    />
  )
}

/** A draft of the turn as the reply lists it (kind, title, the version the turn left), or one named by id. */
export function DraftCard(props: { draft: ReplyDraft } | { draftId: string }) {
  if ('draftId' in props) return <ReadDraftCard draftId={props.draftId} />
  const { draft } = props
  return <DraftCardFrame title={draft.title} kindLine={`${draftKindLabel(draft.kind)}, версия ${draft.version}`} draftId={draft.id} />
}

function FileRow({ file, isBlocked, onBusy }: { file: ReplyFile; isBlocked: boolean; onBusy: (busy: boolean) => void }) {
  const theme = useTheme()
  const [isLoading, setIsLoading] = useState(false)
  const [failure, setFailure] = useState<{ title: string; description: string } | null>(null)
  // A ref, not state: two taps in one frame must not start two downloads.
  const inFlight = useRef(false)
  const alive = useRef(true)
  useEffect(
    () => () => {
      alive.current = false
    },
    [],
  )

  const download = async () => {
    if (inFlight.current) return
    inFlight.current = true
    onBusy(true)
    setIsLoading(true)
    setFailure(null)
    try {
      await saveFile(file)
    } catch (error) {
      if (alive.current) setFailure(saveFailure(error, file.name))
    } finally {
      inFlight.current = false
      onBusy(false)
      if (alive.current) setIsLoading(false)
    }
  }

  return (
    <View style={{ gap: theme.space.sm }}>
      <CardRow icon="easel-outline">
        <AppText variant="bodyStrong">{file.name}</AppText>
        <AppText variant="caption" tone="graphite" tabular>
          {formatBytes(file.size)}
        </AppText>
      </CardRow>
      <Button
        label="Скачать"
        variant="secondary"
        icon="share-outline"
        isLoading={isLoading}
        disabled={isBlocked && !isLoading}
        accessibilityHint={`Скачивает ${file.name} и открывает меню «Поделиться»`}
        onPress={() => void download()}
      />
      {failure ? <Notice tone="error" title={failure.title} description={failure.description} /> : null}
    </View>
  )
}

/** The files the turn made (S9: the presentation); «Скачать» opens the share sheet. */
export function FilesCard({ files }: { files: readonly ReplyFile[] }) {
  const [busy, setBusy] = useState(0)
  return (
    <Card label="Файлы" testID="files-card">
      {files.map(file => (
        <FileRow key={file.id} file={file} isBlocked={busy > 0} onBusy={isBusy => setBusy(count => count + (isBusy ? 1 : -1))} />
      ))}
      <Button label="Файл также есть в разделе «Файлы»" variant="ghost" size="sm" icon="folder-outline" onPress={() => router.navigate('/more/files')} />
    </Card>
  )
}

/** The criteria of a review with what was found and the advice; a criterion without points is the teacher's. */
export function ReviewCard({ review }: { review: ReviewReply }) {
  const theme = useTheme()
  return (
    <Card label="Отзыв на работу" testID="review-card">
      <View accessibilityRole="list" style={{ gap: theme.space.md }}>
        {review.criteria.map((criterion, index) => (
          <View key={index} testID="review-criterion" style={{ gap: theme.space.xxs, paddingBottom: theme.space.sm, borderBottomWidth: 1, borderBottomColor: theme.colors.hairline }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: theme.space.sm, justifyContent: 'space-between' }}>
              <AppText variant="bodyStrong" style={{ flexShrink: 1 }}>
                {criterion.criterion}
              </AppText>
              <AppText tabular tone={criterion.points === null ? 'graphite' : 'ink'}>
                {criterionPoints(criterion)}
              </AppText>
            </View>
            {criterion.fragment ? (
              <AppText variant="caption" tone="graphite">
                {`Найдено: ${criterion.fragment}`}
              </AppText>
            ) : criterion.found === false ? (
              <AppText variant="caption" tone="graphite">
                Не найдено
              </AppText>
            ) : null}
            {criterion.advice ? <AppText variant="caption">{criterion.advice}</AppText> : null}
          </View>
        ))}
      </View>
      <AppText variant="bodyStrong" tabular>
        {`Предложено баллов: ${review.points} из ${review.maximum}`}
      </AppText>
      <Button label="Открыть отзыв" variant="secondary" size="sm" onPress={() => openDraft(review.draft_id)} />
      <AppText variant="caption" tone="graphite">
        Отзыв остаётся черновиком: студенту он не публикуется.
      </AppText>
    </Card>
  )
}

/** Publications whose stamp has pressed in: it presses in once, the first time its reply is shown. */
const stamped = new Set<string>()

/** A publication the turn recorded, from the server's reply; in a reply of this session its stamp presses in once. */
export function PublicationCard({ publication, isFresh }: { publication: Publication; isFresh: boolean }) {
  const theme = useTheme()
  const [pressIn] = useState(() => isFresh && !stamped.has(publication.id))
  useEffect(() => {
    if (pressIn) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined)
    stamped.add(publication.id)
  }, [pressIn, publication.id])
  const deadline = publication.deadline ? `, срок сдачи ${formatDayTime(publication.deadline)}` : ''
  return (
    <View style={{ gap: theme.space.md }} testID="publication-card">
      <Stamp isFresh={pressIn} detail={formatDayTime(publication.published_at)} testID="stamp" />
      <Notice tone="success" title="Опубликовано" description={`${publication.title}, группа ${publication.group_id}${deadline}\nЗапись в журнале: ${publication.id}`}>
        <Button label="Открыть журнал публикаций" variant="ghost" size="sm" onPress={() => router.navigate('/more/publications')} />
      </Notice>
    </View>
  )
}

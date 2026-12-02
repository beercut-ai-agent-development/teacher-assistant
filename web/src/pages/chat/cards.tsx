// The cards under a reply, each from a part of the server's answer: the draft it saved, the files
// it made, the review of an attached work, and the publication it recorded. (The preview is the
// shared PreviewCard.) A card shows only what the server returned; the draft card reads the draft.
import { useRef, useState, type ReactNode } from 'react'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Card } from '@astryxdesign/core/Card'
import { Icon } from '@astryxdesign/core/Icon'
import { Link } from '@astryxdesign/core/Link'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { HStack, StackItem, VStack } from '@astryxdesign/core/Stack'
import { Table, type TableColumn } from '@astryxdesign/core/Table'
import { Text } from '@astryxdesign/core/Text'
import { ArrowDownTrayIcon, DocumentTextIcon, PresentationChartBarIcon } from '@heroicons/react/24/outline'
import { api } from '../../api/client'
import { useDraft } from '../../api/queries'
import type { Publication, ReplyDraft, ReplyFile, ReviewCriterion, ReviewReply } from '../../api/types'
import { formatBytes, formatDayTime } from '../../app/format'
import { draftKindLabel } from '../../app/labels'
import { saveBlob } from '../../app/saveFile'
import { useStampEntrance } from '../../motion/stamp'
import { PHONE_QUERY, useMediaPreference } from '../../motion/useMediaPreference'
import { criterionPoints } from './review'

/** The kind of a card, as an icon on a mint tile. */
function CardIcon({ icon }: { icon: typeof DocumentTextIcon }) {
  return (
    <HStack className="reload-card-icon" hAlign="center" vAlign="center" aria-hidden="true">
      <Icon icon={icon} color="inherit" />
    </HStack>
  )
}

/** A card's row: what it is beside its action; on a phone the action goes under it at full size. */
function CardRow({ icon, children, action }: { icon: ReactNode; children: ReactNode; action: ReactNode }) {
  const isPhone = useMediaPreference(PHONE_QUERY)
  const main = (
    <HStack gap={3} vAlign="center">
      {icon}
      <StackItem size="fill">{children}</StackItem>
      {!isPhone && action}
    </HStack>
  )
  if (!isPhone) return main
  return (
    <VStack gap={2} hAlign="start">
      {main}
      {action}
    </VStack>
  )
}

function DraftCardFrame({ title, kindLine, onOpen }: { title: ReactNode; kindLine: ReactNode; onOpen: () => void }) {
  return (
    <Card className="reload-card" padding={3} width="100%" role="group" aria-label="Черновик">
      <CardRow
        icon={<CardIcon icon={DocumentTextIcon} />}
        action={<Button label="Открыть" size="sm" onClick={onOpen} />}>
        <VStack gap={0.5}>
          <Text type="supporting" color="secondary">
            {kindLine}
          </Text>
          <Text weight="medium" wordBreak="break-word">
            {title}
          </Text>
        </VStack>
      </CardRow>
    </Card>
  )
}

/** A draft of the turn as the reply lists it: kind, title and the version the turn left. */
function ListedDraftCard({ draft, onOpen }: { draft: ReplyDraft; onOpen: () => void }) {
  return <DraftCardFrame title={draft.title} kindLine={`${draftKindLabel(draft.kind)}, версия ${draft.version}`} onOpen={onOpen} />
}

/** A draft named only by `draft_id`: the card reads it and shows its current version. */
function ReadDraftCard({ draftId, onOpen }: { draftId: string; onOpen: () => void }) {
  const draft = useDraft(draftId)
  // One frame in every state, so the card is the same element before and after the read.
  if (draft.isPending) return <DraftCardFrame title={<Skeleton height={20} />} kindLine="Черновик" onOpen={onOpen} />
  if (draft.error)
    return <DraftCardFrame title={`Черновик ${draftId}`} kindLine={`Не загрузился: ${draft.error.message}`} onOpen={onOpen} />
  return (
    <DraftCardFrame
      title={draft.data.current.title}
      kindLine={`${draftKindLabel(draft.data.kind)}, текущая версия ${draft.data.current.version}`}
      onOpen={onOpen}
    />
  )
}

export function DraftCard(props: { draft: ReplyDraft; onOpen: () => void } | { draftId: string; onOpen: () => void }) {
  return 'draft' in props ? <ListedDraftCard {...props} /> : <ReadDraftCard {...props} />
}

function FileRow({ file }: { file: ReplyFile }) {
  const [state, setState] = useState<{ isLoading: boolean; error: string | null }>({ isLoading: false, error: null })
  const download = async () => {
    if (state.isLoading) return
    setState({ isLoading: true, error: null })
    try {
      const { blob, filename } = await api.download(file.url)
      saveBlob(blob, filename)
      setState({ isLoading: false, error: null })
    } catch (error) {
      setState({ isLoading: false, error: error instanceof Error ? error.message : 'Файл не скачан.' })
    }
  }
  return (
    <VStack gap={1}>
      <CardRow
        icon={<CardIcon icon={PresentationChartBarIcon} />}
        action={
          <Button
            label="Скачать"
            size="sm"
            icon={<Icon icon={ArrowDownTrayIcon} size="sm" />}
            isLoading={state.isLoading}
            onClick={() => void download()}
          />
        }>
        <VStack gap={0.5}>
          <Text weight="medium" wordBreak="break-word">
            {file.name}
          </Text>
          <Text type="supporting" color="secondary">
            {formatBytes(file.size)}
          </Text>
        </VStack>
      </CardRow>
      {state.error && <Text color="secondary">Файл не скачан: {state.error}</Text>}
    </VStack>
  )
}

export function FilesCard({ files }: { files: readonly ReplyFile[] }) {
  return (
    <Card className="reload-card" padding={3} width="100%" role="group" aria-label="Файлы">
      <VStack gap={3}>
        {files.map(file => (
          <FileRow key={file.id} file={file} />
        ))}
        <Text type="supporting" color="secondary">
          Файл также есть в разделе <Link href="/files">«Файлы»</Link>.
        </Text>
      </VStack>
    </Card>
  )
}

type CriterionRow = ReviewCriterion & { key: string } & Record<string, unknown>

/** The criteria of a review as rows; the wide form adds what was found and the advice. */
export function ReviewTable({ review, isDetailed = false }: { review: ReviewReply; isDetailed?: boolean }) {
  const rows: CriterionRow[] = review.criteria.map((c, i) => ({ ...c, key: `${i}` }))
  const columns: TableColumn<CriterionRow>[] = [
    {
      key: 'criterion',
      header: 'Критерий',
      renderCell: row =>
        isDetailed ? (
          <VStack gap={1}>
            <Text weight="medium" wordBreak="break-word">
              {row.criterion}
            </Text>
            {row.fragment && (
              <Text type="supporting" color="secondary" wordBreak="break-word">
                Найдено: {row.fragment}
              </Text>
            )}
            {row.found === false && !row.fragment && (
              <Text type="supporting" color="secondary">
                Не найдено
              </Text>
            )}
            {row.advice && (
              <Text type="supporting" wordBreak="break-word">
                {row.advice}
              </Text>
            )}
          </VStack>
        ) : (
          <Text wordBreak="break-word">{row.criterion}</Text>
        ),
    },
    {
      key: 'points',
      header: 'Баллы',
      renderCell: row => (
        <Text hasTabularNumbers color={row.points === null ? 'secondary' : undefined}>
          {criterionPoints(row)}
        </Text>
      ),
    },
  ]
  return (
    <VStack gap={2}>
      <Table data={rows} columns={columns} idKey="key" density="compact" verticalAlign="top" />
      <Text weight="semibold" hasTabularNumbers>
        Предложено баллов: {review.points} из {review.maximum}
      </Text>
    </VStack>
  )
}

export function ReviewCard({ review, onOpen }: { review: ReviewReply; onOpen: () => void }) {
  return (
    <Card className="reload-card" padding={3} width="100%" role="group" aria-label="Отзыв на работу">
      <VStack gap={3}>
        <ReviewTable review={review} />
        <HStack gap={2} wrap="wrap" vAlign="center">
          <Button label="Открыть отзыв" size="sm" onClick={onOpen} />
          <Text type="supporting" color="secondary">
            Отзыв остаётся черновиком: студенту он не публикуется.
          </Text>
        </HStack>
      </VStack>
    </Card>
  )
}

/** A publication the turn recorded; in a reply of this session (`isFresh`) its stamp presses in once. */
export function PublicationCard({ publication, isFresh }: { publication: Publication; isFresh: boolean }) {
  const stampRef = useRef<HTMLElement>(null)
  useStampEntrance(stampRef, isFresh ? publication.id : null)
  return (
    <VStack ref={stampRef} data-stamp="" width="100%">
      <Banner
        status="success"
        title="Опубликовано"
        description={
          <VStack gap={0.5}>
            <Text wordBreak="break-word">
              {publication.title}, группа {publication.group_id}
              {publication.deadline ? `, срок сдачи ${formatDayTime(publication.deadline)}` : ''}
            </Text>
            <Text color="secondary">Запись в журнале: {publication.id}</Text>
          </VStack>
        }
        endContent={<Link href="/publications">Открыть журнал публикаций</Link>}
      />
    </VStack>
  )
}

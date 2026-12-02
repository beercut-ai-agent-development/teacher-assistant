// «Работы»: the student works the teacher uploaded (Astryx `table-page` template: a block of
// facts — here the upload — over a flat table). A work is uploaded as a file or pasted text,
// opened in a drawer, and «Проверить» opens the conversation with the work attached.
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Card } from '@astryxdesign/core/Card'
import { CodeBlock } from '@astryxdesign/core/CodeBlock'
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { Layout, LayoutContent } from '@astryxdesign/core/Layout'
import { Link } from '@astryxdesign/core/Link'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { Table, pixel, proportional, type TableColumn } from '@astryxdesign/core/Table'
import { Text } from '@astryxdesign/core/Text'
import { InboxArrowDownIcon } from '@heroicons/react/24/outline'
import { useSubmission, useSubmissions } from '../../api/queries'
import type { SubmissionInfo } from '../../api/types'
import { ScreenFrame } from '../../app/ScreenFrame'
import { openChatWithWork } from '../../app/attachedWork'
import { formatBytes, formatDayTime } from '../../app/format'
import { LoadFailed, LoadingRows } from '../../components/states'
import { WorkUpload } from '../../components/WorkUpload'
import { NARROW_QUERY, useMediaPreference } from '../../motion/useMediaPreference'

type SubmissionRow = SubmissionInfo & Record<string, unknown>

function UploadForm({ onCheck }: { onCheck: (id: string) => void }) {
  const [uploaded, setUploaded] = useState<SubmissionInfo | null>(null)
  return (
    <Card padding={4} width="100%">
      <VStack gap={4}>
        <VStack gap={1}>
          <Heading level={2}>Загрузить работу</Heading>
          <Text type="supporting" color="secondary">
            Файл .sql или .txt до 64 КБ в кодировке UTF-8, или текст работы целиком.
          </Text>
        </VStack>
        {uploaded && (
          <Banner
            status="success"
            title={`Загружено: ${uploaded.name}`}
            description={formatBytes(uploaded.size)}
            endContent={<Button label="Проверить в чате" size="sm" onClick={() => onCheck(uploaded.id)} />}
          />
        )}
        <WorkUpload panelId="submission-upload-panel" onUploaded={setUploaded} onEdit={() => setUploaded(null)} />
      </VStack>
    </Card>
  )
}

function SubmissionDrawer({ submission, onClose, onCheck }: { submission: SubmissionInfo | null; onClose: () => void; onCheck: (id: string) => void }) {
  const detail = useSubmission(submission?.id ?? null)
  const close = (isOpen: boolean) => !isOpen && onClose()
  return (
    <Drawer isOpen={submission !== null} onOpenChange={close} label="Работа" width={720} experimental={{ isFullWidthOnMobile: true }}>
      {submission && (
        <Layout
          header={
            <DrawerHeader
              title={submission.name}
              subtitle={`${formatBytes(submission.size)}, загружена ${formatDayTime(submission.created_at)}`}
              onOpenChange={close}
            />
          }
          content={
            <LayoutContent>
              <VStack gap={4}>
                <HStack>
                  <Button label="Проверить в чате" variant="primary" onClick={() => onCheck(submission.id)} />
                </HStack>
                {detail.isPending ? (
                  <Skeleton height={240} />
                ) : detail.error ? (
                  <Banner status="error" title="Текст работы не загрузился" description={detail.error.message} />
                ) : (
                  <CodeBlock
                    code={detail.data.text}
                    language={submission.name.toLowerCase().endsWith('.sql') ? 'sql' : 'plaintext'}
                    title={submission.name}
                    hasLineNumbers
                    isWrapped
                    width="100%"
                    data-testid="submission-text"
                  />
                )}
              </VStack>
            </LayoutContent>
          }
        />
      )}
    </Drawer>
  )
}

export function SubmissionsPage() {
  const navigate = useNavigate()
  const submissions = useSubmissions()
  const isNarrow = useMediaPreference(NARROW_QUERY)
  const [open, setOpen] = useState<SubmissionInfo | null>(null)
  const rows = useMemo(() => (submissions.data?.submissions ?? []) as SubmissionRow[], [submissions.data])
  const check = (id: string) => openChatWithWork(navigate, id)

  const nameCell = (s: SubmissionInfo) => (
    <VStack gap={0.5} hAlign="start">
      <Link onClick={() => setOpen(s)} weight="medium" label={`Открыть ${s.name}`}>
        {s.name}
      </Link>
      {isNarrow && (
        <Text type="supporting" color="secondary">
          {formatBytes(s.size)}, {formatDayTime(s.created_at)}
        </Text>
      )}
    </VStack>
  )
  const checkButton = (s: SubmissionInfo, size: 'sm' | 'lg') => (
    <Button label={`Проверить ${s.name}`} size={size} onClick={() => check(s.id)}>
      Проверить
    </Button>
  )
  const actions = (s: SubmissionInfo) => <HStack hAlign="end">{checkButton(s, 'sm')}</HStack>

  const columns: TableColumn<SubmissionRow>[] = isNarrow
    ? [
        // One column: «Проверить» under the name, full label and a touch-sized target.
        {
          key: 'name',
          header: 'Работа',
          width: proportional(1),
          renderCell: s => (
            <VStack gap={2} hAlign="start">
              {nameCell(s)}
              {checkButton(s, 'lg')}
            </VStack>
          ),
        },
      ]
    : [
        { key: 'name', header: 'Работа', width: proportional(2), renderCell: nameCell },
        { key: 'size', header: 'Размер', width: pixel(120), renderCell: s => <Text hasTabularNumbers>{formatBytes(s.size)}</Text> },
        {
          key: 'created_at',
          header: 'Загружена',
          width: pixel(170),
          renderCell: s => <Text hasTabularNumbers color="secondary">{formatDayTime(s.created_at)}</Text>,
        },
        { key: 'id', header: '', width: pixel(140), renderCell: actions },
      ]

  let table
  if (submissions.isPending) {
    table = <LoadingRows label="Загружаю работы" rows={2} padding={0} />
  } else if (submissions.error) {
    table = <LoadFailed title="Не удалось загрузить работы" error={submissions.error} onRetry={() => void submissions.refetch()} padding={0} />
  } else {
    table = (
      <Table<SubmissionRow>
        data={rows}
        columns={columns}
        idKey="id"
        density="spacious"
        dividers="rows"
        verticalAlign="middle"
        hasHover
        emptyState={
          <EmptyState
            headingLevel={3}
            icon={<Icon icon={InboxArrowDownIcon} size="lg" />}
            title="Работ пока нет"
            description="Загрузите файл студента выше или прикрепите работу к сообщению в чате."
          />
        }
      />
    )
  }

  return (
    <ScreenFrame
      title="Работы"
      description="Работы студентов для проверки по критериям курса"
      contentWidth={1200}>
      <VStack gap={8}>
        <UploadForm onCheck={check} />
        <VStack gap={2}>
          <Heading level={2}>Загруженные работы</Heading>
          {table}
        </VStack>
      </VStack>
      <SubmissionDrawer submission={open} onClose={() => setOpen(null)} onCheck={check} />
    </ScreenFrame>
  )
}

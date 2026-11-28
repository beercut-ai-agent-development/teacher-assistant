// «Файлы»: presentations the assistant generated (Astryx `table` template). A file is fetched with
// the bearer header and saved from a blob under its own sanitised name.
import { useMemo, useState } from 'react'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { Icon } from '@astryxdesign/core/Icon'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { Table, pixel, proportional, type TableColumn } from '@astryxdesign/core/Table'
import { Text } from '@astryxdesign/core/Text'
import { PresentationChartBarIcon } from '@heroicons/react/24/outline'
import { api } from '../../api/client'
import { useFiles, useMe } from '../../api/queries'
import type { CourseInfo, StoredFile } from '../../api/types'
import { ScreenFrame } from '../../app/ScreenFrame'
import { formatBytes, formatDayTime, plural } from '../../app/format'
import { saveBlob } from '../../app/saveFile'
import { NARROW_QUERY, useMediaPreference } from '../../motion/useMediaPreference'

type FileRow = StoredFile & Record<string, unknown>

const KIND_LABELS: Record<string, string> = { pptx: 'Презентация PowerPoint' }

function courseTitle(courses: CourseInfo[], id: string) {
  return courses.find(course => course.id === id)?.title ?? id
}

export function FilesPage() {
  const files = useFiles()
  const me = useMe()
  const courses = me.data?.courses ?? []
  const isNarrow = useMediaPreference(NARROW_QUERY)
  const rows = useMemo(() => (files.data?.files ?? []) as FileRow[], [files.data])
  const [downloading, setDownloading] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)

  const download = async (file: StoredFile) => {
    if (downloading) return
    setDownloading(file.id)
    setFailure(null)
    try {
      const { blob, filename } = await api.download(`/api/files/${encodeURIComponent(file.id)}`)
      saveBlob(blob, filename)
    } catch (error) {
      setFailure(`«${file.name}» не скачан. ${error instanceof Error ? error.message : ''}`.trim())
    } finally {
      setDownloading(null)
    }
  }

  const nameCell = (file: StoredFile) => (
    <VStack gap={0.5}>
      <Text weight="medium" wordBreak="break-word">
        {file.name}
      </Text>
      <Text type="supporting" color="secondary">
        {isNarrow
          ? `${courseTitle(courses, file.course_id)}, ${formatBytes(file.size)}, ${formatDayTime(file.created_at)}`
          : (KIND_LABELS[file.kind] ?? file.kind)}
      </Text>
    </VStack>
  )
  const downloadCell = (file: StoredFile) => (
    <HStack hAlign="end">
      <Button
        label={`Скачать ${file.name}`}
        size="sm"
        isLoading={downloading === file.id}
        isDisabled={downloading !== null && downloading !== file.id}
        onClick={() => void download(file)}>
        Скачать
      </Button>
    </HStack>
  )

  const columns: TableColumn<FileRow>[] = isNarrow
    ? [
        { key: 'name', header: 'Файл', width: proportional(1), renderCell: nameCell },
        { key: 'id', header: '', width: pixel(120), renderCell: downloadCell },
      ]
    : [
        { key: 'name', header: 'Файл', width: proportional(3), renderCell: nameCell },
        { key: 'course_id', header: 'Курс', width: proportional(2), renderCell: f => <Text>{courseTitle(courses, f.course_id)}</Text> },
        { key: 'size', header: 'Размер', width: pixel(110), renderCell: f => <Text hasTabularNumbers>{formatBytes(f.size)}</Text> },
        {
          key: 'created_at',
          header: 'Создан',
          width: pixel(170),
          renderCell: f => <Text hasTabularNumbers color="secondary">{formatDayTime(f.created_at)}</Text>,
        },
        { key: 'id', header: '', width: pixel(130), renderCell: downloadCell },
      ]

  let content
  if (files.isPending) {
    content = (
      <VStack gap={3} padding={6} role="status" aria-busy="true" aria-label="Загружаю файлы">
        <Skeleton height={48} />
        <Skeleton height={48} />
      </VStack>
    )
  } else if (files.error) {
    content = (
      <VStack padding={6}>
        <Banner
          status="error"
          title="Не удалось загрузить файлы"
          description={files.error.message}
          endContent={<Button label="Повторить" size="sm" onClick={() => void files.refetch()} />}
        />
      </VStack>
    )
  } else {
    content = (
      <VStack paddingInline={4} gap={4}>
        {failure && <Banner status="error" title="Файл не скачан" description={failure} isDismissable onDismiss={() => setFailure(null)} />}
        <Table<FileRow>
          data={rows}
          columns={columns}
          idKey="id"
          density="spacious"
          dividers="rows"
          verticalAlign="middle"
          hasHover
          emptyState={
            <EmptyState
              headingLevel={2}
              icon={<Icon icon={PresentationChartBarIcon} size="lg" />}
              title="Файлов пока нет"
              description="Попросите в чате сделать слайды, например «Сделай слайды по JOIN для ИС-21»."
              actions={<Button label="Открыть чат" href="/" />}
            />
          }
        />
      </VStack>
    )
  }

  const count = rows.length
  return (
    <ScreenFrame
      title="Файлы"
      description={
        files.data && count
          ? `${count} ${plural(count, ['файл', 'файла', 'файлов'])}: презентации, которые сделал помощник`
          : 'Презентации, которые сделал помощник'
      }
      contentPadding={0}>
      {content}
    </ScreenFrame>
  )
}

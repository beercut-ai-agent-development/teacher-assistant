// «Журнал действий»: the stand's audit log for the jury (Astryx `table` template). Only what the
// API returns is shown: time, tool, status, code, request and trace identifiers; there are no texts.
import { useMemo } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { Icon } from '@astryxdesign/core/Icon'
import { VStack } from '@astryxdesign/core/Stack'
import { Table, pixel, proportional, type TableColumn } from '@astryxdesign/core/Table'
import { Text } from '@astryxdesign/core/Text'
import { Token } from '@astryxdesign/core/Token'
import { ClipboardDocumentListIcon } from '@heroicons/react/24/outline'
import { AUDIT_LIMIT, useAudit } from '../../api/queries'
import type { AuditRecord } from '../../api/types'
import { ScreenFrame } from '../../app/ScreenFrame'
import { formatLogTime, plural } from '../../app/format'
import { auditStatusLabel, toolLabel } from '../../app/labels'
import { LoadFailed, LoadingRows } from '../../components/states'
import { NARROW_QUERY, useMediaPreference } from '../../motion/useMediaPreference'

type AuditRow = AuditRecord & Record<string, unknown>

const time = (r: AuditRecord) => <Text hasTabularNumbers>{formatLogTime(r.ts)}</Text>
const tool = (r: AuditRecord) => (
  <VStack gap={0.5}>
    <Text weight="medium">{toolLabel(r.tool)}</Text>
    <Text type="code" color="secondary">
      {r.tool}
    </Text>
  </VStack>
)
// A refusal or failure carries the red pen; a completed call is plain text.
const status = (r: AuditRecord) =>
  r.status === 'ok' ? <Text>{auditStatusLabel(r.status)}</Text> : <Token label={auditStatusLabel(r.status)} size="sm" color="red" />
const code = (r: AuditRecord) =>
  r.detail_code ? (
    <Text type="code" wordBreak="break-all">
      {r.detail_code}
    </Text>
  ) : (
    <Text color="secondary">—</Text>
  )
// The request and trace identifiers; one line when the server gave both the same value (a call
// outside the conversation). `isLabelled` names them where no column header does.
const ids = (r: AuditRecord, isLabelled = false) => {
  const line = (label: string, value: string) => (
    <Text type="code" color="secondary" wordBreak="break-all">
      {isLabelled ? `${label}: ${value}` : value}
    </Text>
  )
  return (
    <VStack gap={0.5}>
      {r.request_id === r.trace_id ? (
        line('Запрос и трасса', r.request_id)
      ) : (
        <>
          {line('Запрос', r.request_id)}
          {line('Трасса', r.trace_id)}
        </>
      )}
    </VStack>
  )
}

const wide: TableColumn<AuditRow>[] = [
  { key: 'ts', header: 'Время', width: pixel(170), renderCell: time },
  { key: 'tool', header: 'Инструмент', width: proportional(2), renderCell: tool },
  { key: 'status', header: 'Статус', width: pixel(150), renderCell: status },
  { key: 'detail_code', header: 'Код', width: proportional(2), renderCell: code },
  { key: 'request_id', header: 'Запрос и трасса', width: pixel(190), renderCell: r => ids(r) },
]

const narrow: TableColumn<AuditRow>[] = [
  {
    key: 'tool',
    header: 'Действие',
    width: proportional(1),
    renderCell: r => (
      <VStack gap={1}>
        {tool(r)}
        <Text type="supporting" color="secondary">
          {formatLogTime(r.ts)}, {auditStatusLabel(r.status)}
          {r.detail_code ? `, ${r.detail_code}` : ''}
        </Text>
        {ids(r, true)}
      </VStack>
    ),
  },
]

export function AuditPage() {
  const audit = useAudit()
  const isNarrow = useMediaPreference(NARROW_QUERY)
  const rows = useMemo(() => (audit.data?.records ?? []) as AuditRow[], [audit.data])
  const count = rows.length

  let content
  if (audit.isPending) {
    content = <LoadingRows label="Загружаю журнал действий" />
  } else if (audit.error) {
    content = <LoadFailed title="Не удалось загрузить журнал действий" error={audit.error} onRetry={() => void audit.refetch()} />
  } else {
    content = (
      <VStack paddingInline={4}>
        <Table<AuditRow>
          data={rows}
          columns={isNarrow ? narrow : wide}
          idKey="id"
          density="balanced"
          dividers="rows"
          verticalAlign="top"
          hasHover
          emptyState={
            <EmptyState
              headingLevel={2}
              icon={<Icon icon={ClipboardDocumentListIcon} size="lg" />}
              title="Журнал действий пуст"
              description="Каждый вызов инструмента помощника появится здесь. Задайте вопрос в чате."
              actions={<Button label="Открыть чат" href="/" />}
            />
          }
        />
      </VStack>
    )
  }

  return (
    <ScreenFrame
      title="Журнал действий"
      description={
        audit.data
          ? count
            ? `${count} ${plural(count, ['запись', 'записи', 'записей'])}${count >= AUDIT_LIMIT ? `, последние ${AUDIT_LIMIT}` : ''}. Только идентификаторы, статусы и коды, без текстов`
            : 'Записей нет'
          : 'Вызовы инструментов помощника: только идентификаторы, статусы и коды, без текстов'
      }
      actions={<Button label="Обновить" variant="secondary" isLoading={audit.isFetching && !audit.isPending} onClick={() => void audit.refetch()} />}
      contentPadding={0}>
      {content}
    </ScreenFrame>
  )
}

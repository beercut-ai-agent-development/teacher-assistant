// «Журнал действий»: the stand's audit log. Only what the API returns: time, tool (its Russian
// name), status, code, request and trace identifiers; never texts.
import { Stack } from 'expo-router'
import { FlatList, RefreshControl, View } from 'react-native'

import { AUDIT_LIMIT, useAudit } from '@/api/queries'
import type { AuditRecord } from '@/api/types'
import { formatLogTime, plural } from '@/lib/format'
import { auditStatusLabel, toolLabel } from '@/lib/labels'
import { useTabBarInset } from '@/navigation/tab-bar-inset'
import { useTheme } from '@/theme'
import { AppText, Button, EmptyView, ErrorView, LoadingView, usePullRefresh } from '@/ui'

function AuditRow({ record }: { record: AuditRecord }) {
  const theme = useTheme()
  const isOk = record.status === 'ok'
  const ids = record.request_id === record.trace_id ? `Запрос и трасса: ${record.request_id}` : `Запрос: ${record.request_id}\nТрасса: ${record.trace_id}`
  return (
    <View
      testID={`audit-${record.id}`}
      accessible
      accessibilityLabel={`${formatLogTime(record.ts)}, ${toolLabel(record.tool)}, ${auditStatusLabel(record.status)}${record.detail_code ? `, код ${record.detail_code}` : ''}`}
      style={{
        paddingHorizontal: theme.space.lg,
        paddingVertical: theme.space.md,
        gap: theme.space.xxs,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.hairline,
      }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: theme.space.sm }}>
        <AppText variant="caption" tone="graphite" tabular>
          {formatLogTime(record.ts)}
        </AppText>
        <AppText variant="bodyStrong" style={{ flexShrink: 1 }}>
          {toolLabel(record.tool)}
        </AppText>
        <AppText variant="caption" tone={isOk ? 'graphite' : 'redPen'} style={isOk ? null : { fontFamily: theme.fonts.uiMedium }}>
          {auditStatusLabel(record.status)}
        </AppText>
      </View>
      <AppText variant="mono" tone={record.detail_code ? 'ink' : 'graphite'} style={{ fontSize: 13 }}>
        {record.detail_code ? `${record.tool} · ${record.detail_code}` : record.tool}
      </AppText>
      <AppText variant="mono" tone="graphite" style={{ fontSize: 12, lineHeight: 17 }} selectable>
        {ids}
      </AppText>
    </View>
  )
}

export default function AuditScreen() {
  const theme = useTheme()
  const tabBarInset = useTabBarInset()
  const audit = useAudit()
  const pull = usePullRefresh(audit.refetch)
  const rows = audit.data?.records ?? []
  const count = rows.length

  let empty
  if (audit.isPending) empty = <LoadingView label="Загружаю журнал действий" />
  else if (audit.error) {
    empty = <ErrorView title="Не удалось загрузить журнал действий" error={audit.error} onRetry={() => void audit.refetch()} isRetrying={audit.isFetching} />
  } else {
    empty = (
      <EmptyView
        testID="audit-empty"
        icon="list-outline"
        title="Журнал действий пуст"
        description="Каждый вызов инструмента помощника появится здесь. Задайте вопрос в чате."
      />
    )
  }

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Button label="Обновить" variant="ghost" isLoading={audit.isFetching && !audit.isPending} onPress={() => void audit.refetch()} />
          ),
        }}
      />
      <FlatList
        style={{ backgroundColor: theme.colors.paper }}
        contentContainerStyle={{ flexGrow: 1, paddingBottom: tabBarInset }}
        data={audit.error ? [] : rows}
        keyExtractor={item => String(item.id)}
        ListHeaderComponent={
          audit.data ? (
            <AppText variant="caption" tone="graphite" style={{ padding: theme.space.lg, paddingBottom: theme.space.sm }}>
              {count
                ? `${count} ${plural(count, ['запись', 'записи', 'записей'])}${count >= AUDIT_LIMIT ? `, последние ${AUDIT_LIMIT}` : ''}. Только идентификаторы, статусы и коды, без текстов`
                : 'Записей нет'}
            </AppText>
          ) : undefined
        }
        ListEmptyComponent={empty}
        refreshControl={<RefreshControl {...pull} tintColor={theme.colors.blue} />}
        renderItem={({ item }) => <AuditRow record={item} />}
      />
    </>
  )
}

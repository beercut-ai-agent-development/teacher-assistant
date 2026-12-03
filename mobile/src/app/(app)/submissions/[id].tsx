// One work: «Проверить в чате» and its text in JetBrains Mono with line numbers. A long line
// scrolls sideways inside its block; the screen never gets wider than the phone.
import { useLocalSearchParams } from 'expo-router'
import { ScrollView, StyleSheet, View } from 'react-native'

import { useSubmission } from '@/api/queries'
import { openChatWithWork } from '@/lib/attachedWork'
import { formatBytes, formatDayTime } from '@/lib/format'
import { useTabBarInset } from '@/navigation/tab-bar-inset'
import { useTheme } from '@/theme'
import { AppText, Button, ErrorView, LoadingView } from '@/ui'

export default function SubmissionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const theme = useTheme()
  const tabBarInset = useTabBarInset()
  const submission = useSubmission(id)

  if (submission.isPending) return <LoadingView label="Загружаю работу" />
  if (submission.error) {
    return <ErrorView title="Текст работы не загрузился" error={submission.error} onRetry={() => void submission.refetch()} isRetrying={submission.isFetching} />
  }
  const work = submission.data
  const lines = work.text.replace(/\r\n?/g, '\n').split('\n')
  // A file that ends with a line break has no empty last line to number.
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  const digits = String(lines.length).length

  return (
    <ScrollView
      style={{ backgroundColor: theme.colors.paper }}
      contentContainerStyle={{ padding: theme.space.lg, gap: theme.space.lg, paddingBottom: theme.space.xxl + tabBarInset }}>
      <View style={{ gap: theme.space.xxs }}>
        <AppText variant="heading" accessibilityRole="header">
          {work.name}
        </AppText>
        <AppText variant="caption" tone="graphite">
          {`${formatBytes(work.size)}, загружена ${formatDayTime(work.created_at)}`}
        </AppText>
      </View>
      <Button label="Проверить в чате" icon="chatbubbles-outline" onPress={() => openChatWithWork(work.id)} />
      <ScrollView
        horizontal
        testID="submission-text"
        style={[styles.code, { backgroundColor: theme.colors.surface, borderColor: theme.colors.hairline }]}
        contentContainerStyle={{ padding: theme.space.md }}>
        {/* Two texts side by side, not a View per line: a 64 KiB work stays two text runs, and the
            work's own text is one selection (the numbers are not copied with it). */}
        <View style={styles.columns}>
          <AppText
            variant="mono"
            tone="graphite"
            style={{ width: digits * 9 + 12 }}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants">
            {lines.map((_, index) => index + 1).join('\n')}
          </AppText>
          <AppText variant="mono" selectable testID="submission-code" accessibilityLabel={`Текст работы ${work.name}`}>
            {lines.join('\n')}
          </AppText>
        </View>
      </ScrollView>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  code: { borderWidth: 1 },
  columns: { flexDirection: 'row' },
})

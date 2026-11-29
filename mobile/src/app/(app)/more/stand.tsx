// «Стенд»: the reset of the demo set (with a confirmation), the simulated failures, the model
// quota and the stand time. A switch shows the server's state: the answer of the request, never
// the position the finger left it in.
import { useQueryClient } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { ActivityIndicator, ScrollView, StyleSheet, Switch, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useDemoFlags, useHealth, useModelUsage, useResetDemo, useSetDemoFlag, type FlagName } from '@/api/queries'
import { CountingNumber } from '@/components'
import { formatNumber, formatStandTime, isoOffset } from '@/lib/format'
import { forgetAllEdits } from '@/lib/unsavedEdits'
import { useSession } from '@/session'
import { useTheme } from '@/theme'
import { AppText, Button, ErrorView, LoadingView, Notice } from '@/ui'

const SWITCHES: { name: FlagName; label: string; description: string }[] = [
  {
    name: 'schedule_down',
    label: 'Расписание недоступно',
    description:
      'Сервис расписания отвечает ошибкой: экран «Расписание» и вопросы о занятиях в чате скажут, что источник недоступен.',
  },
  {
    name: 'materials_down',
    label: 'Материалы недоступны',
    description:
      'Поиск по материалам курса отвечает ошибкой: помощник скажет, что материалы недоступны, и не станет отвечать без них.',
  },
  {
    name: 'pdf_conflict',
    label: 'Требование PDF к практике 4',
    description:
      'Добавляет в курс «Базы данных» документ «Дополнение к практике 4», который требует сдавать PDF вместо SQL-файла: так проверяется ответ на противоречивые требования.',
  },
]

function Section({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  const theme = useTheme()
  return (
    <View style={{ gap: theme.space.md, paddingVertical: theme.space.xl, borderBottomWidth: 1, borderBottomColor: theme.colors.hairline }}>
      <View style={{ gap: theme.space.xxs }}>
        <AppText variant="heading" accessibilityRole="header">
          {title}
        </AppText>
        <AppText variant="caption" tone="graphite">
          {description}
        </AppText>
      </View>
      {children}
    </View>
  )
}

function ResetSection() {
  const theme = useTheme()
  const reset = useResetDemo()
  const { signOut } = useSession()
  const queryClient = useQueryClient()
  const [isConfirming, setIsConfirming] = useState(false)

  const run = () => {
    reset.mutate(undefined, {
      onSuccess: () => {
        // The server ended every session, this one included.
        forgetAllEdits()
        queryClient.clear()
        signOut()
      },
      onError: () => setIsConfirming(false),
    })
  }

  return (
    <Section title="Демо-набор" description="Возвращает стенд к исходному состоянию: курсы, расписание и материалы такие же, как в начале показа.">
      {isConfirming ? (
        <Notice
          tone="error"
          title="Сбросить демо-набор?"
          description="Пропадут черновики, публикации, диалоги, загруженные работы и файлы. Сессии на сервере закончатся: все выйдут из системы, и войти нужно будет заново.">
          <Button label="Сбросить" variant="danger" isLoading={reset.isPending} onPress={run} />
          <Button label="Не сбрасывать" variant="secondary" disabled={reset.isPending} onPress={() => setIsConfirming(false)} />
        </Notice>
      ) : (
        <Button label="Сбросить демо-набор" variant="danger" icon="refresh-outline" onPress={() => setIsConfirming(true)} />
      )}
      {reset.error ? <Notice tone="error" title="Стенд не сброшен" description={reset.error.message} /> : null}
      <View style={{ height: theme.space.xxs }} />
    </Section>
  )
}

function FailureSwitches() {
  const theme = useTheme()
  const flags = useDemoFlags()
  const setFlag = useSetDemoFlag()
  const pending = setFlag.isPending ? setFlag.variables?.name : null

  if (flags.isPending) return <LoadingView label="Загружаю переключатели" />
  if (flags.error && !flags.data) {
    return <ErrorView title="Не удалось прочитать переключатели" error={flags.error} onRetry={() => void flags.refetch()} isRetrying={flags.isFetching} />
  }
  const values = flags.data.flags
  return (
    <View style={{ gap: theme.space.lg }}>
      {SWITCHES.map(item => (
        <View key={item.name} style={[styles.switchRow, { gap: theme.space.md }]}>
          <View style={styles.flex}>
            <AppText variant="bodyStrong" nativeID={`flag-${item.name}`}>
              {item.label}
            </AppText>
            <AppText variant="caption" tone="graphite">
              {item.description}
            </AppText>
          </View>
          <View style={[styles.control, { minHeight: theme.touchTarget }]}>
            {pending === item.name ? <ActivityIndicator color={theme.colors.blue} accessibilityLabel="Сервер меняет переключатель" /> : null}
            <Switch
              testID={`flag-${item.name}`}
              accessibilityLabel={item.label}
              accessibilityHint={item.description}
              value={values[item.name]}
              disabled={pending !== null}
              onValueChange={value => setFlag.mutate({ name: item.name, value })}
              trackColor={{ false: theme.colors.controlBorder, true: theme.colors.blue }}
              ios_backgroundColor={theme.colors.controlBorder}
            />
          </View>
        </View>
      ))}
      {setFlag.error ? <Notice tone="error" title="Переключатель не изменён" description={setFlag.error.message} /> : null}
    </View>
  )
}

function ModelQuota() {
  const theme = useTheme()
  const usage = useModelUsage()
  if (usage.isPending) return <LoadingView label="Загружаю квоту" />
  if (usage.error) return <Notice tone="error" title="Квота не загрузилась" description={usage.error.message} />
  const data = usage.data
  if (data.offline) {
    return (
      <View style={{ gap: theme.space.xxs }}>
        <AppText variant="bodyStrong">Офлайн-режим</AppText>
        <AppText tone="graphite">Модель работает без шлюза: ответы детерминированные, квота не расходуется.</AppText>
      </View>
    )
  }
  if (!data.configured) {
    return (
      <View style={{ gap: theme.space.xxs }}>
        <AppText variant="bodyStrong">Модель не настроена</AppText>
        <AppText tone="graphite">Ключ шлюза не задан: помощник сохраняет данные и черновики, но связный текст не пишет.</AppText>
      </View>
    )
  }
  if (data.remaining === null && data.remaining_tokens === null) return <AppText tone="graphite">Шлюз не сообщил остаток квоты.</AppText>
  return (
    <View style={{ gap: theme.space.md }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.xl }}>
        {data.remaining !== null ? (
          <View>
            <AppText variant="caption" tone="graphite">
              Запросов осталось
            </AppText>
            <CountingNumber value={data.remaining} label="Запросов осталось" />
          </View>
        ) : null}
        {data.remaining_tokens !== null ? (
          <View>
            <AppText variant="caption" tone="graphite">
              Токенов осталось
            </AppText>
            <CountingNumber value={data.remaining_tokens} label="Токенов осталось" />
          </View>
        ) : null}
      </View>
      {data.used !== null || data.tokens !== null ? (
        <AppText variant="caption" tone="graphite">
          {[
            data.used !== null ? `Использовано запросов: ${formatNumber(data.used)}` : null,
            data.tokens !== null ? `токенов: ${formatNumber(data.tokens)}` : null,
          ]
            .filter(Boolean)
            .join(', ')}
        </AppText>
      ) : null}
    </View>
  )
}

function StandTime() {
  const theme = useTheme()
  const health = useHealth()
  if (!health.data) return <LoadingView label="Загружаю время стенда" />
  const offset = isoOffset(health.data.now)
  return (
    <View style={{ gap: theme.space.xxs }}>
      <AppText variant="bodyStrong">{formatStandTime(health.data.now)}</AppText>
      <AppText tone="graphite">{`${offset ? `Часовой пояс стенда: UTC${offset}. ` : ''}Сроки и расписание считаются по этому времени.`}</AppText>
    </View>
  )
}

export default function StandScreen() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  return (
    <ScrollView
      style={{ backgroundColor: theme.colors.paper }}
      contentContainerStyle={{ paddingHorizontal: theme.space.lg, paddingBottom: insets.bottom + theme.space.xxl }}>
      <ResetSection />
      <Section title="Имитация сбоев" description="Каждый переключатель действует сразу и для всех, кто работает со стендом.">
        <FailureSwitches />
      </Section>
      <Section title="Квота модели" description="Сколько запросов и токенов осталось у команды, как сообщил шлюз.">
        <ModelQuota />
      </Section>
      <Section title="Время стенда" description="Стенд живёт по своим часам, а не по часам вашего телефона.">
        <StandTime />
      </Section>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  switchRow: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1, gap: 2 },
  control: { flexDirection: 'row', alignItems: 'center', gap: 8 },
})

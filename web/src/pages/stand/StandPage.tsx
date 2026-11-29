// «Стенд»: the controls of the demo stand, from the Astryx `settings` template (sections in one
// scrolling column, each a heading with a sentence beside its controls): the reset of the demo
// set, the simulated failures, the model quota and the stand time.
import { useState, type ReactNode } from 'react'
import { AlertDialog } from '@astryxdesign/core/AlertDialog'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Divider } from '@astryxdesign/core/Divider'
import { Grid } from '@astryxdesign/core/Grid'
import { Heading } from '@astryxdesign/core/Heading'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { Switch } from '@astryxdesign/core/Switch'
import { Text } from '@astryxdesign/core/Text'
import { useQueryClient } from '@tanstack/react-query'
import { useDemoFlags, useHealth, useModelUsage, useResetDemo, useSetDemoFlag, type FlagName } from '../../api/queries'
import { ScreenFrame } from '../../app/ScreenFrame'
import { formatNumber, formatStandTime, isoOffset } from '../../app/format'
import { useSession } from '../../app/session'
import { AnimatedNumber } from '../../components/AnimatedNumber'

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
  return (
    <Grid columns={{ minWidth: 280, max: 2 }} gap={8}>
      <VStack gap={1}>
        <Heading level={2}>{title}</Heading>
        <Text type="supporting" color="secondary">
          {description}
        </Text>
      </VStack>
      <VStack gap={4}>{children}</VStack>
    </Grid>
  )
}

function ResetSection() {
  const reset = useResetDemo()
  const { signOut } = useSession()
  const queryClient = useQueryClient()
  const [isOpen, setIsOpen] = useState(false)

  const run = () => {
    reset.mutate(undefined, {
      onSuccess: () => {
        setIsOpen(false)
        // The server ended every session, this one included.
        queryClient.clear()
        signOut()
      },
      onError: () => setIsOpen(false),
    })
  }

  return (
    <Section
      title="Демо-набор"
      description="Возвращает стенд к исходному состоянию: курсы, расписание и материалы такие же, как в начале показа.">
      <HStack>
        <Button label="Сбросить демо-набор" variant="destructive" onClick={() => setIsOpen(true)} />
      </HStack>
      {reset.error && <Banner status="error" title="Стенд не сброшен" description={reset.error.message} />}
      <AlertDialog
        isOpen={isOpen}
        onOpenChange={open => !reset.isPending && setIsOpen(open)}
        title="Сбросить демо-набор?"
        description="Пропадут черновики, публикации, диалоги, загруженные работы и файлы. Сессии на сервере закончатся: все выйдут из системы, и войти нужно будет заново."
        actionLabel="Сбросить"
        cancelLabel="Не сбрасывать"
        onAction={run}
        isActionLoading={reset.isPending}
        width={440}
      />
    </Section>
  )
}

function FailureSwitches() {
  const flags = useDemoFlags()
  const setFlag = useSetDemoFlag()
  const pending = setFlag.isPending ? setFlag.variables?.name : null

  if (flags.isPending) {
    return (
      <VStack gap={3} role="status" aria-busy="true" aria-label="Загружаю переключатели">
        <Skeleton height={40} />
        <Skeleton height={40} />
        <Skeleton height={40} />
      </VStack>
    )
  }
  if (flags.error) {
    return (
      <Banner
        status="error"
        title="Не удалось прочитать переключатели"
        description={flags.error.message}
        endContent={<Button label="Повторить" size="sm" onClick={() => void flags.refetch()} />}
      />
    )
  }
  return (
    <VStack gap={5}>
      {SWITCHES.map(item => (
        <Switch
          key={item.name}
          label={item.label}
          description={item.description}
          value={flags.data.flags[item.name]}
          isLoading={pending === item.name}
          isDisabled={pending !== null && pending !== item.name}
          onChange={value => setFlag.mutate({ name: item.name, value })}
        />
      ))}
      {setFlag.error && <Banner status="error" title="Переключатель не изменён" description={setFlag.error.message} />}
    </VStack>
  )
}

function ModelQuota() {
  const usage = useModelUsage()
  if (usage.isPending) return <Skeleton height={64} />
  if (usage.error) return <Banner status="error" title="Квота не загрузилась" description={usage.error.message} />
  const data = usage.data
  if (data.offline) {
    return (
      <VStack gap={1}>
        <Text weight="semibold">Офлайн-режим</Text>
        <Text color="secondary">Модель работает без шлюза: ответы детерминированные, квота не расходуется.</Text>
      </VStack>
    )
  }
  if (!data.configured) {
    return (
      <VStack gap={1}>
        <Text weight="semibold">Модель не настроена</Text>
        <Text color="secondary">Ключ шлюза не задан: помощник сохраняет данные и черновики, но связный текст не пишет.</Text>
      </VStack>
    )
  }
  if (data.remaining === null && data.remaining_tokens === null) {
    return <Text color="secondary">Шлюз не сообщил остаток квоты.</Text>
  }
  return (
    <VStack gap={3}>
      <HStack gap={10} wrap="wrap">
        {data.remaining !== null && (
          <VStack gap={0}>
            <Text type="supporting" color="secondary">
              Запросов осталось
            </Text>
            <AnimatedNumber value={data.remaining} label="Запросов осталось" />
          </VStack>
        )}
        {data.remaining_tokens !== null && (
          <VStack gap={0}>
            <Text type="supporting" color="secondary">
              Токенов осталось
            </Text>
            {/* The Design counts up the requests left; the tokens are a plain number beside them. */}
            <Text size="2xl" weight="semibold" hasTabularNumbers>
              {formatNumber(data.remaining_tokens)}
            </Text>
          </VStack>
        )}
      </HStack>
      {(data.used !== null || data.tokens !== null) && (
        <Text type="supporting" color="secondary">
          {[
            data.used !== null ? `Использовано запросов: ${formatNumber(data.used)}` : null,
            data.tokens !== null ? `токенов: ${formatNumber(data.tokens)}` : null,
          ]
            .filter(Boolean)
            .join(', ')}
        </Text>
      )}
    </VStack>
  )
}

function StandTime() {
  const health = useHealth()
  if (!health.data) return <Skeleton height={24} />
  const offset = isoOffset(health.data.now)
  return (
    <VStack gap={1}>
      <Text weight="semibold">{formatStandTime(health.data.now)}</Text>
      <Text color="secondary">
        {offset ? `Часовой пояс стенда: UTC${offset}. ` : ''}Сроки и расписание считаются по этому времени.
      </Text>
    </VStack>
  )
}

export function StandPage() {
  return (
    <ScreenFrame
      title="Стенд"
      description="Управление демонстрационным стендом для проверки сценариев"
      contentWidth={1040}>
      <VStack gap={6}>
        <ResetSection />
        <Divider />
        <Section
          title="Имитация сбоев"
          description="Каждый переключатель действует сразу и для всех, кто работает со стендом.">
          <FailureSwitches />
        </Section>
        <Divider />
        <Section title="Квота модели" description="Сколько запросов и токенов осталось у команды, как сообщил шлюз.">
          <ModelQuota />
        </Section>
        <Divider />
        <Section title="Время стенда" description="Стенд живёт по своим часам, а не по часам вашего компьютера.">
          <StandTime />
        </Section>
      </VStack>
    </ScreenFrame>
  )
}

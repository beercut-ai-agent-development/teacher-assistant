// The quiet line in every header: the stand time and what the server says about the model,
// worded as the web top bar words them («среда, 2 декабря, 08:00 · модель: офлайн-режим»).
import { useHealth, useModelUsage } from '@/api/queries'
import type { ModelUsage } from '@/api/types'
import { formatStandTime } from '@/lib/format'
import { AppText } from './AppText'

/** The model part of the line, or null when the server says nothing worth showing. */
export function modelStatusText(usage: ModelUsage | undefined): string | null {
  if (!usage) return null
  if (usage.offline) return 'модель: офлайн-режим'
  if (!usage.configured) return 'модель не настроена'
  if (usage.remaining !== null) return `запросов к модели осталось: ${usage.remaining}`
  return null
}

export interface StatusLineProps {
  /** Ask for the model status too (it needs a signed-in teacher). */
  withModel?: boolean
}

export function StatusLine({ withModel = true }: StatusLineProps) {
  const health = useHealth()
  const usage = useModelUsage({ enabled: withModel })
  const parts: string[] = []
  if (health.data) parts.push(formatStandTime(health.data.now))
  else if (health.isError) parts.push('Сервер не отвечает')
  const model = withModel ? modelStatusText(usage.data) : null
  if (model) parts.push(model)
  if (parts.length === 0) return null
  const text = parts.join(' · ')
  return (
    <AppText testID="status-line" variant="caption" tone="graphite" tabular maxFontSizeMultiplier={1.6} accessibilityLabel={text}>
      {text}
    </AppText>
  )
}

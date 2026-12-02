// The four steps of a publication, the same wherever a draft goes to the journal (the draft sheet,
// the preview, the conversation): «Черновик», «Предпросмотр», «Подтверждение», «Опубликовано».
// A pending confirmation wears the highlighter; a stop (outdated, no right, unknown) the red pen;
// the last step turns stamp green only after the server returned the record.
import Ionicons from '@expo/vector-icons/Ionicons'
import type { ComponentProps } from 'react'
import { StyleSheet, useWindowDimensions, View } from 'react-native'

import { useTheme, type Palette } from '@/theme'
import { AppText } from '@/ui'

/**
 * Where a publication stands. `published` only after the server returned the record; `stale`,
 * `forbidden` and `failed` stop at confirmation, `cancelled` stops at confirmation too (nothing went out).
 */
export type PublicationStage =
  | 'draft'
  | 'preview'
  | 'confirmation'
  | 'published'
  | 'stale'
  | 'forbidden'
  | 'cancelled'
  | 'failed'

const LABELS = ['Черновик', 'Предпросмотр', 'Подтверждение', 'Опубликовано'] as const

const ACTIVE: Record<PublicationStage, number> = {
  draft: 0,
  preview: 1,
  confirmation: 2,
  published: 4,
  stale: 2,
  forbidden: 2,
  cancelled: 2,
  failed: 2,
}

const STOP: Partial<Record<PublicationStage, { tone: 'redPen' | 'graphite'; note: string }>> = {
  stale: { tone: 'redPen', note: 'Версия устарела' },
  forbidden: { tone: 'redPen', note: 'Нет права' },
  failed: { tone: 'redPen', note: 'Не выполнено' },
  cancelled: { tone: 'graphite', note: 'Отменено' },
}

type StepState = 'done' | 'current' | 'waiting' | 'stopped' | 'todo' | 'published'

function stateOf(stage: PublicationStage, index: number): StepState {
  const active = ACTIVE[stage]
  if (stage === 'published') return index === 3 ? 'published' : 'done'
  if (index < active) return 'done'
  if (index === active) {
    if (STOP[stage]) return 'stopped'
    return stage === 'confirmation' ? 'waiting' : 'current'
  }
  return 'todo'
}

const STATE_WORDS: Record<StepState, string> = {
  done: 'пройдено',
  current: 'сейчас',
  waiting: 'ждёт подтверждения',
  stopped: 'остановлено',
  todo: 'впереди',
  published: 'опубликовано',
}

type IconName = ComponentProps<typeof Ionicons>['name']

function look(state: StepState, colors: Palette, stopTone: 'redPen' | 'graphite') {
  switch (state) {
    case 'done':
      return { fill: colors.blue, ring: colors.blue, glyph: colors.onBlue, icon: 'checkmark' as IconName }
    case 'published':
      return { fill: colors.stamp, ring: colors.stamp, glyph: colors.paper, icon: 'checkmark' as IconName }
    case 'current':
      return { fill: colors.paper, ring: colors.blue, glyph: colors.blue, icon: 'ellipse' as IconName }
    case 'waiting':
      return { fill: colors.highlighter, ring: colors.highlighter, glyph: colors.onHighlighter, icon: 'time-outline' as IconName }
    case 'stopped':
      return stopTone === 'redPen'
        ? { fill: colors.redPen, ring: colors.redPen, glyph: colors.paper, icon: 'close' as IconName }
        : { fill: colors.surface, ring: colors.controlBorder, glyph: colors.graphite, icon: 'remove' as IconName }
    case 'todo':
      return { fill: colors.paper, ring: colors.controlBorder, glyph: colors.paper, icon: null }
  }
}

export interface PublicationStepsProps {
  stage: PublicationStage
  testID?: string
}

export function PublicationSteps({ stage, testID }: PublicationStepsProps) {
  const theme = useTheme()
  const { fontScale } = useWindowDimensions()
  // At large text sizes four labels do not fit side by side: the steps stack.
  const isStacked = fontScale > 1.35
  const stop = STOP[stage]
  const description = LABELS.map((label, index) => {
    const state = stateOf(stage, index)
    const note = state === 'stopped' && stop ? `${STATE_WORDS[state]}: ${stop.note.toLowerCase()}` : STATE_WORDS[state]
    return `${label}, ${note}`
  }).join('; ')

  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`Шаги публикации: ${description}`}
      style={[styles.rail, isStacked ? styles.stacked : styles.row, { gap: isStacked ? theme.space.sm : theme.space.xs }]}>
      {LABELS.map((label, index) => {
        const state = stateOf(stage, index)
        const colors = look(state, theme.colors, stop?.tone ?? 'redPen')
        // The waiting state is said by the highlighter on the dot (and in words for screen readers);
        // a stop says why under its step.
        const note = state === 'stopped' ? stop?.note : null
        return (
          <View key={label} style={[isStacked ? styles.stepStacked : styles.step, { gap: theme.space.xs }]}>
            <View
              style={[
                styles.dot,
                { backgroundColor: colors.fill, borderColor: colors.ring, borderRadius: theme.radius.pill },
              ]}>
              {colors.icon ? <Ionicons name={colors.icon} size={state === 'current' ? 8 : 14} color={colors.glyph} /> : null}
            </View>
            <View style={isStacked ? styles.textsStacked : styles.texts}>
              <AppText
                variant="caption"
                tone={state === 'todo' ? 'graphite' : 'ink'}
                style={[
                  state === 'current' || state === 'waiting' || state === 'stopped' ? { fontFamily: theme.fonts.uiMedium } : null,
                  isStacked ? null : styles.center,
                ]}
                // A step name never breaks mid-word: in a row it shrinks a little to fit its cell.
                numberOfLines={isStacked ? undefined : 1}
                adjustsFontSizeToFit={!isStacked}
                minimumFontScale={0.75}>
                {label}
              </AppText>
              {note ? (
                <AppText
                  variant="caption"
                  tone={state === 'stopped' ? (stop?.tone ?? 'redPen') : 'ink'}
                  style={isStacked ? null : styles.center}
                  numberOfLines={isStacked ? undefined : 1}
                  adjustsFontSizeToFit={!isStacked}
                  minimumFontScale={0.75}>
                  {note}
                </AppText>
              ) : null}
            </View>
          </View>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  rail: {},
  row: { flexDirection: 'row', alignItems: 'flex-start' },
  stacked: { flexDirection: 'column' },
  step: { flex: 1, alignItems: 'center' },
  stepStacked: { flexDirection: 'row', alignItems: 'center' },
  dot: { width: 24, height: 24, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  texts: { alignItems: 'center' },
  textsStacked: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'baseline' },
  center: { textAlign: 'center' },
})

// The line of the turn: under a reply, one node per trace step — what the server did for this
// turn, in order, with the status of each step. The tool's Russian name, a status mark (tick, dash
// for «пусто», question mark for a clarification, cross for a refusal or a failure) and the status
// in words. A step that used sources or carries a detail code opens them in a sheet. On a phone the
// line runs down. The nodes appear 60 ms apart once per reply; with Reduce Motion they fade in
// together, briefly.
import Ionicons from '@expo/vector-icons/Ionicons'
import { useEffect, useState } from 'react'
import { Pressable, View } from 'react-native'
import Animated, { FadeIn, FadeInUp, useReducedMotion } from 'react-native-reanimated'

import type { TraceStep } from '@/api/types'
import { plural } from '@/lib/format'
import { toolLabel } from '@/lib/labels'
import { stepLook, type StepTone } from '@/lib/replyParts'
import { step as gridStep, useTheme, type Palette } from '@/theme'
import { AppText } from '@/ui'

/** Replies whose line has already appeared; a line that mounts again shows at once. */
const appeared = new Set<string>()

const NODE_DELAY_MS = 60
const NODE_DURATION_MS = 180

export const sourcesText = (count: number) => `${count} ${plural(count, ['источник', 'источника', 'источников'])}`

const TONE_COLOURS: Record<StepTone, keyof Palette> = {
  done: 'done',
  quiet: 'graphite',
  question: 'graphite',
  refused: 'redPen',
}

export interface TurnLineProps {
  trace: readonly TraceStep[]
  /** The reply's key; with `isFresh`, the nodes appear one after another the first time. */
  replyKey: string
  /** A reply that arrived in this session (a stored one shows at once). */
  isFresh: boolean
  onOpenStep: (step: TraceStep) => void
}

function Node({ step, isLast, entering, onOpen }: { step: TraceStep; isLast: boolean; entering: FadeIn | FadeInUp | undefined; onOpen: () => void }) {
  const theme = useTheme()
  const look = stepLook(step.tool, step.status, step.detail_code)
  const name = toolLabel(step.tool)
  const count = step.sources.length
  const status = count ? `${look.label}, ${sourcesText(count)}` : look.label
  const opens = count > 0 || Boolean(step.detail_code)
  const words = (
    <View style={{ flex: 1, paddingBottom: theme.space.sm }}>
      {/* The colour alone does not tell a step that opens from one that does not: it also carries a
          chevron after its name. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.xxs }}>
        <AppText variant="label" tone={opens ? 'focus' : 'ink'} style={{ flexShrink: 1 }}>
          {name}
        </AppText>
        {opens ? (
          <Ionicons
            testID="turn-step-chevron"
            name="chevron-forward"
            size={16}
            color={theme.colors.graphite}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
        ) : null}
      </View>
      <AppText variant="caption" tone="graphite">
        {status}
      </AppText>
    </View>
  )
  const mark = (
    <View style={{ width: 20, alignItems: 'center' }}>
      <Ionicons name={look.icon} size={20} color={theme.colors[TONE_COLOURS[look.tone]]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
      {isLast ? null : <View style={{ flex: 1, width: 2, minHeight: theme.space.sm, backgroundColor: theme.colors.rail, marginTop: 2, borderRadius: 1 }} />}
    </View>
  )
  return (
    <Animated.View entering={entering} testID="turn-step">
      <Pressable
        disabled={!opens}
        onPress={onOpen}
        accessibilityRole={opens ? 'button' : 'text'}
        accessibilityLabel={`${name}: ${status}`}
        accessibilityHint={opens ? (count ? 'Открывает источники шага' : 'Показывает код шага') : undefined}
        style={({ pressed }) => ({
          flexDirection: 'row',
          gap: gridStep(1.5),
          minHeight: theme.touchTarget,
          borderRadius: theme.radius.control,
          backgroundColor: pressed ? theme.colors.surfacePressed : undefined,
        })}>
        {mark}
        {words}
      </Pressable>
    </Animated.View>
  )
}

export function TurnLine({ trace, replyKey, isFresh, onOpenStep }: TurnLineProps) {
  const isReduced = useReducedMotion()
  // Decided once, when the line first mounts: a line shown again (another conversation and back)
  // stands still.
  const [animate] = useState(() => isFresh && !appeared.has(replyKey))
  useEffect(() => {
    appeared.add(replyKey)
  }, [replyKey])
  if (!trace.length) return null
  return (
    <View accessibilityRole="list" accessibilityLabel="Что сервер сделал за этот ход">
      {trace.map((step, index) => (
        <Node
          key={index}
          step={step}
          isLast={index === trace.length - 1}
          entering={
            !animate
              ? undefined
              : isReduced
                ? FadeIn.duration(NODE_DURATION_MS)
                : FadeInUp.delay(index * NODE_DELAY_MS)
                    .duration(NODE_DURATION_MS)
                    .withInitialValues({ opacity: 0, transform: [{ translateY: 4 }] })
          }
          onOpen={() => onOpenStep(step)}
        />
      ))}
    </View>
  )
}

// The line of the turn: under a reply, one node per trace step — what the server did for this
// turn, in order, with the status of each step. The tool's Russian name, a status mark (tick,
// dash for «пусто», question mark for a clarification, cross for a refusal or a failure), the
// status in words with the detail code in a tooltip, and, when the step used sources, a click on
// its name opens them in the desk panel. The nodes appear 60 ms apart once per reply; instantly
// with reduced motion. The line runs across while the steps fit in one row; in a narrower column
// it runs down, so a step never starts a row with a dangling piece of rail.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { animate, stagger } from 'motion'
import { Divider } from '@astryxdesign/core/Divider'
import { Icon } from '@astryxdesign/core/Icon'
import { Link } from '@astryxdesign/core/Link'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { Tooltip } from '@astryxdesign/core/Tooltip'
import type { TraceStep } from '../../api/types'
import { plural } from '../../app/format'
import { toolLabel } from '../../app/labels'
import { usePrefersReducedMotion } from '../../motion/useMediaPreference'
import { stepLook } from './turnSteps'

/** Replies whose line has already appeared; a line that mounts again shows at once. */
const appeared = new Set<string>()

const NODE_DELAY_S = 0.06
const NODE_DURATION_S = 0.18

export interface TurnLineProps {
  trace: readonly TraceStep[]
  /** The reply's key; with `isFresh`, the nodes appear one after another the first time. */
  replyKey: string
  /** A reply that arrived in this session (a stored one shows at once). */
  isFresh: boolean
  onOpenSources: (step: TraceStep, label: string) => void
}

function sourcesText(count: number) {
  return `${count} ${plural(count, ['источник', 'источника', 'источников'])}`
}

function Node({ step, index, isVertical, onOpen }: { step: TraceStep; index: number; isVertical: boolean; onOpen: () => void }) {
  const look = stepLook(step.status)
  const name = toolLabel(step.tool)
  const status = step.detail_code ? (
    <Tooltip content={`Код: ${step.detail_code}`}>{look.label}</Tooltip>
  ) : (
    look.label
  )
  const count = step.sources.length
  const mark = <Icon icon={look.icon} color={look.tone} size="md" aria-hidden="true" />
  const words = (
    <VStack gap={0} paddingBlockStart={isVertical && index > 0 ? 3 : 0}>
      {count ? (
        <Link onClick={onOpen} weight="medium" label={`${name}: открыть ${sourcesText(count)}`}>
          {name}
        </Link>
      ) : (
        <Text weight="medium">{name}</Text>
      )}
      <Text type="supporting" color="secondary">
        {status}
        {count ? `, ${sourcesText(count)}` : null}
      </Text>
    </VStack>
  )
  // The rail between two steps, level with the status marks: before the mark across, above it down.
  const rail = isVertical ? (
    <HStack height={12} width={20} hAlign="center" aria-hidden="true">
      <Divider orientation="vertical" variant="strong" />
    </HStack>
  ) : (
    <VStack width={20} paddingBlockStart={2} aria-hidden="true">
      <Divider variant="strong" />
    </VStack>
  )
  return (
    <HStack as="li" gap={1.5} vAlign="start" width={isVertical ? '100%' : undefined} data-turn-step={step.status}>
      {index > 0 && !isVertical && rail}
      <VStack width={20} hAlign="center">
        {index > 0 && isVertical && rail}
        {mark}
      </VStack>
      {words}
    </HStack>
  )
}

export function TurnLine({ trace, replyKey, isFresh, onOpenSources }: TurnLineProps) {
  const listRef = useRef<HTMLElement>(null)
  const isReduced = usePrefersReducedMotion()
  const [isVertical, setIsVertical] = useState(false)
  const [measure, setMeasure] = useState(0)

  // Across first; if the steps wrapped onto a second row, down instead. Runs before paint.
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list || isVertical) return
    const items = Array.from(list.children) as HTMLElement[]
    if (items.some(item => item.offsetTop !== items[0].offsetTop)) setIsVertical(true)
  }, [isVertical, measure, trace.length])

  // A new width: measure across again.
  useEffect(() => {
    const list = listRef.current
    const column = list?.parentElement
    if (!column || typeof ResizeObserver === 'undefined') return
    let width = column.clientWidth
    const observer = new ResizeObserver(() => {
      if (column.clientWidth === width) return
      width = column.clientWidth
      setIsVertical(false)
      setMeasure(n => n + 1)
    })
    observer.observe(column)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    const list = listRef.current
    if (!list || !isFresh || isReduced || appeared.has(replyKey)) return
    const nodes = Array.from(list.children) as HTMLElement[]
    // Hidden before the first paint, so no node flashes in before its turn.
    nodes.forEach(node => {
      node.style.opacity = '0'
    })
    const controls = animate(
      nodes,
      { opacity: [0, 1], transform: ['translateY(4px)', 'translateY(0px)'] },
      { delay: stagger(NODE_DELAY_S), duration: NODE_DURATION_S, ease: 'easeOut' },
    )
    void controls.finished.then(() => appeared.add(replyKey))
    return () => {
      controls.stop()
      nodes.forEach(node => {
        node.style.opacity = ''
        node.style.transform = ''
      })
    }
  }, [isFresh, isReduced, replyKey])

  if (!trace.length) return null
  const nodes = trace.map((step, index) => (
    <Node key={index} step={step} index={index} isVertical={isVertical} onOpen={() => onOpenSources(step, toolLabel(step.tool))} />
  ))
  // One list element in both directions (a full-width step per row runs down), so a change of
  // direction keeps the nodes and their entrance.
  return (
    <HStack
      as="ol"
      ref={listRef}
      gap={isVertical ? 0 : 4}
      wrap="wrap"
      vAlign="start"
      aria-label="Что сервер сделал за этот ход"
      data-turn-line={isVertical ? 'down' : 'across'}>
      {nodes}
    </HStack>
  )
}

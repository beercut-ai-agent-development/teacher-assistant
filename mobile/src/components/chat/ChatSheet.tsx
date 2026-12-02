// A sheet over the conversation (the phone's form of the web's desk panel) for the sources of a
// reply or of one step of the turn: the list of sources, the fragment of the chosen one as the
// server returns it (`GET /api/sources?anchor=…`), and «Открыть документ в материалах». A step
// also shows its status and its detail code. The sheet closes with «Закрыть» or a swipe down.
import { useState } from 'react'
import { Modal, Pressable, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { errorMessage, isSourceUnavailable } from '@/api/client'
import { useSource } from '@/api/queries'
import type { SourceRef, TraceStep } from '@/api/types'
import { toolLabel } from '@/lib/labels'
import { stepLook } from '@/lib/replyParts'
import { useTheme } from '@/theme'
import { AppText, Button, Notice, PaperSheet, useRetry } from '@/ui'
import { MarkdownText } from '../MarkdownText'
import { openSource } from '../DraftSheet'

export type ChatSheetItem =
  | { kind: 'sources'; title: string; sources: readonly SourceRef[]; selected: string }
  | { kind: 'step'; step: TraceStep }

function SourceFragment({ anchor, onOpenDocument }: { anchor: string; onOpenDocument: () => void }) {
  const theme = useTheme()
  const source = useSource(anchor)
  const asked = useRetry(source.error)
  if (source.isPending) {
    return (
      <AppText variant="caption" tone="graphite" accessibilityLiveRegion="polite">
        Загружаю фрагмент источника…
      </AppText>
    )
  }
  if (source.error) {
    // With the materials switched off the server says so in one sentence; it stands in the fragment's place.
    const isUnavailable = isSourceUnavailable(source.error)
    return (
      <Notice
        tone={isUnavailable ? 'pending' : 'error'}
        isAnnounced={!asked.isAsked}
        title={isUnavailable ? errorMessage(source.error) : 'Фрагмент не загрузился'}
        description={isUnavailable ? undefined : errorMessage(source.error)}>
        <Button label="Повторить" variant="secondary" isLoading={source.isFetching} onPress={() => asked.retry(() => void source.refetch())} />
      </Notice>
    )
  }
  const section = source.data
  return (
    <View style={{ gap: theme.space.md }}>
      <PaperSheet testID="source-fragment">
        <View style={{ gap: theme.space.sm }}>
          <AppText variant="caption" tone="graphite">
            {section.document_title}
          </AppText>
          <AppText variant="heading" accessibilityRole="header">
            {section.section_title}
          </AppText>
          <MarkdownText markdown={section.text} courseId={section.course_id} slug={section.document_slug} />
        </View>
      </PaperSheet>
      <Button label="Открыть документ в материалах" variant="ghost" icon="book-outline" onPress={onOpenDocument} />
    </View>
  )
}

function SourcesView({ item, onClose }: { item: Extract<ChatSheetItem, { kind: 'sources' }>; onClose: () => void }) {
  const theme = useTheme()
  const [selected, setSelected] = useState(item.selected)
  return (
    <View style={{ gap: theme.space.lg }}>
      {item.sources.length > 1 ? (
        <View accessibilityRole="list" style={{ gap: theme.space.xs }}>
          {item.sources.map((source, index) => {
            const isSelected = source.anchor === selected
            return (
              <Pressable
                key={source.anchor}
                onPress={() => setSelected(source.anchor)}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                style={({ pressed }) => ({
                  minHeight: theme.touchTarget,
                  justifyContent: 'center',
                  paddingHorizontal: theme.space.md,
                  borderRadius: theme.radius.control,
                  backgroundColor: isSelected ? theme.colors.marker : pressed ? theme.colors.surfacePressed : undefined,
                })}>
                <AppText tone={isSelected ? 'ink' : 'blue'}>{`[${index + 1}] ${source.title}`}</AppText>
              </Pressable>
            )
          })}
        </View>
      ) : null}
      <SourceFragment
        key={selected}
        anchor={selected}
        onOpenDocument={() => {
          onClose()
          openSource(selected)
        }}
      />
    </View>
  )
}

function StepView({ step, onClose }: { step: TraceStep; onClose: () => void }) {
  const theme = useTheme()
  const look = stepLook(step.tool, step.status, step.detail_code)
  return (
    <View style={{ gap: theme.space.lg }}>
      <View style={{ gap: theme.space.xs }}>
        <AppText>{`Статус: ${look.label}`}</AppText>
        {step.detail_code ? (
          <AppText variant="caption" tone="graphite" selectable>
            {`Код: ${step.detail_code}`}
          </AppText>
        ) : null}
      </View>
      {step.sources.length ? (
        <SourcesView item={{ kind: 'sources', title: '', sources: step.sources, selected: step.sources[0].anchor }} onClose={onClose} />
      ) : null}
    </View>
  )
}

export function sheetTitle(item: ChatSheetItem): string {
  return item.kind === 'sources' ? item.title : toolLabel(item.step.tool)
}

export function ChatSheet({ item, onClose }: { item: ChatSheetItem | null; onClose: () => void }) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  return (
    <Modal visible={item !== null} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      {item ? (
        <View style={{ flex: 1, backgroundColor: theme.colors.paper }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: theme.space.sm,
              paddingLeft: theme.space.lg,
              paddingRight: theme.space.xs,
              paddingTop: theme.space.sm,
              borderBottomWidth: 1,
              borderBottomColor: theme.colors.hairline,
            }}>
            <AppText variant="heading" accessibilityRole="header" style={{ flex: 1 }}>
              {sheetTitle(item)}
            </AppText>
            <Button label="Закрыть" variant="ghost" onPress={onClose} />
          </View>
          <ScrollView contentContainerStyle={{ padding: theme.space.lg, paddingBottom: theme.space.xxl + insets.bottom }}>
            {item.kind === 'sources' ? <SourcesView key={item.selected} item={item} onClose={onClose} /> : <StepView step={item.step} onClose={onClose} />}
          </ScrollView>
        </View>
      ) : null}
    </Modal>
  )
}

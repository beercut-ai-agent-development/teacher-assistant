import Ionicons from '@expo/vector-icons/Ionicons'
import { router } from 'expo-router'
import { useState, type ComponentProps } from 'react'
import { ActivityIndicator, Pressable, TextInput, View } from 'react-native'

import type { CourseInfo } from '@/api/types'
import { TEMPLATE_LABELS, type PresentationTemplate } from '@/lib/replyParts'
import { useTheme } from '@/theme'
import { AppText, Button, Chip, useAnnouncement } from '@/ui'

const WORK_UNAVAILABLE = 'Работа недоступна'

export function ChatIcon({
  icon, label, onPress, primary = false, disabled = false, busy = false, busyLabel,
}: {
  icon: ComponentProps<typeof Ionicons>['name']
  label: string
  onPress: () => void
  primary?: boolean
  disabled?: boolean
  busy?: boolean
  /** What a screen reader hears while busy. */
  busyLabel?: string
}) {
  const theme = useTheme()
  // A send that cannot send yet is drawn quiet (tint, edge, muted arrow), not faded, as on the web.
  const isQuiet = primary && disabled && !busy
  const color = isQuiet ? theme.colors.graphite : primary ? theme.colors.onBlue : theme.colors.blue
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label}
      accessibilityHint={busy ? busyLabel : undefined}
      accessibilityState={{ disabled: disabled || busy, busy }} disabled={disabled || busy} onPress={onPress}
      style={({ pressed }) => ({
        width: theme.touchTarget, height: theme.touchTarget, borderRadius: theme.radius.pill,
        alignItems: 'center', justifyContent: 'center',
        backgroundColor: isQuiet ? theme.colors.surface : primary ? theme.colors.blue : pressed ? theme.colors.surfacePressed : undefined,
        borderWidth: isQuiet ? 1 : 0,
        borderColor: theme.colors.hairline,
        opacity: disabled && !primary ? 0.4 : 1,
      })}>
      {busy ? <ActivityIndicator color={color} /> : <Ionicons name={icon} size={21} color={color} accessibilityElementsHidden />}
    </Pressable>
  )
}

interface ChatComposerProps {
  text: string
  onChangeText: (text: string) => void
  onSend: () => void
  busy: boolean
  disabled: boolean
  error?: string
  /** The work attached to the next message: its name once read (never its id), and whether reading it failed. */
  attachment?: { name: string | null; isUnavailable: boolean }
  onRemoveAttachment: () => void
  onReviewAttachment: () => void
  /** «Проверить по критериям» waits, like «Отправить», while the conversation loads or after it failed to. */
  isReviewDisabled: boolean
  template: PresentationTemplate
  onTemplateChange: (template: PresentationTemplate) => void
  courses: readonly CourseInfo[]
  /** The course chosen for this conversation; null lets the server tell it by the message. */
  courseId: string | null
  onCourseChange: (courseId: string | null) => void
}

export function ChatComposer({
  text, onChangeText, onSend, busy, disabled, error, attachment, onRemoveAttachment, onReviewAttachment, isReviewDisabled, template,
  onTemplateChange, courses, courseId, onCourseChange,
}: ChatComposerProps) {
  const theme = useTheme()
  const [showActions, setShowActions] = useState(false)
  const [isFocused, setIsFocused] = useState(false)
  const isWorkUnavailable = !!attachment?.isUnavailable && !attachment.name
  useAnnouncement(error)
  useAnnouncement(isWorkUnavailable && WORK_UNAVAILABLE)
  const course = courses.find(item => item.id === courseId) ?? null
  const choices = [course ? `Курс: ${course.title}` : null, template !== 'sage' ? `Шаблон слайдов: ${TEMPLATE_LABELS[template]}` : null].filter(Boolean)
  return (
    <View style={{ gap: theme.space.sm, padding: theme.space.md }}>
      {error ? <AppText accessibilityRole="alert" accessibilityLiveRegion="polite" tone="redPen">{error}</AppText> : null}
      {attachment && (
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: theme.space.md, borderRadius: theme.radius.card, backgroundColor: theme.colors.surface }}>
          <Ionicons name="attach-outline" size={18} color={theme.colors.graphite} accessibilityElementsHidden />
          <View style={{ flex: 1, marginLeft: theme.space.xs }}>
            <AppText variant="caption">{attachment.name ? `Прикреплена работа «${attachment.name}»` : 'Прикреплена работа'}</AppText>
            {isWorkUnavailable ? (
              <AppText variant="caption" tone="redPen" accessibilityRole="alert" accessibilityLiveRegion="polite">
                {WORK_UNAVAILABLE}
              </AppText>
            ) : null}
          </View>
          <ChatIcon icon="close" label="Убрать работу" onPress={onRemoveAttachment} />
        </View>
      )}
      {attachment && <Button label="Проверить по критериям" variant="secondary" disabled={busy || isReviewDisabled} onPress={onReviewAttachment} />}
      {showActions && (
        <View style={{
          padding: theme.space.md, gap: theme.space.sm, borderRadius: theme.radius.panel, backgroundColor: theme.colors.menu,
          borderWidth: 1, borderColor: theme.colors.hairline, boxShadow: theme.shadow.menu,
        }}>
          <Button label="Выбрать работу" variant="secondary" icon="attach-outline" onPress={() => {
            setShowActions(false)
            router.push('/submissions')
          }} />
          {courses.length > 1 ? (
            <>
              <AppText variant="caption" tone="graphite">Курс</AppText>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: theme.space.sm }}>
                <Chip label="По сообщению" isSelected={courseId === null} onPress={() => onCourseChange(null)}
                  accessibilityLabel="Курс: по сообщению" />
                {courses.map(item => (
                  <Chip key={item.id} label={item.title} isSelected={courseId === item.id} onPress={() => onCourseChange(item.id)}
                    accessibilityLabel={`Курс: ${item.title}`} />
                ))}
              </View>
            </>
          ) : null}
          <AppText variant="caption" tone="graphite">Шаблон слайдов</AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: theme.space.sm }}>
            {(['sage', 'midnight'] as const).map(option => (
              <Chip key={option} label={TEMPLATE_LABELS[option]} isSelected={template === option}
                accessibilityLabel={`Шаблон слайдов: ${TEMPLATE_LABELS[option]}`}
                onPress={() => onTemplateChange(option)} />
            ))}
          </View>
        </View>
      )}
      {choices.length && !showActions ? (
        <AppText variant="caption" tone="graphite" testID="composer-choices">{choices.join(' · ')}</AppText>
      ) : null}
      <View style={{
        flexDirection: 'row', alignItems: 'flex-end', padding: theme.space.xs, gap: theme.space.xs,
        backgroundColor: theme.colors.paper, borderRadius: theme.radius.panel,
        borderWidth: 1, borderColor: isFocused ? theme.colors.focus : theme.colors.hairline,
        boxShadow: isFocused ? `0 0 0 3px ${theme.colors.focusSoft}` : undefined,
      }}>
        <ChatIcon icon={showActions ? 'close' : 'add'} label={showActions ? 'Закрыть действия' : 'Дополнительные действия'}
          onPress={() => setShowActions(value => !value)} />
        <TextInput accessibilityLabel="Сообщение" placeholder="Напишите сообщение" placeholderTextColor={theme.colors.quiet}
          multiline value={text} onChangeText={onChangeText} maxLength={4000} maxFontSizeMultiplier={2}
          onFocus={() => setIsFocused(true)} onBlur={() => setIsFocused(false)} selectionColor={theme.colors.focus}
          style={[theme.type.body, { flex: 1, color: theme.colors.ink, minHeight: 48, maxHeight: 120, paddingVertical: theme.space.md }]} />
        <ChatIcon icon="arrow-up" label="Отправить" busyLabel="Помощник отвечает" primary onPress={onSend} busy={busy} disabled={disabled} />
      </View>
    </View>
  )
}

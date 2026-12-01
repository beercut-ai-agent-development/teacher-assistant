import Ionicons from '@expo/vector-icons/Ionicons'
import { router } from 'expo-router'
import { useState, type ComponentProps } from 'react'
import { ActivityIndicator, Pressable, TextInput, View } from 'react-native'

import type { ChatRequest } from '@/api/types'
import { useTheme } from '@/theme'
import { AppText, Button } from '@/ui'

export function ChatIcon({
  icon, label, onPress, primary = false, disabled = false, busy = false,
}: {
  icon: ComponentProps<typeof Ionicons>['name']
  label: string
  onPress: () => void
  primary?: boolean
  disabled?: boolean
  busy?: boolean
}) {
  const theme = useTheme()
  const color = primary ? theme.colors.onBlue : theme.colors.blue
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || busy, busy }} disabled={disabled || busy} onPress={onPress}
      style={({ pressed }) => ({
        width: theme.touchTarget, height: theme.touchTarget, borderRadius: theme.radius.pill,
        alignItems: 'center', justifyContent: 'center',
        backgroundColor: primary ? theme.colors.blue : pressed ? theme.colors.surfacePressed : undefined,
        opacity: disabled ? 0.4 : 1,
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
  attachment?: string
  onRemoveAttachment: () => void
  onReviewAttachment: () => void
  template: ChatRequest['presentation_template']
  onTemplateChange: (template: ChatRequest['presentation_template']) => void
}

export function ChatComposer({
  text, onChangeText, onSend, busy, disabled, error, attachment, onRemoveAttachment, onReviewAttachment, template, onTemplateChange,
}: ChatComposerProps) {
  const theme = useTheme()
  const [showActions, setShowActions] = useState(false)
  return (
    <View style={{ gap: theme.space.sm, padding: theme.space.md }}>
      {error ? <AppText accessibilityRole="alert" tone="redPen">{error}</AppText> : null}
      {attachment && (
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: theme.space.md, borderRadius: theme.radius.card, backgroundColor: theme.colors.surface }}>
          <AppText variant="caption" style={{ flex: 1 }}>Прикреплена работа «{attachment}»</AppText>
          <ChatIcon icon="close" label="Убрать работу" onPress={onRemoveAttachment} />
        </View>
      )}
      {attachment && <Button label="Проверить по критериям" variant="secondary" disabled={busy} onPress={onReviewAttachment} />}
      {showActions && (
        <View style={{ padding: theme.space.md, gap: theme.space.sm, borderRadius: theme.radius.card, backgroundColor: theme.colors.surface }}>
          <Button label="Выбрать работу" variant="secondary" icon="attach-outline" onPress={() => {
            setShowActions(false)
            router.push('/submissions')
          }} />
          <AppText variant="caption" tone="graphite">Шаблон слайдов</AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm }}>
            {(['sage', 'midnight'] as const).map(option => (
              <Button key={option} label={option === 'sage' ? 'Sage' : 'Midnight'}
                variant={template === option ? 'primary' : 'secondary'} onPress={() => {
                  onTemplateChange(option)
                  setShowActions(false)
                }} />
            ))}
          </View>
        </View>
      )}
      <View style={{
        flexDirection: 'row', alignItems: 'flex-end', padding: theme.space.xs, gap: theme.space.xs,
        backgroundColor: theme.colors.surface, borderRadius: theme.space.xl,
        borderWidth: 1, borderColor: theme.colors.controlBorder,
      }}>
        <ChatIcon icon={showActions ? 'close' : 'add'} label={showActions ? 'Закрыть действия' : 'Дополнительные действия'}
          onPress={() => setShowActions(value => !value)} />
        <TextInput accessibilityLabel="Сообщение" placeholder="Напишите сообщение" placeholderTextColor={theme.colors.graphite}
          multiline value={text} onChangeText={onChangeText} maxLength={4000}
          style={[theme.type.body, { flex: 1, color: theme.colors.ink, minHeight: theme.touchTarget, maxHeight: 120, paddingVertical: theme.space.sm }]} />
        <ChatIcon icon="arrow-up" label="Отправить" primary onPress={onSend} busy={busy} disabled={disabled} />
      </View>
    </View>
  )
}

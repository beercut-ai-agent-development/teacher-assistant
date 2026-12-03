// A block that reports what the server answered, as the web's banner: a soft fill by status (red
// for errors and outdated versions, green for done, yellow for «ждёт подтверждения», blue
// otherwise), its status icon on the left, the title in semibold and the description under it.
import Ionicons from '@expo/vector-icons/Ionicons'
import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'

import { useTheme } from '@/theme'
import { spoken, useAnnouncement } from './announce'
import { AppText } from './AppText'

export type NoticeTone = 'error' | 'success' | 'pending' | 'info'

export interface NoticeProps {
  tone: NoticeTone
  title: string
  description?: string
  /** Buttons or links under the text. */
  children?: ReactNode
  /**
   * VoiceOver is told the notice when it appears (TalkBack reads its live region): on by default for
   * errors. Off where the screen tells the outcome itself, at the moment the teacher's action ends.
   */
  isAnnounced?: boolean
  testID?: string
}

export function Notice({ tone, title, description, children, isAnnounced = tone === 'error', testID }: NoticeProps) {
  const theme = useTheme()
  useAnnouncement(isAnnounced && spoken(title, description))
  const { colors } = theme
  const look = {
    error: { fill: colors.errorMuted, text: colors.onErrorMuted, icon: 'alert-circle' as const },
    success: { fill: colors.successMuted, text: colors.onSuccessMuted, icon: 'checkmark-circle' as const },
    pending: { fill: colors.warningMuted, text: colors.onWarningMuted, icon: 'time' as const },
    info: { fill: colors.infoMuted, text: colors.onInfoMuted, icon: 'information-circle' as const },
  }[tone]
  return (
    <View
      testID={testID}
      accessibilityRole={tone === 'error' ? 'alert' : undefined}
      accessibilityLiveRegion={tone === 'error' ? 'assertive' : 'polite'}
      style={[
        styles.box,
        {
          gap: theme.space.sm,
          paddingVertical: theme.space.md,
          paddingHorizontal: theme.space.lg,
          borderRadius: theme.radius.banner,
          backgroundColor: look.fill,
        },
      ]}>
      <Ionicons name={look.icon} size={20} color={look.text} style={styles.icon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
      <View style={[styles.texts, { gap: theme.space.xxs }]}>
        <AppText variant="bodyStrong" style={{ color: look.text, fontFamily: theme.fonts.uiSemiBold }}>
          {title}
        </AppText>
        {description ? (
          <AppText variant="caption" style={{ color: look.text }}>
            {description}
          </AppText>
        ) : null}
        {children ? <View style={[styles.actions, { gap: theme.space.sm, marginTop: theme.space.xs }]}>{children}</View> : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'flex-start' },
  icon: { marginTop: 2 },
  texts: { flex: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap' },
})

// A block that reports what the server answered: the red pen for errors and outdated versions,
// the stamp green for done, the highlighter for «ждёт подтверждения», a quiet surface otherwise.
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
    error: { fill: colors.redPenWash, rule: colors.redPen, title: 'redPen' as const },
    success: { fill: colors.surface, rule: colors.stamp, title: 'stamp' as const },
    pending: { fill: colors.surface, rule: colors.highlighter, title: 'ink' as const },
    info: { fill: colors.surface, rule: colors.blue, title: 'ink' as const },
  }[tone]
  return (
    <View
      testID={testID}
      accessibilityRole={tone === 'error' ? 'alert' : undefined}
      accessibilityLiveRegion={tone === 'error' ? 'assertive' : 'polite'}
      style={[
        styles.box,
        {
          gap: theme.space.xs,
          padding: theme.space.md,
          borderRadius: theme.radius.control,
          backgroundColor: look.fill,
          borderLeftColor: look.rule,
        },
      ]}>
      <AppText variant="bodyStrong" tone={look.title}>
        {title}
      </AppText>
      {description ? <AppText>{description}</AppText> : null}
      {children ? <View style={[styles.actions, { gap: theme.space.sm, marginTop: theme.space.xs }]}>{children}</View> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  box: { borderLeftWidth: 4 },
  actions: { flexDirection: 'row', flexWrap: 'wrap' },
})

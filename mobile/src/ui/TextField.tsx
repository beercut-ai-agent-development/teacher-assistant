// A labelled text field: the label above, the hint or the server's message under it (red pen),
// a 3:1 border. Multi-line fields grow with their text up to `maxHeight` and scroll inside.
import { forwardRef, useId, type ComponentRef } from 'react'
import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native'

import { useTheme } from '@/theme'
import { useAnnouncement } from './announce'
import { AppText } from './AppText'

export interface TextFieldProps extends Omit<TextInputProps, 'style' | 'onChange'> {
  label: string
  value: string
  onChangeText: (value: string) => void
  /** A quiet line under the field. */
  hint?: string
  /** The message for this field (the server's, when it sent one); replaces the hint. */
  error?: string | null
  /** The teacher's presses that may end in `error` («Сохранить»): each new one tells it again. */
  errorAsked?: number
  /** JetBrains Mono, for SQL and Markdown. */
  isMono?: boolean
  /** Height of a multi-line field before it scrolls inside. */
  maxHeight?: number
  minHeight?: number
}

export const TextField = forwardRef<ComponentRef<typeof TextInput>, TextFieldProps>(function TextField(
  { label, value, onChangeText, hint, error, errorAsked, isMono, multiline, maxHeight, minHeight, testID, ...rest },
  ref,
) {
  const theme = useTheme()
  const id = useId()
  useAnnouncement(error ? `${label}: ${error}` : null, errorAsked)
  return (
    <View style={{ gap: theme.space.xs }}>
      <AppText variant="label" nativeID={`${id}-label`}>
        {label}
      </AppText>
      <TextInput
        ref={ref}
        testID={testID}
        value={value}
        onChangeText={onChangeText}
        multiline={multiline}
        accessibilityLabel={label}
        accessibilityLabelledBy={`${id}-label`}
        accessibilityHint={error ?? hint}
        maxFontSizeMultiplier={2}
        placeholderTextColor={theme.colors.graphite}
        selectionColor={theme.colors.blue}
        textAlignVertical={multiline ? 'top' : 'center'}
        scrollEnabled={multiline ? true : undefined}
        {...rest}
        style={[
          isMono ? theme.type.mono : theme.type.body,
          styles.input,
          {
            color: theme.colors.ink,
            backgroundColor: theme.colors.paper,
            borderColor: error ? theme.colors.redPen : theme.colors.controlBorder,
            borderRadius: theme.radius.control,
            minHeight: minHeight ?? theme.touchTarget,
            maxHeight,
            paddingHorizontal: theme.space.md,
            paddingTop: multiline ? theme.space.sm : 10,
            paddingBottom: multiline ? theme.space.sm : 10,
          },
        ]}
      />
      {error ? (
        <AppText variant="caption" tone="redPen" accessibilityRole="alert" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : hint ? (
        <AppText variant="caption" tone="graphite">
          {hint}
        </AppText>
      ) : null}
    </View>
  )
})

const styles = StyleSheet.create({
  input: { borderWidth: StyleSheet.hairlineWidth * 2 },
})

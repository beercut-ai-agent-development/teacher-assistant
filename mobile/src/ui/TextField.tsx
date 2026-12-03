// A labelled text field: the label above, the hint or the server's message under it (red pen),
// a 3:1 border on the field fill (radius 12, as on the web); in focus the border takes the focus
// colour with a soft ring around it. Multi-line fields grow with their text up to `maxHeight` and
// scroll inside.
import { forwardRef, useId, useState, type ComponentRef } from 'react'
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
  { label, value, onChangeText, hint, error, errorAsked, isMono, multiline, maxHeight, minHeight, testID, onFocus, onBlur, ...rest },
  ref,
) {
  const theme = useTheme()
  const id = useId()
  const [isFocused, setIsFocused] = useState(false)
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
        placeholderTextColor={theme.colors.quiet}
        selectionColor={theme.colors.focus}
        textAlignVertical={multiline ? 'top' : 'center'}
        scrollEnabled={multiline ? true : undefined}
        {...rest}
        onFocus={event => {
          setIsFocused(true)
          onFocus?.(event)
        }}
        onBlur={event => {
          setIsFocused(false)
          onBlur?.(event)
        }}
        style={[
          isMono ? theme.type.mono : theme.type.body,
          styles.input,
          {
            color: theme.colors.ink,
            backgroundColor: theme.colors.control,
            borderColor: error ? theme.colors.redPen : isFocused ? theme.colors.focus : theme.colors.controlBorder,
            // The focus colour at 24 % (`3D`), 2.5 pt around the field.
            boxShadow: isFocused ? `0 0 0 2.5px ${theme.colors.focus}3D` : undefined,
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
  input: { borderWidth: 1 },
})

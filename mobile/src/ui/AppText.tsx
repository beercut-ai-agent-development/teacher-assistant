import { Text, type TextProps } from 'react-native'

import { useTheme, type Palette, type TextVariant } from '@/theme'

export type TextTone = 'ink' | 'graphite' | 'quiet' | 'blue' | 'focus' | 'redPen' | 'stamp' | 'onBlue'

export interface AppTextProps extends TextProps {
  /** A step of the type scale; `body` by default. */
  variant?: TextVariant
  /** A role of the palette; `ink` by default. */
  tone?: TextTone
  /** Digits of equal width, for times and counters. */
  tabular?: boolean
}

const TONES: Record<TextTone, keyof Palette> = {
  ink: 'ink',
  graphite: 'graphite',
  quiet: 'quiet',
  blue: 'blue',
  // Links, as on the web (`--color-text-accent`).
  focus: 'focus',
  redPen: 'redPen',
  stamp: 'stamp',
  onBlue: 'onBlue',
}

// Dynamic Type is honoured up to a cap per step: a title at the largest accessibility size would
// otherwise fill half the screen, and uncapped body text outgrows the headings above it (and
// breaks words mid-way on a phone). At the cap body text is still 2.4 times its default size.
const MAX_SCALE: Record<TextVariant, number> = {
  display: 1.4,
  title: 1.5,
  subtitle: 1.6,
  // 19 pt × 2 = 38 pt, under the final size of a title (26 pt × 1.5): a topic never outgrows «Расписание».
  heading: 2,
  body: 2.4,
  bodyStrong: 2.4,
  reading: 2.4,
  label: 2.4,
  caption: 2.4,
  mono: 2.4,
}

/** All text of the app: the theme's type scale and colours, Dynamic Type left on. */
export function AppText({ variant = 'body', tone = 'ink', tabular, style, maxFontSizeMultiplier, ...rest }: AppTextProps) {
  const theme = useTheme()
  return (
    <Text
      {...rest}
      maxFontSizeMultiplier={maxFontSizeMultiplier ?? MAX_SCALE[variant]}
      style={[
        theme.type[variant],
        { color: theme.colors[TONES[tone]] },
        tabular ? { fontVariant: ['tabular-nums'] } : null,
        style,
      ]}
    />
  )
}

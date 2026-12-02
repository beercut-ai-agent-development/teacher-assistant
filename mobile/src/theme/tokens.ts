// The mint palette of the web client (`web/src/themes/reload.css`, PR #21), for the phone: white
// paper, a mint-grey tint, near-black ink, a deep green action colour, a mint marker and the
// assistant's orb. The success, warning and error colours are those of the theme «Кафедра» before
// it. This is the only module with colour literals; everything else takes its colours from
// `useTheme()`. The key names are the ones the screens already use (`blue` is the action colour).

export type SchemeName = 'light' | 'dark'

export interface Palette {
  /** Page background (the web's `paper`). */
  paper: string
  /** Panels, cards, the tab bar, the composer (the web's `tint`). */
  surface: string
  /** A pressed surface, a selected segment (`tint-hover`). */
  surfacePressed: string
  /** Tile fills of the empty conversation (`sky`). */
  lavender: string
  /** Tile fill (`mint`). */
  mint: string
  /** Tile fill. */
  sand: string
  /** Main text. */
  ink: string
  /** Secondary text (`muted`). */
  graphite: string
  /** Primary action, links (`action`). */
  blue: string
  /** Text on an action fill (`on-action`). */
  onBlue: string
  /** The focus ring (`focus`). */
  focus: string
  /** The band that sweeps across «Составляю ответ…»: the paper, half seen through. */
  shimmer: string
  /** «Ждёт подтверждения». */
  highlighter: string
  /** Text on the highlighter. */
  onHighlighter: string
  /** A citation `[n]` and a chosen chip (`marker`). */
  marker: string
  /** Text on the marker. */
  onMarker: string
  /** The rail of the line of the turn. */
  rail: string
  /** A finished step's tick. */
  done: string
  /** Published, passed. */
  stamp: string
  /** Errors, an outdated version. */
  redPen: string
  /** A soft fill under an error message. */
  redPenWash: string
  /** Hairline borders of sheets, dividers (`edge`). */
  hairline: string
  /** Borders of secondary buttons and other decoration (`edge-strong`). */
  border: string
  /**
   * Edges that tell a control apart (input borders, an unselected radio ring, a switch track):
   * at least 3:1 against both paper and surface (WCAG 1.4.11).
   */
  controlBorder: string
  /** The assistant's orb: its core, three lights, its shadow and its gloss. */
  orbCore: string
  orbTeal: string
  orbBlue: string
  orbMint: string
  orbViolet: string
  orbShadow: string
  orbGloss: string
}

const light: Palette = {
  paper: '#FFFFFF',
  surface: '#E9EFED',
  surfacePressed: '#DDE8E5',
  lavender: '#C9E6FF',
  mint: '#C2F5E4',
  sand: '#F5EDDC',
  ink: '#161B1C',
  graphite: '#4D5859',
  blue: '#174B43',
  onBlue: '#FFFFFF',
  focus: '#1E6E60',
  shimmer: '#FFFFFFD9',
  highlighter: '#FFE14D',
  onHighlighter: '#161B1C',
  marker: '#D3F1E6',
  onMarker: '#13463D',
  rail: '#8ADFC9',
  done: '#1B7F63',
  stamp: '#1B8457',
  redPen: '#CC2F45',
  redPenWash: '#FCEEF0',
  hairline: '#D4DEDC',
  border: '#B3C4C1',
  controlBorder: '#5F6B6C',
  orbCore: '#0E3B4F',
  orbTeal: '#2EC4A6',
  orbBlue: '#3D8BE0',
  orbMint: '#C3FFF4',
  orbViolet: '#5743EE',
  orbShadow: '#2F5FB82E',
  orbGloss: '#FFFFFFCC',
}

const dark: Palette = {
  paper: '#111718',
  surface: '#1C2527',
  surfacePressed: '#24302F',
  lavender: '#1E4A6A66',
  mint: '#1F5A4E66',
  sand: '#393127',
  ink: '#EEF3F2',
  graphite: '#A7B3B3',
  blue: '#DDF3EC',
  onBlue: '#0E1715',
  focus: '#7FE3CD',
  shimmer: '#111718D9',
  highlighter: '#E8C93A',
  onHighlighter: '#111718',
  marker: '#1D4740',
  onMarker: '#C2F5E6',
  rail: '#3FA58E',
  done: '#5FD3B0',
  stamp: '#4CC38A',
  redPen: '#FF7A8A',
  redPenWash: '#3A1E28',
  hairline: '#2A3739',
  border: '#3E5053',
  controlBorder: '#8F9B9C',
  orbCore: '#0A2A39',
  orbTeal: '#3AD8B8',
  orbBlue: '#4F9EF0',
  orbMint: '#B8FFF0',
  orbViolet: '#6656F0',
  orbShadow: '#2BBFC238',
  orbGloss: '#FFFFFFB3',
}

export const palettes: Record<SchemeName, Palette> = { light, dark }

/** Spacing in points, on a 4-pt grid. */
export const space = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const

/** Corners: controls are slightly rounded, document sheets are square. */
export const radius = {
  none: 0,
  control: 8,
  card: 12,
  pill: 999,
} as const

/** The minimum side of anything that can be tapped. */
export const touchTarget = 44

/**
 * Font families as the fonts embedded by the `expo-font` config plugin name themselves on iOS
 * (their PostScript names). One family per weight, so `fontWeight` is never needed.
 */
export const fonts = {
  ui: 'GolosText-Regular',
  uiMedium: 'GolosText-Medium',
  uiSemiBold: 'GolosText-SemiBold',
  serif: 'Literata-Regular',
  serifMedium: 'Literata-Medium',
  serifSemiBold: 'Literata-SemiBold',
  mono: 'JetBrainsMono-Regular',
} as const

export type TextVariant =
  | 'display'
  | 'title'
  | 'heading'
  | 'body'
  | 'bodyStrong'
  | 'reading'
  | 'label'
  | 'caption'
  | 'mono'

export interface TypeStyle {
  fontFamily: string
  fontSize: number
  lineHeight: number
  letterSpacing?: number
}

/** The type scale. Literata for headings and reading text, Golos Text for the interface. */
export const type: Record<TextVariant, TypeStyle> = {
  display: { fontFamily: fonts.serifSemiBold, fontSize: 32, lineHeight: 38, letterSpacing: -0.4 },
  title: { fontFamily: fonts.serifSemiBold, fontSize: 24, lineHeight: 30, letterSpacing: -0.2 },
  heading: { fontFamily: fonts.serifMedium, fontSize: 18, lineHeight: 24 },
  body: { fontFamily: fonts.ui, fontSize: 16, lineHeight: 22 },
  bodyStrong: { fontFamily: fonts.uiMedium, fontSize: 16, lineHeight: 22 },
  reading: { fontFamily: fonts.serif, fontSize: 17, lineHeight: 26 },
  label: { fontFamily: fonts.uiMedium, fontSize: 15, lineHeight: 20 },
  caption: { fontFamily: fonts.ui, fontSize: 13, lineHeight: 18 },
  mono: { fontFamily: fonts.mono, fontSize: 14, lineHeight: 20 },
}

export interface Theme {
  scheme: SchemeName
  colors: Palette
  space: typeof space
  radius: typeof radius
  type: typeof type
  fonts: typeof fonts
  touchTarget: number
}

export function themeFor(scheme: SchemeName): Theme {
  return { scheme, colors: palettes[scheme], space, radius, type, fonts, touchTarget }
}

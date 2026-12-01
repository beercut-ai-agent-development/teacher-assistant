// The theme «Кафедра» of the web client, for the phone: paper, ink, graphite, a ballpoint blue,
// a highlighter, a green stamp and a red pen. This is the only module with colour literals;
// everything else takes its colours from `useTheme()`.

export type SchemeName = 'light' | 'dark'

export interface Palette {
  /** Page background. */
  paper: string
  /** Panels, cards, the tab bar. */
  surface: string
  /** A pressed surface, a selected segment. */
  surfacePressed: string
  lavender: string
  mint: string
  sand: string
  /** Main text. */
  ink: string
  /** Secondary text. */
  graphite: string
  /** Primary action, links, focus. */
  blue: string
  /** Text on a blue fill. */
  onBlue: string
  /** Citations, «ждёт подтверждения». */
  highlighter: string
  /** Text on the highlighter. */
  onHighlighter: string
  /** Published, passed. */
  stamp: string
  /** Errors, an outdated version. */
  redPen: string
  /** A soft fill under an error message. */
  redPenWash: string
  /** Hairline borders of sheets, dividers. */
  hairline: string
  /** Borders of secondary buttons and other decoration. */
  border: string
  /**
   * Edges that tell a control apart (input borders, an unselected radio ring, a switch track):
   * at least 3:1 against both paper and surface (WCAG 1.4.11).
   */
  controlBorder: string
}

const light: Palette = {
  paper: '#FAFBFD',
  surface: '#F0F3F8',
  surfacePressed: '#E2E7F0',
  lavender: '#EAEAFB',
  mint: '#E1F2EB',
  sand: '#F5EDDC',
  ink: '#172044',
  graphite: '#586079',
  blue: '#2A3FC0',
  onBlue: '#FFFFFF',
  highlighter: '#FFE14D',
  onHighlighter: '#172044',
  stamp: '#1B8457',
  redPen: '#CC2F45',
  redPenWash: '#FCEEF0',
  hairline: '#DCE1EA',
  border: '#B9C0CF',
  controlBorder: '#7D869C',
}

const dark: Palette = {
  paper: '#11151E',
  surface: '#1A2030',
  surfacePressed: '#252D42',
  lavender: '#292B48',
  mint: '#1B3733',
  sand: '#393127',
  ink: '#E6EAF4',
  graphite: '#9BA4BC',
  blue: '#8C9BFF',
  onBlue: '#11151E',
  highlighter: '#E8C93A',
  onHighlighter: '#11151E',
  stamp: '#4CC38A',
  redPen: '#FF7A8A',
  redPenWash: '#3A1E28',
  hairline: '#2A3247',
  border: '#46506A',
  controlBorder: '#69738F',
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

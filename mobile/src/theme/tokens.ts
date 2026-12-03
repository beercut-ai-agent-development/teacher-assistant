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
  /** Ground of the tab screens and sign-in; paper sections sit on it (`reload-canvas`). */
  canvas: string
  /** A document sheet (`PaperSheet`) (`reload-sheet`). */
  sheet: string
  /** The sign-in card: paper, a little see-through (`reload-glass`). */
  glass: string
  /** Card shadows (`reload-shadow`). */
  shadow: string
  /** The glow around the landing composer (`reload-halo`). */
  halo: string
  /** Placeholders and disabled text (`reload-quiet`). */
  quiet: string
  /** The soft focus ring of fields and the composer (`reload-focus-soft`). */
  focusSoft: string
  /** Text of a pressed citation (on `rail`). */
  onRail: string
  /** Field background (`reload-control`). */
  control: string
  /** A pressed chip or tab (`reload-control-hover`). */
  controlHover: string
  /** Sheets, dialogs, the composer's actions panel (`reload-menu`). */
  menu: string
  /** A selected chip, tab or segment, and its text (`reload-menu-option`). */
  menuOption: string
  onMenuOption: string
  /** Shadow of floating panels (`reload-menu-shadow`). */
  menuShadow: string
  /** Secondary button and token fill (`color-neutral`). */
  neutral: string
  /** The press layer over a button (`color-overlay-pressed`). */
  overlayPressed: string
  /** Banner fills and their text, by status. */
  errorMuted: string
  onErrorMuted: string
  successMuted: string
  onSuccessMuted: string
  warningMuted: string
  onWarningMuted: string
  infoMuted: string
  onInfoMuted: string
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
  canvas: '#F2F5F4',
  sheet: '#FFFFFF',
  glass: '#FFFFFFD9',
  shadow: '#1E3A3614',
  halo: '#82CFDF38',
  quiet: '#5F6B6C',
  focusSoft: '#1E6E602E',
  onRail: '#161B1C',
  control: '#FFFFFF',
  controlHover: '#EAF2F1',
  menu: '#FCFEFE',
  menuOption: '#DCEEE9',
  onMenuOption: '#164F43',
  menuShadow: '#2537442B',
  neutral: '#0000000F',
  overlayPressed: '#0000001A',
  errorMuted: '#ECCBCB',
  onErrorMuted: '#75001B',
  successMuted: '#AEE3C4',
  onSuccessMuted: '#02482C',
  warningMuted: '#FFEE99',
  onWarningMuted: '#463B00',
  infoMuted: '#CBD4EC',
  onInfoMuted: '#1B2896',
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
  canvas: '#0B0F10',
  sheet: '#172022',
  glass: '#151C1EE6',
  shadow: '#00000066',
  halo: '#2BBFC22E',
  quiet: '#8F9B9C',
  focusSoft: '#7FE3CD33',
  onRail: '#0B0F10',
  control: '#191D20',
  controlHover: '#2A3539',
  menu: '#1D2326',
  menuOption: '#244941',
  onMenuOption: '#D6FFF1',
  menuShadow: '#00000099',
  neutral: '#FFFFFF1A',
  overlayPressed: '#FFFFFF1A',
  errorMuted: '#FF97993D',
  onErrorMuted: '#F4B3B3',
  successMuted: '#8BC9A63D',
  onSuccessMuted: '#A0D5B6',
  warningMuted: '#DDC0203D',
  onWarningMuted: '#EFD12F',
  infoMuted: '#A0B7F63D',
  onInfoMuted: '#B8C6EA',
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

/** The web's spacing step: step n is n × 4 pt (`step(1.5)` = 6, `step(5)` = 20, `step(10)` = 40). */
export const step = (n: number) => n * 4

/** Corners by role, as on the web client; document sheets are square. */
export const radius = {
  none: 0,
  /** A citation, a token. */
  token: 4,
  button: 6,
  /** A banner, a role card. */
  banner: 7,
  /** An icon tile in a card. */
  tile: 10,
  /** A field, a chip, a tab. */
  control: 12,
  /** A reply card, the line of the turn, a lesson. */
  card: 14,
  /** The composer, a menu, an action card. */
  panel: 16,
  /** A paper section on the canvas. */
  screen: 18,
  /** The user's bubble, and its tight corner. */
  bubble: 18,
  bubbleTail: 6,
  /** The sign-in card. */
  hero: 20,
  frame: 22,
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
  | 'subtitle'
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

/**
 * The type scale of the web client on a phone (its touch scale). Golos Text is the interface's
 * voice, headings included; Literata is for paper only (`reading`, document sheets).
 */
export const type: Record<TextVariant, TypeStyle> = {
  display: { fontFamily: fonts.uiSemiBold, fontSize: 32, lineHeight: 35, letterSpacing: -1.44 },
  title: { fontFamily: fonts.uiSemiBold, fontSize: 26, lineHeight: 36, letterSpacing: -0.52 },
  subtitle: { fontFamily: fonts.uiSemiBold, fontSize: 22, lineHeight: 32, letterSpacing: -0.44 },
  heading: { fontFamily: fonts.uiSemiBold, fontSize: 19, lineHeight: 28 },
  body: { fontFamily: fonts.ui, fontSize: 16, lineHeight: 24 },
  bodyStrong: { fontFamily: fonts.uiMedium, fontSize: 16, lineHeight: 24 },
  reading: { fontFamily: fonts.serif, fontSize: 16, lineHeight: 24 },
  label: { fontFamily: fonts.uiMedium, fontSize: 16, lineHeight: 24 },
  caption: { fontFamily: fonts.ui, fontSize: 14, lineHeight: 20 },
  // Code stays 14/20, as in the editors: SQL lines wrap less on a phone.
  mono: { fontFamily: fonts.mono, fontSize: 14, lineHeight: 20 },
}

/** Shadows of the web client, as `boxShadow` values. */
export interface Shadows {
  /** A card, an action tile, a paper section. */
  card: string
  /** A document sheet: a contact shadow and a long soft one. */
  sheet: string
  /** A floating panel: the composer's actions. */
  menu: string
  /** The sign-in card (the web's `--shadow-med`). */
  hero: string
}

function shadowsFor(scheme: SchemeName, colors: Palette): Shadows {
  return {
    card: `0 1px 2px ${colors.shadow}`,
    sheet: `0 1px 2px ${colors.shadow}, 0 13px 26px -19px ${colors.shadow}`,
    menu: `0 10px 26px ${colors.menuShadow}`,
    hero:
      scheme === 'dark'
        ? '0 2px 4px #00000059, 0 4px 12px #00000080, inset 0 0 0 1px #FFFFFF1F'
        : '0 2px 4px #0000000D, 0 4px 12px #0000001A',
  }
}

export interface Theme {
  scheme: SchemeName
  colors: Palette
  shadow: Shadows
  space: typeof space
  radius: typeof radius
  type: typeof type
  fonts: typeof fonts
  touchTarget: number
}

export function themeFor(scheme: SchemeName): Theme {
  const colors = palettes[scheme]
  return { scheme, colors, shadow: shadowsFor(scheme, colors), space, radius, type, fonts, touchTarget }
}

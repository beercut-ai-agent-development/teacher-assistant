// Colours handed to the React Bits components. They mirror the «Кафедра» theme
// (themes/kafedra/kafedra.settings.json): React Bits takes literal colours as props and cannot
// read the theme's CSS variables, so this is the one place they are repeated.

export const palette = {
  light: {
    paper: '#FAFBFD',
    ink: '#172044',
    graphite: '#586079',
    ballpoint: '#2A3FC0',
    highlighter: '#FFE14D',
    stamp: '#1B8457',
    redPen: '#CC2F45',
  },
  dark: {
    paper: '#11151E',
    ink: '#E6EAF4',
    graphite: '#9BA4BC',
    ballpoint: '#8C9BFF',
    highlighter: '#E8C93A',
    stamp: '#4CC38A',
    redPen: '#FF7A8A',
  },
} as const

/** Ink-blue stops of the sign-in background: ballpoint blue fading through a lighter wash. */
export const auroraStops = {
  light: ['#2A3FC0', '#6F82F0', '#2A3FC0'],
  dark: ['#1F2F9E', '#5B6CE8', '#2A3FC0'],
} as const

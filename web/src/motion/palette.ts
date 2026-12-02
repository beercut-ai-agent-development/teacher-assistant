// Colours handed to the pieces that cannot read CSS variables: the WebGL orb and aurora, the
// click sparks, and the page ground painted before the app loads (index.html). They are the
// palette block of src/themes/reload.css repeated as literals; palette.test.ts keeps the two equal.

export const palette = {
  light: {
    /** --reload-canvas: the page ground. */
    canvas: '#f2f5f4',
    /** --reload-paper: the surface the conversation lies on. */
    paper: '#ffffff',
    /** --reload-done: the green of a finished step and of the stamp's sparks. */
    done: '#1b7f63',
    /** --reload-rail: the mint of the line of the turn. */
    rail: '#8adfc9',
    orbCore: '#0e3b4f',
    orbTeal: '#2ec4a6',
    orbBlue: '#3d8be0',
    orbMint: '#c3fff4',
    /** --reload-orb-violet: the logo's violet, the depth of the orb's sphere. */
    orbViolet: '#5743ee',
  },
  dark: {
    canvas: '#0b0f10',
    paper: '#111718',
    done: '#5fd3b0',
    rail: '#3fa58e',
    orbCore: '#0a2a39',
    orbTeal: '#3ad8b8',
    orbBlue: '#4f9ef0',
    orbMint: '#b8fff0',
    orbViolet: '#6656f0',
  },
} as const

export type Appearance = keyof typeof palette

/** The sign-in aurora: mint and sky of the palette, deeper in the dark. */
export const auroraStops = {
  light: ['#7fe3cd', '#9ccff5', '#5cc9b3'],
  dark: ['#1d7f6e', '#2c6fa8', '#1e9c86'],
} as const

/// <reference types="node" />
// The literal colours of palette.ts are the palette block of reload.css: one palette, two copies.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { palette } from './palette'

// Paths from the web project's root, where the tests run.
const css = readFileSync('src/themes/reload.css', 'utf8')
const html = readFileSync('index.html', 'utf8')

const TOKENS: Record<keyof typeof palette.light, string> = {
  canvas: '--reload-canvas',
  paper: '--reload-paper',
  done: '--reload-done',
  rail: '--reload-rail',
  orbCore: '--reload-orb-core',
  orbTeal: '--reload-orb-teal',
  orbBlue: '--reload-orb-blue',
  orbMint: '--reload-orb-mint',
  orbViolet: '--reload-orb-violet',
}

function cssPair(token: string): [string, string] {
  const match = css.match(new RegExp(`${token}:\\s*light-dark\\((#[0-9a-f]+),\\s*(#[0-9a-f]+)\\)`, 'i'))
  if (!match) throw new Error(`${token} is not in the palette block`)
  return [match[1].toLowerCase(), match[2].toLowerCase()]
}

describe('palette.ts', () => {
  it.each(Object.entries(TOKENS))('%s equals %s of reload.css', (key, token) => {
    const name = key as keyof typeof palette.light
    expect([palette.light[name], palette.dark[name]]).toEqual(cssPair(token))
  })

  it('paints the same ground before the app loads', () => {
    expect(html).toContain(`'${palette.dark.canvas}'`)
    expect(html).toContain(`'${palette.light.canvas}'`)
  })
})

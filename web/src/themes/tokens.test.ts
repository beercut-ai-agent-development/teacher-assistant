// Every `var(--name)` in the look's two style sheets must name a custom property that exists at
// run time: one the Astryx core or the «Кафедра» theme defines, or one the palette block of these
// sheets defines. An undefined token fails silently in the browser (a `width: var(--spacing-14)`
// is simply ignored, and the logo it sized grew to 560 px), so it is caught here instead.
/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Read from disk: the tests run with `css: false`, so a `?raw` import of a style sheet is empty.
// Paths from the web project's root, where the tests run.
const read = (path: string) => readFileSync(path, 'utf8')
const core = read('node_modules/@astryxdesign/core/dist/astryx.css')
const theme = read('src/themes/kafedra/kafedra.css')
const reload = read('src/themes/reload.css')
const controls = read('src/themes/reload-controls.css')

const SHEETS = { 'reload.css': reload, 'reload-controls.css': controls }

function defined(...sources: string[]): Set<string> {
  const names = new Set<string>()
  for (const source of sources) for (const match of source.matchAll(/(--[\w-]+)\s*:/g)) names.add(match[1])
  return names
}

function used(source: string): string[] {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '')
  return [...withoutComments.matchAll(/var\(\s*(--[\w-]+)/g)].map(match => match[1])
}

describe('the look’s style sheets', () => {
  const known = defined(core, theme, reload, controls)

  it.each(Object.entries(SHEETS))('%s uses only tokens that exist', (_name, source) => {
    const missing = [...new Set(used(source))].filter(name => !known.has(name))
    expect(missing).toEqual([])
  })

  it('would catch a token beyond the spacing scale', () => {
    expect(known.has('--spacing-12')).toBe(true)
    expect(known.has('--spacing-14')).toBe(false)
  })

  it('keep every colour in the palette block', () => {
    // Outside the palette block a rule names a colour only through a variable.
    for (const [name, source] of Object.entries(SHEETS)) {
      const rules = (source.split('/* palette:end */').at(-1) ?? '').replace(/\/\*[\s\S]*?\*\//g, '')
      const stray = rules.match(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/gi) ?? []
      expect({ sheet: name, stray }).toEqual({ sheet: name, stray: [] })
    }
  })
})

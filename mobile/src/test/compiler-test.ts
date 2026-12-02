// The suite runs the app compiled as the phone runs it, React Compiler included (jest.config.js).
// That proves a screen's render pure only while the compiler does compile the screen: one it skips
// (it cannot lower a `try … finally`, for one) runs uncompiled here and on the phone alike, until a
// change or a newer compiler compiles it and caches what its render reads. The chat screen reads the
// most shared state (`lib/chatDraft`), so it must stay compiled.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { transformFileSync } = require('@babel/core') as typeof import('@babel/core')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const jestConfig = require('../../jest.config') as {
  transform: Record<string, [string, { root: string; presets: unknown[]; caller: object }]>
}

/** One file of the app as jest.config.js transforms it. */
function compile(file: string): string {
  const [, { root, presets, caller }] = jestConfig.transform['\\.[jt]sx?$']
  const filename = `${root}/${file}`
  const out = transformFileSync(filename, { root, filename, babelrc: false, configFile: false, presets: presets as never, caller: caller as never })
  return out?.code ?? ''
}

it('compiles the chat screen with the React Compiler, so the flow tests run it as the phone does', () => {
  const code = compile('src/app/(app)/index.tsx')
  expect(code).toMatch(/function ChatScreen\(\)\s*\{\s*var \$\s*=\s*\(0,\s*_compilerRuntime\.c\)\(\d+\)/)
})

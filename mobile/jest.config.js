// Jest runs the app's code compiled as Metro compiles it for the device, React Compiler included
// (`experiments.reactCompiler` in app.json). jest-expo's transform leaves the compiler out: its
// babel caller does not say `supportsReactCompiler`, so a render that reads mutable state would pass
// here and break on the phone. This adds that one flag to jest-expo's own transform.
const expoPreset = require('jest-expo/jest-preset')

const SOURCES = '\\.[jt]sx?$'
const [babelJest, babelOptions] = expoPreset.transform[SOURCES]

module.exports = {
  preset: 'jest-expo',
  transform: {
    [SOURCES]: [babelJest, { ...babelOptions, caller: { ...babelOptions.caller, supportsReactCompiler: true } }],
  },
  setupFilesAfterEnv: ['./jest.setup.ts'],
  testMatch: ['<rootDir>/src/**/*-test.[jt]s?(x)'],
}

// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config')
const expoConfig = require('eslint-config-expo/flat')
const globals = require('globals')

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'ios/*', 'android/*', '.expo/*', '.tmp/*', 'src/api/schema.d.ts'],
  },
  {
    files: ['jest.setup.ts', 'src/**/*-test.ts', 'src/**/*-test.tsx', 'src/test/**/*'],
    languageOptions: { globals: { ...globals.jest } },
  },
])

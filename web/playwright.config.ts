import { defineConfig, devices } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const url = 'http://127.0.0.1:8020'

export default defineConfig({
  testDir: './e2e',
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL: url, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    cwd: root,
    // Built first, so a local run never tests a stale bundle.
    command:
      'npm --prefix web run build && uv run --locked uvicorn app.api.main:create_app --factory --host 127.0.0.1 --port 8020',
    timeout: 180_000,
    url: `${url}/api/health`,
    env: {
      DB_PATH: join(mkdtempSync(join(tmpdir(), 'teacher-e2e-')), 'app.db'),
      DEMO_ACCESS_CODE: '',
      LLM_OFFLINE: 'true',
      STAND_NOW: '2026-12-02T08:00:00+09:00',
      WEB_DIST: 'web/dist',
    },
  },
})

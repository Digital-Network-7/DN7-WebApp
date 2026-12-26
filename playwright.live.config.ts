import { defineConfig } from '@playwright/test'
import base from './playwright.config'
export default defineConfig({
  ...base,
  testMatch: '**/*.live.spec.ts',
  testIgnore: ['**/*.enrollment.live.spec.ts'],
  workers: 1,
  preserveOutput: 'never',
  webServer: [
    {
      command: 'node tests/run-server.mjs',
      url: 'http://127.0.0.1:18700/api/v1/auth/me',
      reuseExistingServer: false,
      timeout: 20_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
    },
    {
      command: 'npm run preview',
      url: 'http://localhost:5173',
      reuseExistingServer: false,
      timeout: 20_000,
    },
  ],
})

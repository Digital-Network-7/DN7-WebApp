import { defineConfig } from '@playwright/test'
import base from './playwright.config'

export default defineConfig({
  ...base,
  testMatch: '**/*.files.spec.ts',
  testIgnore: [],
  workers: 1,
  preserveOutput: 'never',
  webServer: {
    command: 'node tests/file-preview.mjs',
    url: 'http://localhost:5173',
    reuseExistingServer: false,
    timeout: 30000,
  },
})

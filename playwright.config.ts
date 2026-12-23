import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  testIgnore: ['**/*.live.spec.ts', '**/*.files.spec.ts'],
  use: {
    baseURL: 'http://localhost:5173',
    browserName: process.env.DN7_BROWSER === 'firefox' ? 'firefox' : 'chromium',
    channel: process.env.DN7_BROWSER === 'chrome' ? 'chrome' : undefined,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
    viewport: { width: 1366, height: 850 },
  },
  webServer: {
    command: 'npm run preview',
    url: 'http://localhost:5173',
    reuseExistingServer: false,
    timeout: 20_000,
  },
})

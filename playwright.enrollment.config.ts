import { defineConfig } from '@playwright/test'
import base from './playwright.config'
export default defineConfig({
  ...base,
  testMatch: '**/*.enrollment.live.spec.ts',
  testIgnore: [],
  workers: 1,
  preserveOutput: 'never',
})

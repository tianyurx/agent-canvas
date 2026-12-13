import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  workers: 1,
  reporter: 'line',
  use: {
    baseURL: 'http://127.0.0.1:1420',
    viewport: {width: 1440, height: 900},
    launchOptions: { executablePath: process.env.CANVAS_CHROMIUM || undefined }
  },
  webServer: {
    command: 'npm run dev',
    url: 'http://127.0.0.1:1420/',
    reuseExistingServer: !process.env.CI
  }
})

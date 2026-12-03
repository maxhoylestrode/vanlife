import { defineConfig } from '@playwright/test'

// Software GL flags let the 3D canvas run on CI machines with no GPU. Locally you can drop them.
const GL = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
]

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:5173',
    viewport: { width: 1440, height: 860 },
    launchOptions: {
      args: GL,
      // In the cloud sandbox browsers are pre-installed; elsewhere leave this unset and run `npx playwright install chromium`.
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
    },
    acceptDownloads: true,
  },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 5173',
    url: 'http://127.0.0.1:5173',
    reuseExistingServer: true,
    timeout: 60_000,
  },
})

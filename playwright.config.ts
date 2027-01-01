import { defineConfig, devices } from '@playwright/test';

const url = 'http://127.0.0.1:4173';

export default defineConfig({
  testDir: './tests/regression',
  // The size-boundary fixtures are 20 MiB each; one worker keeps peak
  // memory predictable on small CI runners.
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [
    ['list'],
    ['html', { open: 'never' }],
    ['junit', { outputFile: 'test-results/regression.xml' }],
  ],
  use: {
    baseURL: url,
    ...devices['Desktop Chrome'],
    // These are local data-processing regressions, not service worker tests.
    serviceWorkers: 'block',
    acceptDownloads: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {},
  },
  webServer: {
    command: 'pnpm --filter @csvguard-lite/web preview --host 127.0.0.1 --port 4173 --strictPort',
    url,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});

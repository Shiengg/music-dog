import { defineConfig, devices } from '@playwright/test';

// Set CHROME_BIN to reuse an already-downloaded Chromium instead of `npx playwright install`.
const executablePath = process.env.CHROME_BIN || undefined;

export default defineConfig({
  testDir: './tests/e2e',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: 'http://127.0.0.1:5188',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      executablePath,
      args: ['--autoplay-policy=no-user-gesture-required'],
    },
  },
  webServer: {
    // Tests drive a fake YouTube player: keep link AutoMix from swapping in the server stream.
    command: 'LINK_AUDIO=off npm run dev',
    url: 'http://127.0.0.1:5188/health',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
  projects: [
    {
      name: 'desktop-chrome',
      use: { ...devices['Desktop Chrome'], channel: executablePath ? undefined : 'chromium', viewport: { width: 1440, height: 900 } },
    },
  ],
});

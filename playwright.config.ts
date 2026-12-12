import { defineConfig, devices } from '@playwright/test';

// Set CHROME_BIN to reuse an already-downloaded Chromium instead of `npx playwright install`.
const executablePath = process.env.CHROME_BIN || undefined;

/**
 * Render WebGL on the real GPU. Headless Chromium otherwise falls back to SwiftShader (CPU), where
 * the 3D room takes ~3.5 s per frame and the join preview blocks typing, so every WebGL test crawls
 * into its timeout. Without a usable GPU Chromium still falls back to SwiftShader.
 */
const gpuArgs = ['--ignore-gpu-blocklist', '--enable-gpu', ...(process.platform === 'linux' ? ['--use-angle=vulkan', '--enable-features=Vulkan'] : [])];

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
      args: ['--autoplay-policy=no-user-gesture-required', ...gpuArgs],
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

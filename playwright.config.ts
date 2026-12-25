import { defineConfig, devices } from '@playwright/test';

const isCI = Boolean(process.env.CI);

const testEnv = process.env.TEST_ENV || 'local';

const isLocal = testEnv === 'local';

const baseURL = isLocal
  ? 'http://localhost:3000?mode=e2e'
  : 'https://nusr.github.io/excel?mode=e2e';

process.env.BASE_URL = baseURL;

// Avoid Linux headless WebKit's accelerated canvas rendering hangs.
const webkitLaunchOptions =
  process.platform === 'linux'
    ? { env: { ...process.env, WEBKIT_SKIA_ENABLE_CPU_RENDERING: '1' } }
    : {};

// See https://playwright.dev/docs/test-configuration.
export default defineConfig({
  failOnFlakyTests: false,
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!isCI,
  retries: isCI ? 1 : 0,
  workers: 5,
  reporter: [['html', { open: 'never' }], ['github'], ['list']],
  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    navigationTimeout: 10 * 1000,
    actionTimeout: 10 * 1000,
    locale: 'en-US',
    timezoneId: 'Asia/Shanghai',
    headless: true,
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        permissions: ['clipboard-read', 'clipboard-write'],
      },
    },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'], launchOptions: webkitLaunchOptions },
    },
    { name: 'mobile-chrome', use: { ...devices['Pixel 5'] } },
  ],
  // The e2e suite drives the app with its local (no-backend) storage provider, so
  // only the frontend dev server is needed. Starting the backend as well made the
  // suite depend on excel-collab's build output and on a `.env.development` race,
  // which broke the CI run with "Cannot find module .../lib/protocol.cjs".
  webServer: isLocal
    ? {
        command: 'yarn workspace frontend start',
        url: baseURL,
        env: { VITE_BACKEND_URL: '', VITE_WEBSOCKET_URL: '' },
        reuseExistingServer: !isCI,
        timeout: 120 * 1000,
      }
    : undefined,
  expect: {
    timeout: 10 * 1000,
  },
});

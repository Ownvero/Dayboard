import { defineConfig, devices } from '@playwright/test';
const channel = process.env.CI ? {} : { channel: 'chrome' };
const server = (port: number) => ({
  command: 'node e2e/server.ts', url: `http://127.0.0.1:${port}/health`, reuseExistingServer: false, env: { PORT: String(port) },
});
export default defineConfig({
  testDir: 'e2e', timeout: 40_000, workers: 2, reporter: 'list',
  use: { ...channel, timezoneId: 'Europe/London', locale: 'en-GB', serviceWorkers: 'block' },
  projects: [
    { name: 'laptop', use: { ...devices['Desktop Chrome'], ...channel, viewport: { width: 1360, height: 860 }, baseURL: 'http://127.0.0.1:4871' } },
    { name: 'phone', use: { ...devices['Pixel 7'], ...channel, colorScheme: 'dark', baseURL: 'http://127.0.0.1:4872' } },
  ],
  webServer: [server(4871), server(4872)],
});

// The UI tests (tests/ui/*.spec.mjs): the pages driven in a real Chromium, a real mouse and keyboard. Slow next to the
// unit tests (half a minute or more): run them only after larger changes (tests/README.md).
//   npx playwright test            all of them
//   npx playwright test compose    the files matching "compose"
import { defineConfig } from '@playwright/test';

const PORT = 8150;
export default defineConfig({
  testDir: 'tests/ui',
  testMatch: '*.spec.mjs',
  timeout: 60_000, // a busy machine runs them slower: a test that passes stays as quick
  fullyParallel: true,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    browserName: 'chromium',
    viewport: { width: 1280, height: 800 },
    trace: 'retain-on-failure',
  },
  webServer: { command: `node tests/ui/serve.mjs ${PORT}`, url: `http://localhost:${PORT}/index.html`, reuseExistingServer: true },
});

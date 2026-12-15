import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { DEMO_API_PORT, DEMO_APP_PORT, DEMO_BASE_API_PORT, DEMO_LOG_DIR } from "./ports";

/** 065K: the mocked demo rehearsal, apart from the shared browser suite (see README.md).
 *
 * 1. Build with the rewrites pointing at the demo mock, in a separate copy of `web/` when
 *    another job uses this one's `.next`:
 *      LISTING_API_URL=http://127.0.0.1:4110 npm run build
 * 2. Run: npx playwright test --config e2e/demo-journey/playwright.config.ts
 *    and again with SELLER_DRAFTS_ENABLED=false for the switched-off scripts.
 *    Server paths are relative to this file. DEMO_APP_DIR serves another built `web/` folder
 *    (an absolute path); DEMO_LOG_DIR collects the logs. */
// 065B reads SELLER_DRAFTS_ENABLED in the web server too, so the switch is set once per run for
// both servers and changing it means restarting them, as a release or a rollback would. A run
// takes the scripts tagged for its setting: on (the demo) by default, off for the rollback.
const DRAFTS_ENABLED = /^(1|true|yes|on)$/i.test(process.env.SELLER_DRAFTS_ENABLED ?? "true");
const SWITCH = { SELLER_DRAFTS_ENABLED: String(DRAFTS_ENABLED) };

export default defineConfig({
  testDir: ".",
  testMatch: "*.journey.ts",
  grep: DRAFTS_ENABLED ? /@drafts-on/ : /@drafts-off/,
  // One browser job per machine, and the mocks keep their state in memory.
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  reporter: [["list"], ["json", { outputFile: path.join(DEMO_LOG_DIR, "results.json") }]],
  outputDir: path.join(DEMO_LOG_DIR, "artifacts"),
  use: {
    baseURL: `http://127.0.0.1:${DEMO_APP_PORT}`,
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
    locale: "he-IL",
    timezoneId: "Asia/Jerusalem",
  },
  webServer: [
    {
      command: "node e2e/mock-api.mjs",
      cwd: "../..",
      url: `http://127.0.0.1:${DEMO_BASE_API_PORT}/__calls`,
      env: { MOCK_API_PORT: String(DEMO_BASE_API_PORT) },
      reuseExistingServer: false,
    },
    {
      command: "node e2e/demo-journey/demo-api.mjs",
      cwd: "../..",
      url: `http://127.0.0.1:${DEMO_API_PORT}/__demo/calls`,
      env: { DEMO_API_PORT: String(DEMO_API_PORT), BASE_MOCK_API_PORT: String(DEMO_BASE_API_PORT), ...SWITCH },
      reuseExistingServer: false,
    },
    {
      command: `npx next start --port ${DEMO_APP_PORT}`,
      cwd: process.env.DEMO_APP_DIR ?? "../..",
      url: `http://127.0.0.1:${DEMO_APP_PORT}/he`,
      // The server components call the API directly, so the server needs it as well as the build.
      env: { LISTING_API_URL: `http://127.0.0.1:${DEMO_API_PORT}`, ...SWITCH },
      reuseExistingServer: false,
    },
  ],
});

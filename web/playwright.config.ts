import { defineConfig, devices } from "@playwright/test";
import { APP_PORT, MOCK_API_PORT } from "./e2e/helpers";

/** Browser tests against the production build (`npm run build` first, with
 * LISTING_API_URL pointing at the mock API so the build's rewrites reach it). */
export default defineConfig({
  testDir: "./e2e",
  // The mock API keeps sign-ups and bids in memory, so tests run one at a time.
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "node e2e/mock-api.mjs",
      url: `http://127.0.0.1:${MOCK_API_PORT}/__calls`,
      env: { MOCK_API_PORT: String(MOCK_API_PORT) },
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `npx next start --port ${APP_PORT}`,
      url: `http://127.0.0.1:${APP_PORT}/he`,
      env: { LISTING_API_URL: `http://127.0.0.1:${MOCK_API_PORT}` },
      reuseExistingServer: !process.env.CI,
    },
  ],
});

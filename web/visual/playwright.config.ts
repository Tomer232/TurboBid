import { defineConfig, devices } from "@playwright/test";
import { VISUAL_APP_PORT, VISUAL_MOCK_API_PORT } from "./ports";

/** Spec 023 section 6: screenshots of the same states on two builds, for comparing by eye and
 * by pixel. Local only, never in CI.
 *
 * 1. Build each app with its API rewrites pointing at the visual mock API:
 *      LISTING_API_URL=http://127.0.0.1:4310 npm run build
 *    For `main`, build a copy of its `web/` (with `docs/design/` beside it) the same way.
 * 2. Capture each build; VISUAL_APP_DIR is the absolute path of the `web/` folder to serve
 *    (default: this one):
 *      VISUAL_LABEL=main VISUAL_APP_DIR=/path/to/main/web npm run visual:capture
 *      VISUAL_LABEL=branch npm run visual:capture
 *    VISUAL_STATES=shell (or a comma list of state names) captures only those states.
 * 3. Compare: npm run visual:compare -- main branch
 *
 * Screenshots go to `visual-output/<label>/`, which git ignores. */
export default defineConfig({
  testDir: ".",
  testMatch: "capture.spec.ts",
  workers: 1,
  reporter: "list",
  outputDir: "../visual-output/.playwright",
  use: {
    baseURL: `http://127.0.0.1:${VISUAL_APP_PORT}`,
    ...devices["Desktop Chrome"],
  },
  webServer: [
    {
      command: "node e2e/mock-api.mjs",
      cwd: "..",
      url: `http://127.0.0.1:${VISUAL_MOCK_API_PORT}/__calls`,
      env: { MOCK_API_PORT: String(VISUAL_MOCK_API_PORT) },
      reuseExistingServer: false,
    },
    {
      command: `npx next start --port ${VISUAL_APP_PORT}`,
      cwd: process.env.VISUAL_APP_DIR ?? "..",
      url: `http://127.0.0.1:${VISUAL_APP_PORT}/he`,
      // The server components call the API directly, so the server needs it as well as the build.
      env: { LISTING_API_URL: `http://127.0.0.1:${VISUAL_MOCK_API_PORT}` },
      reuseExistingServer: false,
    },
  ],
});

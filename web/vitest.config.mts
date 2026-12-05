import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.ts"],
    setupFiles: ["./test/setup.ts"],
    restoreMocks: true,
    // next-intl imports `next/navigation` without an extension, which only a bundler
    // resolves; inlining lets Vite resolve it (and the test's mock of it apply).
    server: { deps: { inline: ["next-intl"] } },
  },
});

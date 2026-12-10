/**
 * Tests de bout en bout (Chromium headless) sur la version construite (`vite preview`).
 * Lancer depuis la racine : `pnpm e2e` (construit puis teste). Les captures d'écran
 * destinées à la documentation sont écrites dans docs/demo/.
 */
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.e2e.ts",
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:4173",
    // Tablette paysage (iPad 10,9" : 1180 × 820), tactile.
    ...devices["Desktop Chrome"],
    viewport: { width: 1180, height: 820 },
    hasTouch: true,
    serviceWorkers: "block",
    locale: "fr-FR",
    // Thème sombre par défaut sur le terrain (ENF-4).
    colorScheme: "dark",
  },
  webServer: {
    command: "pnpm exec vite preview --port 4173 --strictPort",
    url: "http://localhost:4173",
    reuseExistingServer: true,
    timeout: 60_000,
  },
});

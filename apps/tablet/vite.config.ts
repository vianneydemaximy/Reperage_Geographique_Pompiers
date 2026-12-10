import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

// PWA installable, utilisable hors ligne : tout (WASM OpenCV, OCR, pdf.js)
// est précaché par le service worker au premier chargement.
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icon.svg"],
      manifest: {
        name: "Repérage pompiers — plans",
        short_name: "Repérage",
        description: "Numérisation des plans d'évacuation pour le chef d'agrès",
        lang: "fr",
        theme_color: "#111827",
        background_color: "#111827",
        display: "standalone",
        orientation: "any",
        icons: [{ src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any maskable" }],
      },
      workbox: {
        globPatterns: ["**/*.{js,mjs,css,html,svg,wasm,gz,png,json}"],
        maximumFileSizeToCacheInBytes: 40 * 1024 * 1024,
      },
      devOptions: { enabled: false },
    }),
  ],
  worker: { format: "es" },
  optimizeDeps: {
    // OpenCV.js est un module UMD/CommonJS : en développement, Vite doit le
    // convertir en ESM, sinon `import cvModule from` échoue (« no export named
    // default »). Le build de production le convertit déjà.
    include: ["@techstark/opencv-js"],
  },
  build: { target: "es2022", chunkSizeWarningLimit: 12000 },
  server: { port: 5173, host: true },
});

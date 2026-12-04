import { defineConfig, devices } from '@playwright/test';

/**
 * Tests de bout en bout (Lot 1 réactivité) : un test par bug corrigé, sur l'application
 * réellement servie (front construit + serveur de jeu). Cible : BASE_URL (par défaut le serveur
 * local, `npm run build && npm run build:server` puis `node apps/server/dist/server.mjs`).
 *
 * WebGL logiciel (SwiftShader) : rendu lent mais déterministe. Les pages s'ouvrent avec `?debug=1`
 * pour la sonde `window.__jeuxProbe` (points écran des cases et des pions, mesures de réactivité).
 * Ne lancer contre la prod qu'en invité, sans achat ni compte (voir README).
 */
export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  timeout: 120_000,
  use: {
    baseURL: process.env['BASE_URL'] ?? 'http://localhost:8080',
    headless: true,
    // Un user-agent de navigateur ordinaire : « HeadlessChrome » est traité comme un robot
    // d'aperçu de lien et ne rejoint pas les salles.
    userAgent:
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    trace: 'off',
    launchOptions: {
      // Navigateur déjà installé ailleurs que là où Playwright l'attend (CI, conteneur) : chemin
      // donné par PW_CHROMIUM_PATH.
      executablePath: process.env['PW_CHROMIUM_PATH'] || undefined,
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    },
  },
  projects: [
    { name: 'bureau', use: {} },
    {
      name: 'mobile-400',
      use: {
        ...devices['Pixel 5'],
        viewport: { width: 400, height: 800 },
        userAgent: devices['Pixel 5'].userAgent,
      },
    },
  ],
});

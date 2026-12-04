import { defineConfig } from '@playwright/test';

/**
 * Régression visuelle des cosmétiques (Lot 1.6). Uniquement en local : la page de banc
 * (visual/banc.html) est servie par un Vite dédié, aucune requête ne part vers un serveur distant.
 *
 * Rendu stable d'une machine à l'autre : Chrome installé (channel 'chrome', aucun navigateur
 * téléchargé), WebGL logiciel SwiftShader, échelle 1, animations coupées, hasard à graine fixe
 * dans le banc.
 */
const PORT = 5174;

export default defineConfig({
  testDir: 'visual',
  testMatch: '*.visual.ts',
  snapshotPathTemplate: '{testDir}/references/{arg}{ext}',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  timeout: 120_000,
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0.01, threshold: 0.2, animations: 'disabled' },
  },
  use: {
    baseURL: `http://localhost:${PORT}`,
    channel: 'chrome',
    headless: true,
    viewport: { width: 1100, height: 900 },
    deviceScaleFactor: 1,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    launchOptions: {
      args: [
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--force-color-profile=srgb',
      ],
    },
  },
  webServer: {
    command: `npx vite --port ${PORT} --strictPort --bypass-lock`,
    url: `http://localhost:${PORT}/visual/banc.html`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});

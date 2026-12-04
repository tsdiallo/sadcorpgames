import { expect, test } from '@playwright/test';

/**
 * Lot 2bis-a : budget de poids de la page d'accueil, premier chargement à froid (cache vide,
 * service worker bloqué) : au plus 250 Ko transférés, images des cartes comprises. Three.js,
 * les jeux et Stockfish ne se chargent qu'à l'entrée dans une partie.
 */
const BUDGET_KO = 250;

test(`accueil à froid : ${BUDGET_KO} Ko transférés au plus`, async ({ browser }) => {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  let bytes = 0;
  const urls: string[] = [];
  cdp.on('Network.loadingFinished', (e) => (bytes += e.encodedDataLength));
  cdp.on('Network.requestWillBeSent', (e) => urls.push(e.request.url));
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
  expect(Math.round(bytes / 1024)).toBeLessThanOrEqual(BUDGET_KO);
  // Rien de la 3D ni des moteurs de jeu sur l'accueil.
  expect(urls.filter((u) => /three|stockfish|view3d|chess-screen|ludo-screen/.test(u))).toEqual([]);
  await context.close();
});

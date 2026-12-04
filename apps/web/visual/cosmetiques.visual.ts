import { expect, test, type Page } from '@playwright/test';

/**
 * Lot 1.6 : chaque vignette générée et deux scènes de jeu habillées sont comparées à une image
 * de référence (visual/references). Une différence de plus de 1 % des pixels fait échouer le test.
 * Mettre à jour les références après un changement voulu : npm run test:visual:update -w @jeux/web
 */
async function open(page: Page, vue: string): Promise<void> {
  await page.goto(`/visual/banc.html?vue=${vue}`);
  await page.waitForSelector('body[data-pret="1"]', { timeout: 90_000 });
}

test('vignettes de la boutique', async ({ page }) => {
  await open(page, 'vignettes');
  const figures = page.locator('figure[data-id]');
  const ids = await figures.evaluateAll((els) => els.map((e) => e.getAttribute('data-id') ?? ''));
  expect(ids.length).toBeGreaterThan(0);
  for (const id of ids) {
    await test.step(id, async () => {
      await expect
        .soft(page.locator(`figure[data-id="${id}"] img`))
        .toHaveScreenshot(`vignette-${id}.png`);
    });
  }
});

test('scène d’échecs habillée', async ({ page }) => {
  await open(page, 'echecs');
  await expect(page.locator('#banc canvas')).toHaveScreenshot('scene-echecs.png');
});

test('scène de Ludo habillée', async ({ page }) => {
  await open(page, 'ludo');
  await expect(page.locator('#banc canvas')).toHaveScreenshot('scene-ludo.png');
});

test('rang de chasseur au Ludo (rangs 1 à 3, formes évoluées)', async ({ page }) => {
  await open(page, 'chasseur');
  await expect(page.locator('#banc canvas')).toHaveScreenshot('scene-chasseur.png');
});

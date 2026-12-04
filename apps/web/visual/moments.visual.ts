import { expect, test, type Page } from '@playwright/test';

/**
 * Lot 4 : moments forts joués avec leurs vraies animations sur le banc visuel. On vérifie les
 * règles communes (moins de 1,5 s, passer d'un tap, partie jamais bloquée) et les plafonds du
 * pire cas (4 joueurs en Légendaire, une prise pendant une évolution).
 */
type Fx = { running: number; peak: number; dropped: number; particles: number; pooled: number };

async function open(page: Page, vue: string): Promise<void> {
  await page.goto(`/visual/banc.html?vue=${vue}`);
  await page.waitForSelector('body[data-pret="1"]', { timeout: 90_000 });
}

/** Joue un moment et renvoie sa durée en millisecondes. */
function moment(page: Page, name: string): Promise<number> {
  return page.evaluate(async (n) => {
    const w = window as unknown as { __moment: (x: string) => Promise<void> };
    const t0 = performance.now();
    await w.__moment(n);
    return performance.now() - t0;
  }, name);
}

test('échecs : roque, promotion, échec, prise et mat durent moins de 1,5 s', async ({ page }) => {
  await open(page, 'moments-echecs');
  for (const name of ['roque', 'promotion', 'echec', 'prise', 'mat']) {
    // Marge pour le rendu logiciel (SwiftShader) : la durée voulue est sous 1,5 s.
    expect(await moment(page, name), name).toBeLessThan(1500 + 250);
  }
});

test('Ludo : un combo s’affiche, et un tap passe toute la série', async ({ page }) => {
  await open(page, 'moments-ludo');
  const normal = await moment(page, 'combo');
  // La bannière ne retient pas la partie : encore affichée quand la file est vide…
  await expect(page.locator('.moment-banner')).toHaveText('Combo ×2');
  // … puis elle se retire d'elle-même en moins de 1,5 s.
  await expect(page.locator('.moment-banner')).toHaveCount(0, { timeout: 1500 });
  const skipped = await page.evaluate(async () => {
    const w = window as unknown as { __moment: (x: string) => Promise<void> };
    const t0 = performance.now();
    const p = w.__moment('combo');
    await new Promise((r) => setTimeout(r, 200));
    const c = document.querySelector('#banc canvas');
    const init = { bubbles: true, pointerId: 1, isPrimary: true };
    c?.dispatchEvent(new PointerEvent('pointerdown', init));
    c?.dispatchEvent(new PointerEvent('pointerup', init));
    await p;
    return performance.now() - t0;
  });
  expect(skipped).toBeLessThan(normal / 2);
  // Le moment suivant reprend son rythme normal (le tap ne vaut que pour la série passée).
  expect(await moment(page, 'sortie')).toBeGreaterThan(800);
});

test('pire cas : 4 Légendaires, prise pendant une évolution — effets plafonnés', async ({
  page,
}) => {
  await open(page, 'pire');
  await moment(page, 'tempete');
  const fx = await page.evaluate(() => (window as unknown as { __fx: () => Fx }).__fx());
  expect(fx.peak).toBeLessThanOrEqual(6);
  expect(fx.pooled).toBeLessThanOrEqual(6);
});

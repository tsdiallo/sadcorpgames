import { expect, test, type Page } from '@playwright/test';

/**
 * Échecs à ~400 px (Lot 2a) : l'échiquier entier tient dans la largeur, vu des Blancs comme des
 * Noirs, et le squelette de chargement a laissé place au plateau. Les quatre cases d'angle sont
 * projetées à l'écran par la sonde (`?debug=1`).
 */
const SIZES = [
  { width: 360, height: 740 },
  { width: 400, height: 800 },
  { width: 400, height: 560 },
];

async function corners(page: Page): Promise<{ x: number; y: number }[]> {
  return page.evaluate(() => {
    const probe = (
      window as unknown as {
        __jeuxProbe: { point(k: string): { x: number; y: number } | null };
      }
    ).__jeuxProbe;
    return ['a1', 'h1', 'a8', 'h8'].map((sq) => probe.point(sq) ?? { x: NaN, y: NaN });
  });
}

for (const size of SIZES) {
  for (const side of ['w', 'b'] as const) {
    test(`plateau entier à ${size.width}×${size.height}, côté ${side === 'w' ? 'Blancs' : 'Noirs'}`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await page.goto('/chess?debug=1');
      await page.evaluate((s) => {
        localStorage.clear();
        localStorage.setItem(
          'boardgames:v1:settings:chess',
          JSON.stringify({
            rotateBoard: false,
            showCoordinates: true,
            steepView: false,
            mode: 'ai',
            aiLevel: 'very-easy',
            humanColor: s,
          }),
        );
      }, side);
      await page.goto('/chess?debug=1');
      await page.getByRole('button', { name: 'Commencer la partie' }).click();
      await expect(page.locator('canvas')).toBeVisible();
      await expect(page.locator('.board-skeleton')).toHaveCount(0, { timeout: 15_000 });
      await page.waitForTimeout(1200); // fin du travelling d'entrée
      for (const p of await corners(page)) {
        // Centre des cases d'angle, avec une demi-case de marge vers le bord.
        expect(p.x).toBeGreaterThan(8);
        expect(p.x).toBeLessThan(size.width - 8);
        expect(p.y).toBeGreaterThan(8);
        expect(p.y).toBeLessThan(size.height - 8);
      }
    });
  }
}

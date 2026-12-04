import { expect, test, type Page } from '@playwright/test';

/**
 * Lot 2c, écran de fin : le panneau de résultat ne recouvre plus le plateau (l'échiquier entier
 * reste au-dessus), et « Partager le résultat » donne une phrase sans code de salle, avec le
 * seul lien du site.
 */
type Probe = { point(k: string): { x: number; y: number } | null };

async function tap(page: Page, sq: string): Promise<void> {
  const pt = await page.evaluate(
    (s) => (window as unknown as { __jeuxProbe: Probe }).__jeuxProbe.point(s),
    sq,
  );
  if (!pt) throw new Error(`case introuvable : ${sq}`);
  if (test.info().project.use.hasTouch) await page.touchscreen.tap(pt.x, pt.y);
  else await page.mouse.click(pt.x, pt.y);
}

test('mat du fou : le panneau de fin laisse tout l’échiquier visible, partage sans code', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/chess?debug=1');
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem(
      'boardgames:v1:settings:chess',
      JSON.stringify({
        rotateBoard: false,
        showCoordinates: true,
        steepView: false,
        mode: 'local-hotseat',
        aiLevel: 'very-easy',
        humanColor: 'w',
      }),
    );
  });
  await page.goto('/chess?debug=1');
  await page.getByRole('button', { name: 'Commencer la partie' }).click();
  await expect(page.locator('.board-skeleton')).toHaveCount(0, { timeout: 15_000 });
  await page.waitForTimeout(1200);
  for (const mv of ['f2f3', 'e7e5', 'g2g4', 'd8h4']) {
    await tap(page, mv.slice(0, 2));
    await page.waitForTimeout(300);
    await tap(page, mv.slice(2));
    await page.waitForTimeout(900);
  }
  const panel = page.locator('.stage-float .result');
  await expect(panel).toContainText('Échec et mat');
  await page.waitForTimeout(800); // recadrage du plateau au-dessus du panneau

  const top = (await panel.boundingBox())?.y ?? 0;
  const corners = await page.evaluate(() =>
    ['a1', 'h1', 'a8', 'h8'].map((s) =>
      (window as unknown as { __jeuxProbe: Probe }).__jeuxProbe.point(s),
    ),
  );
  for (const c of corners) {
    expect(c).not.toBeNull();
    // Centre des cases de la 1re rangée (les plus basses) : au-dessus du panneau.
    expect(c!.y).toBeLessThan(top);
  }

  await panel.getByRole('button', { name: 'Partager le résultat' }).click();
  await expect(page.getByText('Résultat copié')).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('Partie aux échecs terminée : les Noirs gagnent (mat en 2 coups) !');
  expect(copied.trim().endsWith(`${new URL(page.url()).origin}/`)).toBe(true);
  expect(copied).not.toMatch(/room/);
});

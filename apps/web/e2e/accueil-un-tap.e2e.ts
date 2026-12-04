import { expect, test, type Page } from '@playwright/test';

/**
 * Lot 2bis-a : jouer en un tap depuis l'accueil, invitation qui ne crée la salle qu'au partage,
 * barre de navigation présente hors partie et masquée en partie.
 */
const rooms = (page: Page): Promise<number> =>
  page.evaluate(async () => ((await (await fetch('/health')).json()) as { rooms: number }).rooms);

test('accueil → « Jouer aux échecs » : la partie démarre en un tap', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Navigation principale' })).toBeVisible();
  await page.getByRole('link', { name: 'Jouer aux échecs' }).click();
  await expect(page.locator('canvas')).toBeVisible();
  await expect(page.locator('.board-skeleton')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('.turn-pill')).toContainText('Trait aux Blancs');
  // En partie, la barre de navigation s'efface.
  await expect(page.getByRole('navigation', { name: 'Navigation principale' })).toBeHidden();
  expect(new URL(page.url()).pathname).toBe('/chess');
});

test('« Contre l’ordinateur » au Ludo : partie lancée directement', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.goto('/');
  await page
    .locator('.game-card', { has: page.getByRole('heading', { name: 'Ludo' }) })
    .getByRole('link', { name: 'Contre l’ordinateur' })
    .click();
  await expect(page.locator('canvas')).toBeVisible();
  await expect(page.getByText(/À toi/)).toBeVisible({ timeout: 15_000 });
});

test('« Inviter un ami » : aucune salle avant le partage, salle d’attente après', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  const before = await rooms(page);
  await page
    .locator('.game-card', { has: page.getByRole('heading', { name: 'Échecs' }) })
    .getByRole('link', { name: 'Inviter un ami' })
    .click();
  await expect(page.getByRole('button', { name: 'Partager l’invitation' })).toBeVisible();
  await page.waitForTimeout(800);
  expect(await rooms(page)).toBe(before); // rien de créé tant qu'on n'a pas partagé
  await page.getByRole('button', { name: 'Partager l’invitation' }).click();
  await expect(page.getByRole('heading', { name: 'Invite tes amis' })).toBeVisible();
  expect(await rooms(page)).toBe(before + 1);
  await page.getByRole('button', { name: 'Quitter la salle' }).click();
});

test('Réglages accessibles depuis la barre de navigation', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Navigation principale' })
    .getByRole('link', { name: 'Réglages' })
    .click();
  await expect(page.getByRole('heading', { name: 'Réglages', level: 1 })).toBeVisible();
  await expect(
    page
      .getByRole('navigation', { name: 'Navigation principale' })
      .getByRole('link', { name: 'Réglages' }),
  ).toHaveAttribute('aria-current', 'page');
});

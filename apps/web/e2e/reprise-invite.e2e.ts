import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * Lot 2b, reprise invité : un invité note son code de reprise, ferme son navigateur (navigation
 * privée : aucun jeton ne survit), puis reprend SA place depuis un autre appareil avec le code.
 * Le code ne figure jamais dans le lien de la salle, et ne sert qu'une fois.
 */
const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

async function fresh(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ userAgent: UA, viewport: { width: 400, height: 800 } });
  return ctx.newPage();
}

test('un invité reprend sa place sur un autre appareil avec son code, une seule fois', async ({
  browser,
}) => {
  const host = await fresh(browser);
  await host.goto('/chess');
  await host.getByText('En ligne').click();
  await host.getByRole('button', { name: 'Créer une salle' }).click();
  await host.waitForURL(/\/chess\/room\/[A-Z0-9]{6}$/);
  const link = host.url();

  const guest = await fresh(browser);
  await guest.goto(link);
  await guest.getByRole('button', { name: 'Quitter la salle' }).waitFor();
  await guest.getByRole('button', { name: 'Afficher mon code de reprise' }).click();
  const code = (await guest.locator('.resume-code-value').innerText()).trim();
  expect(code).toMatch(/^[0-9A-Z]{5}(-[0-9A-Z]{5}){3}$/);
  // Le lien partagé (et donc son aperçu) ne contient que le code de la salle.
  expect(await host.locator('.share-link').innerText()).not.toContain(code.replace(/-/g, ''));
  // Le code n'est montré qu'à l'invité qui l'a demandé.
  await expect(host.locator('.resume-code-value')).toHaveCount(0);

  await host.getByRole('button', { name: 'Lancer la partie' }).click();
  await guest.waitForFunction(() => document.querySelector('canvas'));
  await guest.context().close(); // navigation privée fermée : plus aucun jeton

  const other = await fresh(browser);
  await other.goto(link);
  await expect(
    other.getByRole('heading', { name: 'Impossible de rejoindre la salle' }),
  ).toBeVisible();
  await other.getByLabel('Code de reprise').fill(code.toLowerCase());
  await other.getByRole('button', { name: 'Reprendre ma place' }).click();
  await expect(other.locator('canvas')).toBeVisible({ timeout: 20_000 });
  await expect(other.getByText('Au tour de ton adversaire')).toBeVisible();

  // Usage unique : le même code ne rend plus la place.
  const thief = await fresh(browser);
  await thief.goto(link);
  await thief.getByLabel('Code de reprise').fill(code);
  await thief.getByRole('button', { name: 'Reprendre ma place' }).click();
  await expect(thief.getByText('Code de reprise inconnu ou déjà utilisé')).toBeVisible();
});

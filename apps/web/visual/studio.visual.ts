import { test, expect } from '@playwright/test';

test('Studio Doux : rendu des deux jeux, six sculptures et quatre cadrages', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && /shader|webgl/i.test(msg.text())) errors.push(msg.text());
  });
  const captures = new Set<string>();
  for (const [vue, chess, ludo, token, angle] of [
    ['echecs', 'ebene', 'pop', 'pilote', 32],
    ['echecs', 'jade', 'pop', 'pilote', 15],
    ['echecs', 'cosmos', 'pop', 'pilote', 48],
    ['echecs', 'aurore', 'pop', 'pilote', 'classic'],
    ['ludo', 'jade', 'pop', 'pilote', 32],
    ['ludo', 'jade', 'terre', 'lion', 15],
    ['ludo', 'jade', 'astro', 'fusee', 48],
    ['ludo', 'jade', 'jardin', 'lotus', 32],
    ['ludo', 'jade', 'pop', 'prisme', 32],
    ['ludo', 'jade', 'pop', 'orbite', 32],
  ] as const) {
    await page.goto('/visual/banc.html?vue=' + vue + '&studio=1');
    await page.evaluate((style) => localStorage.setItem('boardgames:v1:studio-style', JSON.stringify(style)),
      { chess, ludo, token, angle });
    await page.reload();
    await expect(page.locator('body')).toHaveAttribute('data-pret', '1', { timeout: 15000 });
    const png = await page.locator('#banc canvas').first().screenshot();
    expect(png.length).toBeGreaterThan(8000);
    captures.add(png.toString('base64'));
    expect(errors).toEqual([]);
  }
  expect(captures.size).toBe(10);
});

test('les préférences du studio restent après actualisation', async ({ page }) => {
  await page.goto('/reglages');
  await page.getByLabel('Pions de Ludo').selectOption('lion');
  await page.getByLabel('Angle de vue').selectOption('48');
  await page.reload();
  await expect(page.getByLabel('Pions de Ludo')).toHaveValue('lion');
  await expect(page.getByLabel('Angle de vue')).toHaveValue('48');
});

test('Club mobile · navigation, invitation et collections invité', async ({page}) => {
  await page.setViewportSize({width: 360, height: 780});
  await page.goto('/');
  await expect(page.getByRole('link', {name:'Jouer aux échecs'})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.getByRole('button', {name:'Inviter un ami'}).click();
  const dialog = page.getByRole('dialog',{name:'Inviter un ami'});
  await expect(dialog.getByRole('link',{name:'Ludo'})).toHaveAttribute('href','/ludo?jouer=ami');
  await dialog.getByRole('button',{name:'Annuler'}).click();
  await expect(dialog).toHaveCount(0);
  await page.goto('/reglages?studio=1');
  await expect(page.getByRole('button',{name:/Ivoire et Obsidienne/})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('button',{name:/Céladon/})).toBeDisabled();
  await expect(page.getByRole('button',{name:/Astral/})).toBeDisabled();
  for (const img of await page.locator('.studio-group img').all()) {
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
});

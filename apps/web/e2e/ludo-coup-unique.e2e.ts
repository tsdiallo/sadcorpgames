import { expect, test, type Page } from '@playwright/test';

/**
 * Ludo, coup unique : quand un seul coup est possible (ou que tous reviennent au même), le pion
 * part tout seul, sans tap, et son déplacement tient dans le plafond de 1 s.
 *
 * La partie est préparée par la sauvegarde locale (Rouge doit choisir avec un 3, un seul pion
 * sorti), puis reprise : aucun hasard dans le test. Serveur visé : BASE_URL (build de prod).
 */
const BASE_URL = process.env.BASE_URL ?? 'http://localhost:8080';
const PREFIX = 'boardgames:v1:';

interface Saved {
  tokens: Record<string, unknown[]>;
  dice: { value: number | null; consecutiveSixes: number; rollsRemaining: number };
  currentPlayer: string;
  phase: string;
}

/** Démarre une partie Rouge (humain) contre Jaune (ordinateur), puis la reprend préparée. */
async function resumePrepared(page: Page, red: unknown[], value: number): Promise<void> {
  await page.goto(`${BASE_URL}/ludo?debug=1`);
  await page.evaluate((prefix) => {
    localStorage.clear();
    localStorage.setItem(
      `${prefix}settings:ludo`,
      JSON.stringify({
        playerCount: 2,
        seats: { red: 'human', green: 'ai-normal', yellow: 'ai-normal', blue: 'ai-normal' },
        online: false,
      }),
    );
  }, PREFIX);
  await page.goto(`${BASE_URL}/ludo?debug=1`);
  await page.getByRole('button', { name: 'Commencer la partie' }).click();
  await expect(page.locator('.die-fab')).toBeVisible();
  await page.evaluate(
    ({ prefix, red, value }) => {
      const key = `${prefix}local:ludo`;
      const s = JSON.parse(localStorage.getItem(key) ?? 'null') as Saved;
      s.tokens['red'] = red;
      s.currentPlayer = 'red';
      s.phase = 'choosing-token';
      s.dice = {
        value,
        consecutiveSixes: value === 6 ? 1 : 0,
        rollsRemaining: value === 6 ? 1 : 0,
      };
      localStorage.setItem(key, JSON.stringify(s));
    },
    { prefix: PREFIX, red, value },
  );
  await page.goto(`${BASE_URL}/ludo?resume=1&debug=1`);
}

const savedRed = (page: Page): Promise<unknown[]> =>
  page.evaluate(
    (prefix) =>
      (JSON.parse(localStorage.getItem(`${prefix}local:ludo`) ?? 'null') as Saved).tokens['red'] ??
      [],
    PREFIX,
  );

/** Durée du déplacement de `key` : du coup joué (liste des pions vidée) à l'arrêt du pion. */
const moveDuration = (page: Page, key: string): Promise<number> =>
  page.evaluate(
    (k) =>
      new Promise<number>((resolve) => {
        type Probe = { point(key: string): { x: number; y: number } | null };
        const probe = (window as unknown as { __jeuxProbe: Probe }).__jeuxProbe;
        const list = document.querySelector('.move-list');
        let gone: number | null = null;
        let last = probe.point(k);
        let changed = 0;
        const tick = (): void => {
          const now = performance.now();
          if (gone === null) {
            if (list?.querySelector('button') === null) gone = changed = now;
          } else {
            const p = probe.point(k);
            if (p && last && Math.hypot(p.x - last.x, p.y - last.y) > 0.3) changed = now;
            last = p;
            if (now - changed > 500) return resolve(changed - gone);
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    key,
  );

test('un seul pion jouable : il part tout seul et 6 cases prennent moins de 1 s', async ({
  page,
}) => {
  await resumePrepared(page, [{ track: 4 }, 'finished', 'finished', 'finished'], 6);
  // Le choix s'affiche (un bouton), puis disparaît sans aucun tap : le pion est parti.
  await expect(page.locator('.move-list button')).toHaveCount(1);
  const duration = moveDuration(page, 'red-0');
  await expect(page.locator('.move-list button')).toHaveCount(0, { timeout: 3000 });
  // Plafond de 1 s (marge d'une image lente en rendu logiciel).
  expect(await duration).toBeLessThan(1150);
  await expect
    .poll(() => savedRed(page))
    .toEqual([{ track: 10 }, 'finished', 'finished', 'finished']);
});

test('un 6 avec tous les pions à l’écurie : un pion sort tout seul', async ({ page }) => {
  await resumePrepared(page, ['yard', 'yard', 'yard', 'yard'], 6);
  await expect(page.locator('.move-list button')).toHaveCount(4);
  await expect(page.locator('.move-list button')).toHaveCount(0, { timeout: 3000 });
  await expect.poll(async () => (await savedRed(page)).filter((p) => p !== 'yard').length).toBe(1);
});

test('un vrai choix : rien ne part sans le joueur', async ({ page }) => {
  await resumePrepared(page, [{ track: 4 }, { track: 10 }, 'yard', 'yard'], 3);
  await expect(page.locator('.move-list button')).toHaveCount(2);
  await page.waitForTimeout(1500);
  await expect(page.locator('.move-list button')).toHaveCount(2);
  // Un seul tap sur le pion suffit.
  const p = await page.evaluate(() =>
    (
      window as unknown as { __jeuxProbe: { point(k: string): { x: number; y: number } | null } }
    ).__jeuxProbe.point('red-1'),
  );
  expect(p).not.toBeNull();
  if (p) await page.mouse.click(p.x, p.y);
  await expect(page.locator('.move-list button')).toHaveCount(0, { timeout: 1000 });
  await expect.poll(() => savedRed(page)).toEqual([{ track: 4 }, { track: 13 }, 'yard', 'yard']);
});

import { expect, test, type Page } from '@playwright/test';

/**
 * Échecs, Lot 1 réactivité : un test par bug corrigé.
 *
 * - 1er clic ignoré : pendant le travelling d'entrée, l'appui passait l'animation et la caméra
 *   sautait à sa pose finale avant que le tap soit lu ; le tap tombait sur une autre case. Le
 *   premier tap est donné ici pendant l'entrée, visé sur l'image affichée à cet instant.
 * - Case masquée : le doigt sur le bord avant d'une case (là où le roi ou la dame de la rangée de
 *   devant la recouvre) désigne la case, plus la pièce haute.
 *
 * Partie locale à deux sur cet appareil : aucun réseau, aucun hasard.
 */

async function point(page: Page, key: string): Promise<{ x: number; y: number }> {
  const pt = await page.evaluate(
    (k) =>
      (
        window as unknown as {
          __jeuxProbe?: { point(k: string): { x: number; y: number } | null };
        }
      ).__jeuxProbe?.point(k) ?? null,
    key,
  );
  if (!pt) throw new Error(`point introuvable : ${key}`);
  return pt;
}

async function tap(page: Page, key: string): Promise<void> {
  const { x, y } = await point(page, key);
  if (test.info().project.use.hasTouch) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
}

const playedMoves = (page: Page) =>
  page.locator('ol.history li span:not(.num)').filter({ hasText: /\S/ });

async function startHotseat(page: Page): Promise<void> {
  await page.goto('/chess?debug=1');
  await page.evaluate(() => localStorage.clear());
  await page.goto('/chess?debug=1');
  await page.getByText('Deux joueurs sur cet appareil').click();
  await page.getByRole('button', { name: 'Commencer la partie' }).click();
  // La vue s'inscrit auprès de la sonde dès sa création, avant la fin du travelling d'entrée.
  await page.waitForFunction(() => {
    const probe = (window as unknown as { __jeuxProbe?: { point(k: string): unknown } })
      .__jeuxProbe;
    return probe?.point('e2') ?? null;
  });
}

/**
 * Tap donné DANS la page, à la première image où la vue existe : le travelling d'entrée vient de
 * commencer (caméra haute, tournée). Visé sur l'image affichée à cet instant.
 */
async function tapDuringIntro(page: Page, key: string): Promise<void> {
  await page.evaluate(
    (k) =>
      new Promise<void>((resolve) => {
        const probe = (
          window as unknown as {
            __jeuxProbe?: { point(k: string): { x: number; y: number } | null };
          }
        ).__jeuxProbe;
        const attempt = (): void => {
          const pt = probe?.point(k);
          const canvas = document.querySelector('canvas');
          if (!pt || !canvas) return void requestAnimationFrame(attempt);
          const init = {
            bubbles: true,
            pointerId: 1,
            pointerType: 'mouse',
            isPrimary: true,
            button: 0,
            clientX: pt.x,
            clientY: pt.y,
          };
          canvas.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: 1 }));
          canvas.dispatchEvent(new PointerEvent('pointerup', { ...init, buttons: 0 }));
          resolve();
        };
        attempt();
      }),
    key,
  );
}

test('1er clic pendant l’entrée du plateau : la pièce visée est bien choisie', async ({ page }) => {
  await page.goto('/chess?debug=1');
  await page.evaluate(() => localStorage.clear());
  await page.goto('/chess?debug=1');
  await page.getByText('Deux joueurs sur cet appareil').click();
  // Le tap est armé avant le lancement : il part à la toute première image du plateau.
  const armed = tapDuringIntro(page, 'e2');
  await page.getByRole('button', { name: 'Commencer la partie' }).click();
  await armed;
  await page.waitForTimeout(1500);
  await tap(page, 'e4');
  await expect(playedMoves(page)).toHaveText(['e4']);
});

test('case masquée par une pièce haute : la case sous le doigt gagne', async ({ page }) => {
  await startHotseat(page);
  await page.waitForTimeout(1500); // fin de l'entrée
  // Bord avant de e2 : le roi e1 le recouvre.
  await tap(page, 'e2~near');
  await page.waitForTimeout(400);
  await tap(page, 'e4');
  await expect(playedMoves(page)).toHaveCount(1);
  await page.waitForTimeout(1200); // le plateau tourne vers les Noirs
  // Bord avant de d7 (vu des Noirs) : la dame d8 le recouvre.
  await tap(page, 'd7~near');
  await page.waitForTimeout(400);
  await tap(page, 'd5');
  await expect(playedMoves(page)).toHaveText(['e4', 'd5']);
});

test('en ligne : le coup s’affiche tout de suite et revient si le serveur le refuse', async ({
  page,
}) => {
  // Le message du coup est falsifié en route (case d'arrivée = case de départ) : le serveur le
  // refuse. Le reste du trafic passe tel quel.
  let tampered = 0;
  await page.routeWebSocket(/\/ws/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((raw) => {
      const text = typeof raw === 'string' ? raw : raw.toString();
      try {
        const msg = JSON.parse(text) as { type?: string; from?: string; to?: string };
        if (msg.type === 'chess_move' && tampered === 0) {
          tampered++;
          server.send(JSON.stringify({ ...msg, to: msg.from }));
          return;
        }
      } catch {
        // pas du JSON : relayé tel quel
      }
      server.send(raw);
    });
    server.onMessage((raw) => ws.send(raw));
  });
  await page.goto('/chess?debug=1');
  await page.evaluate(() => localStorage.clear());
  await page.goto('/chess?debug=1');
  await page.getByText('En ligne').click();
  await page.getByRole('button', { name: 'Créer une salle' }).click();
  await page.waitForURL(/room/);
  // Place vide tenue par l'ordinateur ; le créateur joue les Blancs s'il a le trait, sinon on
  // attend le premier coup de l'ordinateur.
  await page.getByRole('button', { name: 'Lancer la partie' }).click();
  await page.waitForFunction(() => /À toi/.test(document.body.innerText), null, {
    timeout: 60_000,
  });
  await page.waitForTimeout(1500);
  const moves = await playedMoves(page).count();
  const [from, to] = moves === 0 ? ['e2', 'e4'] : ['e7', 'e5'];
  const before = await page.evaluate(
    () =>
      (
        window as unknown as { __jeuxProbe: { samples(): { move: number[] } } }
      ).__jeuxProbe.samples().move.length,
  );
  await tap(page, from);
  await page.waitForTimeout(400);
  await tap(page, to);
  // Le coup part à l'écran avant toute réponse (la sonde enregistre le départ de la pièce)…
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as { __jeuxProbe: { samples(): { move: number[] } } }
          ).__jeuxProbe.samples().move.length,
      ),
    )
    .toBeGreaterThan(before);
  // … puis le serveur le refuse : message, et l'historique officiel n'a pas bougé.
  await expect(page.getByText('Coup refusé par le serveur')).toBeVisible();
  await expect(playedMoves(page)).toHaveCount(moves);
  expect(tampered).toBe(1);
  // La partie continue : le même coup, rejoué, passe.
  await page.waitForTimeout(800);
  await tap(page, from);
  await page.waitForTimeout(400);
  await tap(page, to);
  await expect(playedMoves(page)).toHaveCount(moves + 1);
});

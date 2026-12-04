import '../styles/main.css';
import { createGame } from '@jeux/chess-core';
import { createLudoGame } from '@jeux/ludo-core';
import { toCatalogItem, type Manifest } from '@jeux/cosmetics';
import { hasThumbnail, renderThumbnail, THUMB_H, THUMB_W } from '../cosmetics/thumbnails';
import { ChessView } from '../chess/view3d';
import { LudoView } from '../ludo/view3d';

/**
 * Banc visuel des cosmétiques (Lot 1.6), servi par Vite en développement seulement
 * (/visual/banc.html, hors build) : la base des tests Playwright de régression visuelle.
 *
 * Tout y est déterministe : manifestes lus dans le dépôt (ni serveur ni compte), hasard rejoué à
 * l'identique (graine fixe), animations réduites. `?vue=vignettes` (défaut), `echecs` ou `ludo`.
 * `body[data-pret]` signale aux tests que le rendu est terminé.
 */

// Hasard rejouable (mulberry32) : les gerbes de particules sont les mêmes à chaque passage.
let seed = 0x5eed;
Math.random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const manifests = import.meta.glob<Manifest>('../../../../packages/cosmetics/manifests/*.json', {
  eager: true,
  import: 'default',
});
const items = Object.values(manifests)
  .map(toCatalogItem)
  .sort((a, b) => a.id.localeCompare(b.id));
const byId = (id: string) => {
  const item = items.find((i) => i.id === id);
  if (!item) throw new Error(`objet ${id} introuvable`);
  return item.style;
};

const root = document.getElementById('banc') as HTMLElement;
const view = new URLSearchParams(location.search).get('vue') ?? 'vignettes';

function done(): void {
  document.body.dataset['pret'] = '1';
}

function thumbnails(): void {
  root.className = 'banc-grille';
  for (const item of items) {
    if (!hasThumbnail(item.slot)) continue;
    const img = document.createElement('img');
    img.src = renderThumbnail(item.style);
    img.width = THUMB_W / 2;
    img.height = THUMB_H / 2;
    img.alt = item.id;
    const fig = document.createElement('figure');
    fig.dataset['id'] = item.id;
    const cap = document.createElement('figcaption');
    cap.textContent = item.id;
    fig.append(img, cap);
    root.append(fig);
  }
  void Promise.all([...root.querySelectorAll('img')].map((i) => i.decode())).then(done);
}

/** Une scène complète, figée après son entrée (animations réduites). */
function scene(kind: 'echecs' | 'ludo' | 'chasseur'): void {
  root.className = 'banc-scene';
  const stage = document.createElement('div');
  stage.style.cssText =
    kind === 'chasseur'
      ? 'position:relative;width:1060px;height:760px'
      : 'position:relative;width:800px;height:500px';
  root.append(stage);
  if (kind === 'echecs') {
    const chess = new ChessView(stage, {
      orientation: 'w',
      showCoordinates: true,
      reducedMotion: true,
      look: (() => {
        const board = byId('board-aurore');
        const set = byId('set-obsidienne');
        return {
          ownColors: ['w', 'b'],
          ...(board.slot === 'chess-board'
            ? {
                board: {
                  light: board.light,
                  dark: board.dark,
                  frame: board.frame,
                  base: board.base,
                },
              }
            : {}),
          ...(set.slot === 'chess-set' ? { sets: { w: set.white, b: set.black } } : {}),
        };
      })(),
    });
    chess.setState(createGame({ id: 'banc', mode: 'local-hotseat' }), false);
  } else if (kind === 'chasseur') {
    // Rang de chasseur (Lot 3) : chaque couleur montre les rangs 1, 3 et 2 (le rang 3 près du centre), avec la forme
    // évoluée de son skin (étoile, flamme, couronne par défaut).
    const colors = ['red', 'green', 'yellow', 'blue'] as const;
    const skins = {
      red: byId('tokens-comete'),
      green: byId('tokens-lanternes'),
      yellow: byId('default-ludo-tokens'),
      blue: byId('tokens-verre'),
    };
    const base = createLudoGame({ id: 'banc', playerCount: 4 });
    const track = {
      red: [2, 6, 10],
      green: [15, 19, 23],
      yellow: [28, 32, 36],
      blue: [41, 45, 49],
    };
    const game = {
      ...base,
      tokens: Object.fromEntries(
        colors.map((c) => [c, [...track[c].map((t) => ({ track: t })), 'yard' as const]]),
      ),
      hunts: Object.fromEntries(colors.map((c) => [c, [1, 3, 2, 0]])),
    };
    new LudoView(stage, game, {
      present: [...colors],
      reducedMotion: true,
      look: {
        ownColors: [...colors],
        tokens: Object.fromEntries(
          colors.map((c) => {
            const st = skins[c];
            return [c, st.slot === 'ludo-tokens' ? st.mat : null];
          }),
        ),
        hunters: Object.fromEntries(
          colors.map((c) => {
            const st = skins[c];
            return [c, st.slot === 'ludo-tokens' ? (st.hunter ?? null) : null];
          }),
        ),
      },
    }).update(game, false);
  } else {
    const tokens = byId('tokens-coquillages');
    const dice = byId('dice-givre');
    const board = byId('ludo-board-nuit');
    const colors = ['red', 'green', 'yellow', 'blue'] as const;
    new LudoView(stage, createLudoGame({ id: 'banc', playerCount: 4 }), {
      present: [...colors],
      reducedMotion: true,
      look: {
        ownColors: [...colors],
        ...(tokens.slot === 'ludo-tokens'
          ? { tokens: Object.fromEntries(colors.map((c) => [c, tokens.mat])) }
          : {}),
        ...(dice.slot === 'dice' ? { dice: { body: dice.body, pip: dice.pip } } : {}),
        ...(board.slot === 'ludo-board' ? { board: { paper: board.paper, base: board.base } } : {}),
      },
    });
  }
  // Quelques images pour que la scène soit dessinée et stable.
  let frames = 0;
  const tick = (): void => {
    if (++frames >= 30) done();
    else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

if (view === 'echecs' || view === 'ludo' || view === 'chasseur') scene(view);
else thumbnails();

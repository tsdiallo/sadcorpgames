import '../styles/main.css';
import { applyMove, createGame, type ChessGameState, type MoveInput } from '@jeux/chess-core';
import {
  chooseToken,
  createLudoGame,
  roll,
  type LudoColor,
  type LudoGameState,
  type TokenPosition,
} from '@jeux/ludo-core';
import { fxStats } from '../scene/effects';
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
 *
 * Moments forts (Lot 4), animations réelles : `?vue=moments-echecs`, `moments-ludo` ou `pire`
 * (4 joueurs en Légendaire, une prise pendant une évolution). `window.__moment(nom)` rejoue un
 * moment et se résout quand la vue a fini ; `window.__fx()` donne les compteurs d'effets.
 */

// Hasard rejouable (mulberry32) : les gerbes de particules sont les mêmes à chaque passage.
const SEED = 0x5eed;
let seed = SEED;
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
    // Même graine pour chaque vignette : ajouter un objet ne change pas le hasard des suivantes
    // (three.js tire aussi au sort les identifiants de ses matériaux et géométries).
    seed = SEED;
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
      skeleton: false,
      orientation: 'w',
      showCoordinates: true,
      reducedMotion: true,
      look: location.search.includes('studio=1') ? { ownColors: ['w', 'b'] } : (() => {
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
      skeleton: false,
      present: [...colors],
      reducedMotion: true,
      look: location.search.includes('studio=1') ? { ownColors: [...colors] } : {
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
      // Sans squelette : la scène s'affiche dès la première image (comme les autres vues du banc).
      skeleton: false,
      present: [...colors],
      reducedMotion: true,
      look: location.search.includes('studio=1') ? { ownColors: [...colors] } : {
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

// ---------------------------------------------------------------------------
// Moments forts (Lot 4)

type MomentApi = { __moment?: (name: string) => Promise<void>; __fx?: () => typeof fxStats };
const api = window as unknown as MomentApi;
api.__fx = () => ({ ...fxStats });

function stageBox(w = 900, hgt = 620): HTMLElement {
  root.className = 'banc-scene';
  const el = document.createElement('div');
  el.style.cssText = `position:relative;width:${w}px;height:${hgt}px`;
  root.append(el);
  return el;
}

const CHESS_MOMENTS: Record<string, { fen: string; move: MoveInput }> = {
  roque: {
    fen: 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1',
    move: { from: 'e1', to: 'g1' },
  },
  promotion: {
    fen: '4k3/1P6/8/8/8/8/8/4K3 w - - 0 1',
    move: { from: 'b7', to: 'b8', promotion: 'q' },
  },
  echec: { fen: '4k3/8/8/8/8/8/8/R3K3 w - - 0 1', move: { from: 'a1', to: 'a8' } },
  mat: { fen: '6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', move: { from: 'a1', to: 'a8' } },
  prise: { fen: '4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1', move: { from: 'e4', to: 'd5' } },
};

function momentsChess(): void {
  const aura = byId('aura-couronne');
  const finisher = byId('finisher-aurore');
  const chess = new ChessView(stageBox(), {
    skeleton: false,
    orientation: 'w',
    showCoordinates: true,
    reducedMotion: false,
    look: {
      ownColors: ['w'],
      ...(aura.slot === 'aura' ? { aura: aura.particles } : {}),
      ...(finisher.slot === 'finisher' ? { finisher: finisher.particles } : {}),
    },
  });
  let n = 0;
  api.__moment = async (name) => {
    const m = CHESS_MOMENTS[name];
    if (!m) throw new Error(`moment ${name} inconnu`);
    const start: ChessGameState = createGame({
      id: `m${n++}`,
      mode: 'local-hotseat',
      initialFen: m.fen,
    });
    chess.setState(start, false);
    await chess.idle();
    const next = applyMove(start, m.move);
    if (!next.ok) throw new Error(next.error);
    chess.setState(next.value.state);
    await chess.idle();
  };
  window.setTimeout(done, 300);
}

/** Partie de Ludo posée à la main : pions, rangs, joueur au trait. */
function ludoAt(
  tokens: Partial<Record<LudoColor, TokenPosition[]>>,
  hunts: Partial<Record<LudoColor, number[]>> = {},
): LudoGameState {
  const base = createLudoGame({ id: 'moments', playerCount: 4 });
  return { ...base, tokens: { ...base.tokens, ...tokens }, hunts, currentPlayer: 'red' };
}

/** Lancer puis pion : renvoie l'état après le coup (lève si la règle refuse). */
function play(state: LudoGameState, value: number, token: number): LudoGameState {
  const r = roll(state, value, 1234);
  if (!r.ok) throw new Error(r.error);
  if (r.value.phase !== 'choosing-token') return r.value;
  const c = chooseToken(r.value, token);
  if (!c.ok) throw new Error(c.error);
  return c.value;
}

const Y = 'yard' as const;
const F = 'finished' as const;
const LUDO_MOMENTS: Record<string, { start: LudoGameState; turns: [number, number][] }> = {
  // Prise pendant une évolution : le pion rouge (rang 2) prend et passe au rang 3.
  prise: {
    start: ludoAt(
      { red: [{ track: 2 }, Y, Y, Y], green: [{ track: 5 }, Y, Y, Y] },
      { red: [2, 0, 0, 0], green: [1, 0, 0, 0] },
    ),
    turns: [[3, 0]],
  },
  combo: {
    start: ludoAt({ red: [{ track: 2 }, Y, Y, Y], green: [{ track: 5 }, { track: 7 }, Y, Y] }),
    turns: [
      [3, 0],
      [2, 0],
    ],
  },
  sortie: { start: ludoAt({ red: [Y, Y, Y, Y] }), turns: [[6, 0]] },
  tension: { start: ludoAt({ red: [F, F, { homeColumn: 3 }, F] }), turns: [[1, 2]] },
  victoire: { start: ludoAt({ red: [F, F, { homeColumn: 4 }, F] }), turns: [[1, 2]] },
};

function momentsLudo(worst: boolean): void {
  const colors = ['red', 'green', 'yellow', 'blue'] as const;
  const aura = byId('aura-couronne');
  const finisher = byId('finisher-aurore');
  const trail = byId('trail-particules');
  const tokens = byId('tokens-comete');
  const look = {
    ownColors: worst ? [...colors] : (['red'] as LudoColor[]),
    ...(aura.slot === 'aura' ? { aura: aura.particles } : {}),
    ...(finisher.slot === 'finisher' ? { finisher: finisher.particles } : {}),
    ...(trail.slot === 'trail' ? { trail: trail.particles } : {}),
    ...(tokens.slot === 'ludo-tokens'
      ? {
          tokens: Object.fromEntries(colors.map((c) => [c, tokens.mat])),
          hunters: Object.fromEntries(colors.map((c) => [c, tokens.hunter ?? null])),
        }
      : {}),
  };
  const first = LUDO_MOMENTS['prise'];
  if (!first) return;
  let ludo = new LudoView(stageBox(), first.start, {
    skeleton: false,
    present: [...colors],
    reducedMotion: false,
    look,
  });
  api.__moment = async (name) => {
    // « tempete » : la prise pendant une évolution, sous le banc d'effets en boucle (traînée,
    // aura et finisher toutes les 250 ms) : le pire cas du Lot 4.
    const storm = name === 'tempete';
    const m = LUDO_MOMENTS[storm ? 'prise' : name];
    if (!m) throw new Error(`moment ${name} inconnu`);
    ludo.dispose();
    root.replaceChildren();
    ludo = new LudoView(stageBox(), m.start, {
      present: [...colors],
      reducedMotion: false,
      look,
      skeleton: false,
    });
    if (storm) ludo.startFxBench();
    let state = m.start;
    for (const [value, token] of m.turns) {
      state = play(state, value, token);
      ludo.update(state);
    }
    await ludo.idle();
  };
  window.setTimeout(done, 300);
}

if (view === 'echecs' || view === 'ludo' || view === 'chasseur') scene(view);
else if (view === 'moments-echecs') momentsChess();
else if (view === 'moments-ludo' || view === 'pire') momentsLudo(view === 'pire');
else thumbnails();

import { piecesOnBoard, type MoveRecord } from '@jeux/chess-core';
import {
  COLOR_LETTERS,
  COLOR_NAMES_FR,
  tokensAfter,
  type LudoColor,
  type LudoEvent,
} from '@jeux/ludo-core';
import { describeMove, sanToFrench } from '../chess/notation';
import { LUDO_COLORS, drawLudoBoard } from '../ludo/board-texture';
import { describeEvent } from '../ludo/describe';
import { GRID, cellKey, gridPointOf } from '../ludo/layout';
import type { ScreenFactory } from '../router';
import { textDialog } from '../ui/dialogs';
import { h, replace } from '../ui/dom';
import { toast } from '../ui/toast';
import { gamesApi, outcomeText, type GameDetail } from './games-api';

/**
 * Revoir une partie (/parties/:id), phase 3 G5 : plateau 2D (léger et lisible sur mobile), curseur
 * coup par coup (premier / précédent / suivant / dernier, glissière, liste cliquable, flèches du
 * clavier). Échecs : position après chaque coup (FEN du serveur), export PGN. Ludo : positions
 * reconstruites depuis la file COMPLÈTE des événements (ludo-core `tokensAfter`).
 */
export const replayScreen: ScreenFactory = (root, ctx) => {
  let disposed = false;
  const id = ctx.route['id'] ?? '';
  const header = h(
    'header',
    { class: 'page-header' },
    h('a', { class: 'btn', href: '/parties', 'data-link': true }, '← Mes parties'),
    h('h1', {}, 'Revoir la partie'),
  );
  replace(root, h('div', { class: 'page' }, header, h('p', { class: 'muted' }, 'Chargement…')));

  let onKey: ((ev: KeyboardEvent) => void) | null = null;

  void gamesApi.detail(id).then((game) => {
    if (disposed) return;
    if (!game || (!game.chess && !game.ludo)) {
      replace(
        root,
        h(
          'div',
          { class: 'page' },
          header,
          h('p', { class: 'panel-box error-box' }, 'Partie introuvable, ou tu n’y as pas joué.'),
        ),
      );
      return;
    }
    const steps = game.chess ? game.chess.moves.length : (game.ludo?.events.length ?? 0);
    let cursor = steps;

    const boardBox = h('div', { class: 'replay-board' });
    const caption = h('p', { class: 'replay-caption', role: 'status', 'aria-live': 'polite' });
    const slider = h('input', {
      type: 'range',
      min: 0,
      max: steps,
      value: steps,
      'aria-label': 'Position dans la partie',
    });
    const listBox = h('ol', { class: 'replay-list' });

    const go = (n: number): void => {
      cursor = Math.max(0, Math.min(steps, n));
      slider.value = String(cursor);
      if (game.chess) renderChess(game, cursor, boardBox, caption);
      else if (game.ludo) renderLudo(game.ludo.colors, game.ludo.events, cursor, boardBox, caption);
      for (const [i, li] of [...listBox.children].entries()) {
        li.classList.toggle('is-active', i + 1 === cursor);
      }
      listBox.children[cursor - 1]?.scrollIntoView({ block: 'nearest' });
    };
    slider.addEventListener('input', () => go(Number(slider.value)));

    // Liste des coups / événements, cliquable.
    const items: string[] = game.chess
      ? game.chess.moves.map(
          (m, i) => `${Math.floor(i / 2) + 1}${i % 2 ? '…' : '.'} ${sanToFrench(m.san)}`,
        )
      : (game.ludo?.events ?? []).map((e) => describeEvent(e) ?? `(${e.type})`);
    replace(
      listBox,
      ...items.map((text, i) =>
        h(
          'li',
          {},
          h('button', { class: 'link-btn', type: 'button', onclick: () => go(i + 1) }, text),
        ),
      ),
    );

    const btn = (label: string, aria: string, fn: () => void): HTMLElement =>
      h('button', { class: 'btn', type: 'button', 'aria-label': aria, onclick: fn }, label);
    const controls = h(
      'div',
      { class: 'btn-row replay-controls' },
      btn('⏮', 'Début', () => go(0)),
      btn('◀', 'Coup précédent', () => go(cursor - 1)),
      btn('▶', 'Coup suivant', () => go(cursor + 1)),
      btn('⏭', 'Fin', () => go(steps)),
    );
    onKey = (ev) => {
      if (ev.target instanceof HTMLInputElement && ev.target !== slider) return;
      if (ev.key === 'ArrowLeft') go(cursor - 1);
      else if (ev.key === 'ArrowRight') go(cursor + 1);
      else if (ev.key === 'Home') go(0);
      else if (ev.key === 'End') go(steps);
      else return;
      ev.preventDefault();
    };
    window.addEventListener('keydown', onKey);

    const players = game.players
      .map((p) => `${seatLabel(game.kind, p.seat)} : ${p.name}${p.me ? ' (toi)' : ''}`)
      .join(' · ');
    const pgn = game.chess?.pgn ?? '';
    const pgnActions = game.chess
      ? h(
          'div',
          { class: 'btn-row' },
          h(
            'button',
            {
              class: 'btn',
              type: 'button',
              onclick: () => {
                if (navigator.clipboard?.writeText) {
                  navigator.clipboard.writeText(pgn).then(
                    () => toast('PGN copié.'),
                    () => void textDialog('PGN', 'Copie impossible : sélectionne le texte.', pgn),
                  );
                } else void textDialog('PGN', 'Sélectionne le texte pour le copier.', pgn);
              },
            },
            'Copier le PGN',
          ),
          h(
            'a',
            {
              class: 'btn',
              href: URL.createObjectURL(new Blob([pgn], { type: 'application/x-chess-pgn' })),
              download: `partie-${game.startedAt.slice(0, 10)}.pgn`,
            },
            'Télécharger le PGN',
          ),
        )
      : null;

    replace(
      root,
      h(
        'div',
        { class: 'page account' },
        header,
        h(
          'p',
          {},
          h('strong', {}, `${game.kind === 'chess' ? 'Échecs' : 'Ludo'} — ${outcomeText(game)}`),
          h('br'),
          h('span', { class: 'muted' }, players),
        ),
        h(
          'div',
          { class: 'replay-layout' },
          h('div', {}, boardBox, caption, slider, controls, pgnActions),
          h(
            'section',
            { class: 'panel-box replay-side', 'aria-label': 'Déroulé de la partie' },
            listBox,
          ),
        ),
      ),
    );
    go(steps);
  });

  return {
    unmount: () => {
      disposed = true;
      if (onKey) window.removeEventListener('keydown', onKey);
      replace(root);
    },
  };
};

function seatLabel(kind: 'chess' | 'ludo', seat: string): string {
  if (kind === 'chess') return seat === 'w' ? 'Blancs' : 'Noirs';
  // Mêmes noms que le jeu et son aide (source unique : ludo-core).
  return COLOR_NAMES_FR[seat as LudoColor] ?? seat;
}

// --- Échecs : plateau 2D ---------------------------------------------------------------------

const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' } as const;

function renderChess(game: GameDetail, n: number, box: HTMLElement, caption: HTMLElement): void {
  const chess = game.chess;
  if (!chess) return;
  const move: MoveRecord | undefined = chess.moves[n - 1];
  const fen = move?.fenAfter ?? chess.initialFen;
  const pieces = new Map(piecesOnBoard(fen).map((p) => [p.square, p]));
  const flip = game.mySeat === 'b';
  const files = flip ? 'hgfedcba' : 'abcdefgh';
  const ranks = flip ? '12345678' : '87654321';
  const cells: HTMLElement[] = [];
  for (const r of ranks) {
    for (const f of files) {
      const sq = `${f}${r}`;
      const p = pieces.get(sq as never);
      // a1 est une case sombre.
      const dark = (f.charCodeAt(0) - 97 + Number(r)) % 2 === 0;
      const marked = move && (move.from === sq || move.to === sq);
      cells.push(
        h(
          'div',
          {
            class: `sq ${dark ? 'sq-dark' : 'sq-light'}${marked ? ' sq-last' : ''}`,
            'aria-hidden': 'true',
          },
          p ? h('span', { class: `pc pc-${p.color}` }, GLYPH[p.type]) : null,
        ),
      );
    }
  }
  replace(
    box,
    h('div', { class: 'chess-2d', role: 'img', 'aria-label': `Position : ${fen}` }, ...cells),
  );
  caption.textContent = move
    ? `Coup ${n} / ${chess.moves.length} — ${describeMove(move)}`
    : `Position de départ (0 / ${chess.moves.length})`;
}

// --- Ludo : plateau 2D (le même dessin que la texture 3D, vu de dessus) ----------------------

function renderLudo(
  colors: LudoColor[],
  events: LudoEvent[],
  n: number,
  box: HTMLElement,
  caption: HTMLElement,
): void {
  const canvas = h('canvas', { class: 'ludo-2d', role: 'img' });
  drawLudoBoard(canvas, colors);
  const ctx = canvas.getContext('2d');
  const tokens = tokensAfter(colors, events, n);
  if (ctx) {
    const u = canvas.width / GRID;
    const groups = new Map<string, { color: LudoColor; token: number; x: number; y: number }[]>();
    for (const color of colors) {
      (tokens[color] ?? []).forEach((pos, token) => {
        const key = cellKey(color, token, pos);
        const pt = gridPointOf(color, token, pos);
        groups.set(key, [...(groups.get(key) ?? []), { color, token, x: pt.x, y: pt.y }]);
      });
    }
    for (const list of groups.values()) {
      list.forEach((t, i) => {
        const spread = list.length > 1 ? 0.2 : 0;
        const a = (i / list.length) * Math.PI * 2 + Math.PI / 4;
        const x = (t.x + Math.cos(a) * spread) * u;
        const y = (t.y + Math.sin(a) * spread) * u;
        const r = u * (list.length > 1 ? 0.28 : 0.36);
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = LUDO_COLORS[t.color];
        ctx.fill();
        ctx.lineWidth = u * 0.06;
        ctx.strokeStyle = '#1d1b18';
        ctx.stroke();
        ctx.fillStyle = t.color === 'yellow' ? '#1d1b18' : '#ffffff';
        ctx.font = `700 ${Math.round(r)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(COLOR_LETTERS[t.color], x, y + 1);
      });
    }
  }
  const e = events[n - 1];
  canvas.setAttribute('aria-label', `Plateau de Ludo après l’événement ${n}`);
  replace(box, canvas);
  caption.textContent = e
    ? `Étape ${n} / ${events.length} — ${describeEvent(e) ?? e.type}`
    : `Début de la partie (0 / ${events.length})`;
}

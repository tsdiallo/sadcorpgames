import {
  createGame,
  defaultHotseatPlayers,
  type ChessGameState,
  type Color,
  type PlayerInfo,
} from '@jeux/chess-core';
import { clearChessGame, loadChessGame } from '../persist/chess-save';
import { loadChessSettings, saveChessSettings } from '../persist/settings';
import type { Screen } from '../router';
import { confirmDialog } from '../ui/dialogs';
import { h, replace } from '../ui/dom';
import { AI_LEVELS, levelById } from './engine/levels';
import { COLOR_NAME } from './notation';

/** Configuration d'une partie : mode, couleur et niveau (contre l'IA), affichage. */
export function setupScreen(root: HTMLElement, onStart: (game: ChessGameState) => void): Screen {
  const settings = loadChessSettings();
  const saved = loadChessGame();

  const radio = (name: string, value: string, checked: boolean): HTMLInputElement =>
    h('input', { type: 'radio', name, value, checked });

  const modeHotseat = radio('mode', 'local-hotseat', settings.mode === 'local-hotseat');
  const modeAi = radio('mode', 'ai', settings.mode === 'ai');
  const colorInputs = (['w', 'b', 'random'] as const).map((c) =>
    radio('color', c, settings.humanColor === c),
  );
  const levelInputs = AI_LEVELS.map((l) => radio('level', l.id, settings.aiLevel === l.id));
  const rotate = h('input', { type: 'checkbox', checked: settings.rotateBoard });
  const coords = h('input', { type: 'checkbox', checked: settings.showCoordinates });

  const aiOptions = h(
    'div',
    {},
    h(
      'fieldset',
      {},
      h('legend', {}, 'Ta couleur'),
      h('label', { class: 'check' }, colorInputs[0] ?? null, 'Blancs (tu commences)'),
      h('label', { class: 'check' }, colorInputs[1] ?? null, 'Noirs'),
      h('label', { class: 'check' }, colorInputs[2] ?? null, 'Au hasard'),
    ),
    h(
      'fieldset',
      {},
      h('legend', {}, 'Niveau de l’ordinateur'),
      ...AI_LEVELS.map((l, i) =>
        h(
          'label',
          { class: 'check level-option' },
          levelInputs[i] ?? null,
          h(
            'span',
            {},
            h('strong', {}, l.label),
            h('span', { class: 'muted' }, ` — ${l.description}`),
          ),
        ),
      ),
    ),
  );
  const rotateRow = h(
    'label',
    { class: 'check' },
    rotate,
    'Tourner le plateau vers le joueur au trait',
  );

  const read = () => ({
    mode: modeAi.checked ? ('ai' as const) : ('local-hotseat' as const),
    humanColor: (colorInputs.find((i) => i.checked)?.value ?? 'w') as 'w' | 'b' | 'random',
    aiLevel: levelById(
      (levelInputs.find((i) => i.checked)?.value ??
        'very-easy') as (typeof AI_LEVELS)[number]['id'],
    ).id,
    rotateBoard: rotate.checked,
    showCoordinates: coords.checked,
  });

  const refresh = (): void => {
    const s = read();
    aiOptions.hidden = s.mode !== 'ai';
    rotateRow.hidden = s.mode === 'ai'; // contre l'IA, le plateau reste de ton côté
    saveChessSettings(s);
  };
  for (const input of [modeHotseat, modeAi, ...colorInputs, ...levelInputs, rotate, coords]) {
    input.addEventListener('change', refresh);
  }

  const start = async (): Promise<void> => {
    if (saved) {
      const ok = await confirmDialog({
        title: 'Nouvelle partie ?',
        message: 'La partie sauvegardée sur cet appareil sera effacée.',
        confirmLabel: 'Effacer et commencer',
        danger: true,
      });
      if (!ok) return;
    }
    clearChessGame();
    const s = read();
    if (s.mode === 'local-hotseat') {
      onStart(createGame({ id: newId(), mode: 'local-hotseat', players: defaultHotseatPlayers() }));
      return;
    }
    const level = levelById(s.aiLevel);
    const human: Color =
      s.humanColor === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : s.humanColor;
    const humanPlayer: PlayerInfo = { color: human, type: 'human', displayName: 'Toi' };
    const aiPlayer: PlayerInfo = {
      color: human === 'w' ? 'b' : 'w',
      type: 'ai',
      displayName: `Ordinateur (${level.label})`,
      aiLevel: level.id,
    };
    onStart(
      createGame({
        id: newId(),
        mode: 'ai',
        players: human === 'w' ? [humanPlayer, aiPlayer] : [aiPlayer, humanPlayer],
        engine: { level: level.id, movetimeMs: level.movetimeMs, depth: level.depth ?? null },
      }),
    );
  };

  replace(
    root,
    h(
      'div',
      { class: 'page' },
      h(
        'div',
        { class: 'page-header' },
        h('a', { class: 'btn', href: '/', 'data-link': true }, '← Accueil'),
        h('h1', {}, 'Échecs'),
      ),
      saved
        ? h(
            'div',
            { class: 'resume', style: 'margin-bottom:16px' },
            h(
              'div',
              {},
              h('strong', {}, 'Partie en cours'),
              h('div', { class: 'muted' }, describeSaved(saved)),
            ),
            h(
              'button',
              { class: 'btn btn-primary', type: 'button', onclick: () => onStart(saved) },
              'Reprendre',
            ),
          )
        : null,
      h(
        'div',
        { class: 'panel-box' },
        h(
          'fieldset',
          {},
          h('legend', {}, 'Mode de jeu'),
          h('label', { class: 'check' }, modeAi, 'Contre l’ordinateur'),
          h('label', { class: 'check' }, modeHotseat, 'Deux joueurs sur cet appareil'),
        ),
        aiOptions,
        h(
          'fieldset',
          {},
          h('legend', {}, 'Affichage'),
          rotateRow,
          h('label', { class: 'check' }, coords, 'Afficher les coordonnées (a–h, 1–8)'),
        ),
        h(
          'button',
          { class: 'btn btn-primary', type: 'button', onclick: () => void start() },
          'Commencer la partie',
        ),
      ),
    ),
  );
  refresh();
  return { unmount: () => replace(root) };
}

function describeSaved(game: ChessGameState): string {
  const turn = `${game.moves.length} demi-coups joués, trait aux ${COLOR_NAME[game.turn]}`;
  if (game.mode !== 'ai' || !game.engine) return `Deux joueurs — ${turn}.`;
  return `Contre l’ordinateur (${levelById(game.engine.level).label}) — ${turn}.`;
}

export function newId(): string {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

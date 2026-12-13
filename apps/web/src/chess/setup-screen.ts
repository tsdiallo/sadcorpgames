import { chess as setupArt } from '../hub/hero-chess';
import {
  createGame,
  defaultHotseatPlayers,
  type ChessGameState,
  type Color,
  type AiLevelId,
  type PlayerInfo,
} from '@jeux/chess-core';
import { clearChessGame, loadChessGame } from '../persist/chess-save';
import { loadChessSettings, saveChessSettings, type ChessSettings } from '../persist/settings';
import type { Screen } from '../router';
import { accountApi } from '../account/api';
import { confirmDialog } from '../ui/dialogs';
import { h, replace } from '../ui/dom';
import { AI_LEVELS, levelById } from './engine/levels';
import { COLOR_NAME } from './notation';
import type { ChessClockMode } from '@jeux/protocol';

const CLOCK_KEY = 'jeux.chessClock';
const CLOCK_CHOICES: readonly { value: ChessClockMode; label: string }[] = [
  { value: 'none', label: 'Aucune' },
  { value: '10+0', label: '10 min' },
  { value: '3+2', label: '3 min + 2 s par coup' },
  { value: 'corr-24h', label: 'Correspondance : 24 h par coup' },
];

/** Actions du mode en ligne, fournies par l'écran /chess. */
export interface OnlineSetup {
  /** `aiLevel` (G6) : partie arbitrée par le serveur contre Stockfish. */
  create(hostColor: 'w' | 'b' | 'random', aiLevel?: AiLevelId, clock?: ChessClockMode): void;
  join(code: string): void;
}

/**
 * Configuration d'une partie, réduite à l'essentiel : mode, couleur, niveau (contre l'IA). Les
 * derniers choix sont gardés (localStorage). L'écran n'apparaît qu'une fois la session connue,
 * en une fois : rien ne bouge après l'affichage.
 */
export function setupScreen(
  root: HTMLElement,
  onStart: (game: ChessGameState) => void,
  online: OnlineSetup,
): Screen {
  const settings = loadChessSettings();
  const saved = loadChessGame();

  const radio = (name: string, value: string, checked: boolean): HTMLInputElement =>
    h('input', { type: 'radio', name, value, checked });

  const modeHotseat = radio('mode', 'local-hotseat', settings.mode === 'local-hotseat');
  const modeAi = radio('mode', 'ai', settings.mode === 'ai');
  const modeOnline = radio('mode', 'online', settings.mode === 'online');
  const codeInput = h('input', {
    class: 'code-input',
    type: 'text',
    inputmode: 'text',
    autocomplete: 'off',
    maxlength: 6,
    'aria-label': 'Code de la salle',
    placeholder: 'CODE',
  });
  const colorInputs = (['w', 'b', 'random'] as const).map((c) =>
    radio('color', c, settings.humanColor === c),
  );
  const levelSelect = h(
    'select',
    { class: 'select', 'aria-label': 'Niveau de l’ordinateur' },
    ...AI_LEVELS.map((l) =>
      h('option', { value: l.id, selected: settings.aiLevel === l.id }, l.label),
    ),
  );
  const levelHint = h('p', { class: 'muted field-hint' });
  // G6 : partie arbitrée (le serveur valide chaque coup) : seule une telle partie rapporte des
  // Jetons et des succès. Le moteur reste dans ce navigateur.
  const ranked = h('input', { type: 'checkbox' });
  const rotate = h('input', { type: 'checkbox', checked: settings.rotateBoard });
  const coords = h('input', { type: 'checkbox', checked: settings.showCoordinates });
  const steep = h('input', { type: 'checkbox', checked: settings.steepView });

  const colorOptions = h(
    'fieldset',
    {},
    h('legend', {}, 'Ta couleur'),
    h(
      'div',
      { class: 'segmented' },
      h('label', { class: 'check' }, colorInputs[0] ?? null, 'Blancs'),
      h('label', { class: 'check' }, colorInputs[1] ?? null, 'Noirs'),
      h('label', { class: 'check' }, colorInputs[2] ?? null, 'Au hasard'),
    ),
  );
  const joinRoom = (): void => {
    const code = codeInput.value.trim().toUpperCase();
    if (!/^[A-Z2-9]{6}$/.test(code)) {
      codeInput.focus();
      codeInput.setCustomValidity('Le code fait 6 caractères.');
      codeInput.reportValidity();
      return;
    }
    online.join(code);
  };
  codeInput.addEventListener('input', () => codeInput.setCustomValidity(''));
  codeInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') joinRoom();
  });
  const { select: clockSelect, read: readClock } = clockPicker();
  const onlineOptions = h(
    'div',
    {},
    h(
      'p',
      { class: 'muted', style: 'margin-top:0' },
      'Crée une salle et partage le lien de la partie, ou rejoins celle d’un ami.',
    ),
    h('fieldset', {}, h('legend', {}, 'Pendule'), clockSelect),
    h(
      'button',
      {
        class: 'btn btn-primary',
        type: 'button',
        onclick: () => online.create('w', undefined, readClock()),
      },
      'Créer une salle',
    ),
    h(
      'fieldset',
      { style: 'margin-top:16px' },
      h('legend', {}, 'Ou rejoindre une salle'),
      h(
        'div',
        { class: 'btn-row', style: 'align-items:center' },
        codeInput,
        h('button', { class: 'btn', type: 'button', onclick: joinRoom }, 'Rejoindre'),
      ),
    ),
  );

  const rankedHint = h('p', { class: 'muted field-hint' });
  const aiOptions = h(
    'div',
    {},
    h(
      'fieldset',
      {},
      h('legend', {}, 'Niveau'),
      levelSelect,
      levelHint,
      h(
        'label',
        { class: 'check' },
        ranked,
        h('span', {}, h('strong', {}, 'Partie arbitrée par le serveur')),
      ),
      rankedHint,
    ),
  );
  const rotateRow = h(
    'label',
    { class: 'check' },
    rotate,
    'Tourner le plateau vers le joueur au trait',
  );

  const read = () => ({
    mode: modeAi.checked
      ? ('ai' as const)
      : modeOnline.checked
        ? ('online' as const)
        : ('local-hotseat' as const),
    humanColor: (colorInputs.find((i) => i.checked)?.value ?? 'w') as 'w' | 'b' | 'random',
    aiLevel: levelById(levelSelect.value as (typeof AI_LEVELS)[number]['id']).id,
    rotateBoard: rotate.checked,
    showCoordinates: coords.checked,
    steepView: steep.checked,
  });

  const modeHint = h('p', {class:'mode-hint', role:'status'});
  const refresh = (): void => {
    const s = read();
    modeHint.textContent = s.mode === 'online' || (s.mode === 'ai' && ranked.checked)
      ? 'Partie arbitrée · Gains possibles avec un compte'
      : 'Partie locale · Sans gains';
    aiOptions.hidden = s.mode !== 'ai';
    // En ligne, la couleur se choisit dans la salle d'attente (un seul endroit, Lot 2b).
    colorOptions.hidden = s.mode !== 'ai';
    onlineOptions.hidden = s.mode !== 'online';
    startButton.hidden = s.mode === 'online';
    rotateRow.hidden = s.mode !== 'local-hotseat'; // contre l'IA ou en ligne : plateau de ton côté
    levelHint.textContent = levelById(s.aiLevel).description;
    saveChessSettings(s);
  };
  for (const input of [
    modeHotseat,
    ranked,
    modeAi,
    modeOnline,
    ...colorInputs,
    levelSelect,
    rotate,
    coords,
    steep,
  ]) {
    input.addEventListener('change', refresh);
  }

  const startButton = h(
    'button',
    { class: 'btn btn-primary', type: 'button', onclick: () => void start() },
    'Commencer la partie',
  );

  const start = async (): Promise<void> => {
    if (saved && !(read().mode === 'ai' && ranked.checked)) {
      const ok = await confirmDialog({
        title: 'Nouvelle partie ?',
        message: 'La partie sauvegardée sur cet appareil sera effacée.',
        confirmLabel: 'Effacer et commencer',
        danger: true,
      });
      if (!ok) return;
    }
    const s = read();
    if (s.mode === 'ai' && ranked.checked) {
      online.create(s.humanColor, s.aiLevel);
      return;
    }
    clearChessGame();
    onStart(localGameFrom(s.mode === 'ai' ? 'ai' : 'local-hotseat', s));
  };

  const show = (signedIn: boolean): void => {
    // Partie arbitrée : seulement avec un compte connecté (le serveur valide chaque coup).
    ranked.disabled = !signedIn;
    if (!signedIn) ranked.checked = false;
    rankedHint.textContent = signedIn
      ? 'Active cette option pour jouer en ligne et progresser.'
      : 'Connecte-toi pour jouer une partie arbitrée (Jetons et succès).';
    replace(
      root,
      h(
        'div',
        { class: 'page setup-page chess-setup' },
        h(
          'div',
          { class: 'page-header' },
          h('a', { class: 'btn', href: '/', 'data-link': true }, '← Accueil'),
          h('h1', {}, 'Échecs'),
        h('img', {class:'setup-art',alt:'',src:setupArt}),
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
            h(
              'div',
              { class: 'segmented' },
              h('label', { class: 'check' }, modeAi, 'Contre l’ordinateur'),
              h(
                'label',
                { class: 'check', title: 'Deux joueurs sur cet appareil' },
                modeHotseat,
                'À deux ici',
              ),
              h('label', { class: 'check' }, modeOnline, 'En ligne'),
            ),
          ),
          modeHint,
          colorOptions,
          aiOptions,
          onlineOptions,
          startButton,
          h(
            'details',
            {},
            h('summary', {}, 'Affichage'),
            rotateRow,
            h('label', { class: 'check' }, coords, 'Afficher les coordonnées (a–h, 1–8)'),
            h('label', { class: 'check' }, steep, 'Vue de dessus (plus plongeante)'),
          ),
        ),
      ),
    );
    refresh();
  };

  let disposed = false;
  void accountApi.me().then((user) => {
    if (!disposed) show(user !== null);
  });
  return {
    unmount: () => {
      disposed = true;
      replace(root);
    },
  };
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

/**
 * Partie locale à partir des réglages (écran de configuration, ou lancement direct depuis
 * l'accueil, Lot 2bis) : à deux sur l'appareil, ou contre l'ordinateur au niveau et à la couleur
 * retenus.
 */
export function localGameFrom(
  mode: 'ai' | 'local-hotseat',
  s: Pick<ChessSettings, 'aiLevel' | 'humanColor'>,
): ChessGameState {
  if (mode === 'local-hotseat') {
    return createGame({ id: newId(), mode: 'local-hotseat', players: defaultHotseatPlayers() });
  }
  const level = levelById(s.aiLevel);
  const human: Color = s.humanColor === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : s.humanColor;
  const humanPlayer: PlayerInfo = { color: human, type: 'human', displayName: 'Toi' };
  const aiPlayer: PlayerInfo = {
    color: human === 'w' ? 'b' : 'w',
    type: 'ai',
    displayName: `Ordinateur (${level.label})`,
    aiLevel: level.id,
  };
  return createGame({
    id: newId(),
    mode: 'ai',
    players: human === 'w' ? [humanPlayer, aiPlayer] : [aiPlayer, humanPlayer],
    engine: { level: level.id, movetimeMs: level.movetimeMs, depth: level.depth ?? null },
  });
}

/** Lot 3 : pendule tenue par le serveur (dernier choix gardé dans ce navigateur). */
export function clockPicker(): { select: HTMLSelectElement; read: () => ChessClockMode } {
  const select = h(
    'select',
    { class: 'select', 'aria-label': 'Pendule' },
    ...CLOCK_CHOICES.map((c) => h('option', { value: c.value }, c.label)),
  ) as HTMLSelectElement;
  select.value = CLOCK_CHOICES.some((c) => c.value === localStorage.getItem(CLOCK_KEY))
    ? (localStorage.getItem(CLOCK_KEY) ?? 'none')
    : 'none';
  const read = (): ChessClockMode => {
    const v = CLOCK_CHOICES.find((c) => c.value === select.value)?.value ?? 'none';
    localStorage.setItem(CLOCK_KEY, v);
    return v;
  };
  return { select, read };
}

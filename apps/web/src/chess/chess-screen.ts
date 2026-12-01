import {
  createGame,
  defaultHotseatPlayers,
  kingSquare,
  opposite,
  type ChessGameState,
  type Color,
  type PromotionPiece,
  type Square,
} from '@jeux/chess-core';
import { announce, prefersReducedMotion } from '../a11y/live';
import { clearChessGame, loadChessGame, saveChessGame } from '../persist/chess-save';
import { loadChessSettings, saveChessSettings, type ChessSettings } from '../persist/settings';
import { errorScreen, type Screen, type ScreenContext, type ScreenFactory } from '../router';
import { RendererUnavailableError } from '../scene/renderer';
import { choiceDialog, confirmDialog, textDialog } from '../ui/dialogs';
import { h, replace } from '../ui/dom';
import { toast } from '../ui/toast';
import { createChessStore } from './chess-store';
import { COLOR_NAME, describeMove, describeResult, sanToFrench } from './notation';
import { handleSquareClick } from './selection';
import { ChessView } from './view3d';

/**
 * Écran /chess : configuration puis partie à deux sur le même appareil (étape A).
 * Paramètres d'URL : `?resume=1` reprend la sauvegarde locale ; `?fen=…` démarre depuis une
 * position de test (voir README, script de test manuel).
 */
export const chessScreen: ScreenFactory = (root, ctx) => {
  let active: Screen | null = null;
  // L'écran précédent est démonté AVANT de construire le suivant (tous deux écrivent dans root).
  const show = (build: () => Screen): void => {
    active?.unmount();
    active = null;
    active = build();
  };

  const startGame = (game: ChessGameState): void =>
    show(() => gameScreen(root, ctx, game, startSetup));
  const startSetup = (): void => show(() => setupScreen(root, startGame));

  const fen = ctx.params.get('fen');
  if (fen) {
    let game: ChessGameState | null = null;
    try {
      game = createGame({ id: newId(), mode: 'local-hotseat', initialFen: fen });
    } catch {
      show(() =>
        errorScreen(
          root,
          'Position invalide',
          'Le paramètre « fen » de l’adresse n’est pas une position FEN valide.',
        ),
      );
    }
    if (game) startGame(game);
  } else if (ctx.params.get('resume') === '1') {
    const saved = loadChessGame();
    if (saved) startGame(saved);
    else {
      startSetup();
      toast('Aucune partie à reprendre.');
    }
  } else {
    startSetup();
  }

  return {
    unmount: () => active?.unmount(),
    canLeave: () => active?.canLeave?.() ?? Promise.resolve(true),
  };
};

function newId(): string {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

// ---------------------------------------------------------------------------
// Configuration

function setupScreen(root: HTMLElement, onStart: (game: ChessGameState) => void): Screen {
  const settings = loadChessSettings();
  const saved = loadChessGame();

  const rotate = h('input', { type: 'checkbox', checked: settings.rotateBoard });
  const coords = h('input', { type: 'checkbox', checked: settings.showCoordinates });
  const persist = (): void =>
    saveChessSettings({ rotateBoard: rotate.checked, showCoordinates: coords.checked });
  rotate.addEventListener('change', persist);
  coords.addEventListener('change', persist);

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
    onStart(createGame({ id: newId(), mode: 'local-hotseat', players: defaultHotseatPlayers() }));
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
              h(
                'div',
                { class: 'muted' },
                `${saved.moves.length} demi-coups joués, trait aux ${COLOR_NAME[saved.turn]}.`,
              ),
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
            'p',
            { style: 'margin:0' },
            'Deux joueurs sur cet appareil : vous jouez chacun votre tour.',
          ),
        ),
        h(
          'fieldset',
          {},
          h('legend', {}, 'Affichage'),
          h('label', { class: 'check' }, rotate, 'Tourner le plateau vers le joueur au trait'),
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
  return { unmount: () => replace(root) };
}

// ---------------------------------------------------------------------------
// Partie

function gameScreen(
  root: HTMLElement,
  ctx: ScreenContext,
  initial: ChessGameState,
  onNewGame: () => void,
): Screen {
  const settings: ChessSettings = loadChessSettings();
  const store = createChessStore(initial);
  const orientationFor = (game: ChessGameState): Color => (settings.rotateBoard ? game.turn : 'w');

  // --- Structure
  const stage = h('div', { class: 'stage' });
  const turnPill = h('div', { class: 'turn-pill' });
  stage.append(h('div', { class: 'stage-overlay' }, turnPill));
  const resultBox = h('div', { class: 'result', role: 'status', hidden: true });
  const historyList = h('ol', { class: 'history', 'aria-label': 'Coups joués' });

  const btnView = h(
    'button',
    { class: 'btn', type: 'button', 'aria-pressed': 'false' },
    'Bouger la vue',
  );
  const btnReplay = h('button', { class: 'btn', type: 'button' }, 'Revoir le dernier coup');
  const btnUndo = h('button', { class: 'btn', type: 'button' }, 'Annuler le coup');
  const btnDraw = h('button', { class: 'btn', type: 'button' }, 'Proposer nulle');
  const btnResign = h('button', { class: 'btn btn-danger', type: 'button' }, 'Abandonner');
  const btnNew = h('button', { class: 'btn', type: 'button' }, 'Nouvelle partie');
  const btnPgn = h('button', { class: 'btn', type: 'button' }, 'Copier le PGN');
  const btnHome = h('button', { class: 'btn', type: 'button' }, 'Accueil');
  const rotate = h('input', { type: 'checkbox', checked: settings.rotateBoard });
  const coords = h('input', { type: 'checkbox', checked: settings.showCoordinates });

  const side = h(
    'aside',
    { class: 'side', 'aria-label': 'Commandes de la partie' },
    h('div', { class: 'side-header' }, h('h1', {}, 'Échecs — 2 joueurs'), btnHome),
    resultBox,
    // Emplacement réservé aux horloges (absentes au MVP, jamais affichées).
    h('div', { class: 'clock-slot', hidden: true, 'data-slot': 'clocks' }),
    h('div', { class: 'btn-row' }, btnView, btnReplay, btnUndo),
    h('div', { class: 'btn-row' }, btnDraw, btnResign, btnNew),
    h(
      'details',
      { open: window.matchMedia('(min-width: 1024px)').matches },
      h('summary', {}, 'Historique'),
      historyList,
      h('div', { class: 'btn-row', style: 'margin-top:8px' }, btnPgn),
    ),
    h(
      'details',
      {},
      h('summary', {}, 'Options'),
      h('label', { class: 'check' }, rotate, 'Tourner le plateau vers le joueur au trait'),
      h('label', { class: 'check' }, coords, 'Afficher les coordonnées'),
    ),
  );
  replace(root, h('div', { class: 'game' }, stage, side));

  // --- Vue 3D
  let view: ChessView;
  try {
    view = new ChessView(stage, {
      orientation: orientationFor(initial),
      showCoordinates: settings.showCoordinates,
      reducedMotion: prefersReducedMotion(),
    });
  } catch (err) {
    if (!(err instanceof RendererUnavailableError)) console.error(err);
    return errorScreen(
      root,
      'La 3D n’a pas pu démarrer',
      'Ton navigateur ou ta carte graphique ne permet pas d’afficher WebGL. Mets ton navigateur à jour, ou active l’accélération matérielle, puis réessaie.',
    );
  }

  // --- État d'UI éphémère
  let selected: Square | null = null;
  let targets: { square: Square; capture: boolean }[] = [];
  let freeView = false;
  let busy = false; // un dialogue est ouvert : on ignore les clics sur le plateau

  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const onMotionChange = (): void => view.setReducedMotion(motionQuery.matches);
  motionQuery.addEventListener('change', onMotionChange);

  const clearSelection = (): void => {
    selected = null;
    targets = [];
  };

  const renderHighlights = (): void => {
    const game = store.getState().game;
    view.setHighlights({
      selected,
      targets,
      lastMove: game.lastMove ? { from: game.lastMove.from, to: game.lastMove.to } : null,
      check: game.inCheck ? kingSquare(game.fen, game.turn) : null,
    });
  };

  const renderPanel = (): void => {
    const game = store.getState().game;
    const playing = game.status === 'playing';

    replace(
      turnPill,
      h('span', { class: `chip chip-${game.turn}`, 'aria-hidden': 'true' }),
      playing ? `Trait aux ${COLOR_NAME[game.turn]}` : 'Partie terminée',
      playing && game.inCheck ? h('span', { class: 'check-flag' }, ' — Échec !') : null,
    );
    turnPill.classList.toggle('is-check', playing && game.inCheck);

    if (playing) {
      resultBox.hidden = true;
    } else {
      const r = describeResult(game.status, game.winner);
      replace(resultBox, h('strong', {}, r.title), r.detail);
      resultBox.hidden = false;
    }

    // Une partie depuis une FEN peut commencer par un coup noir : on garde les colonnes alignées.
    const slots = game.moves[0]?.color === 'b' ? [null, ...game.moves] : game.moves;
    const cell = (m: (typeof slots)[number] | undefined): HTMLElement =>
      h('span', { class: m && m === game.lastMove ? 'last' : '' }, m ? sanToFrench(m.san) : '');
    const items: HTMLElement[] = [];
    for (let i = 0; i < slots.length; i += 2) {
      items.push(
        h(
          'li',
          {},
          h('span', { class: 'num' }, `${i / 2 + 1}.`),
          cell(slots[i]),
          cell(slots[i + 1]),
        ),
      );
    }
    replace(historyList, ...items);
    historyList.scrollTop = historyList.scrollHeight;

    btnReplay.disabled = game.lastMove === null;
    btnUndo.disabled =
      game.moves.length === 0 || game.status === 'resigned' || game.status === 'draw-agreement';
    btnDraw.disabled = !playing;
    btnResign.disabled = !playing;
    btnPgn.disabled = game.moves.length === 0;
  };

  // --- Abonnement au store : sauvegarde, rendu 3D, annonces
  const unsubscribe = store.subscribe((state, previous) => {
    if (state.lastError && state.lastError !== previous.lastError) {
      toast('Ce coup n’est pas autorisé.');
    }
    if (state.game === previous.game) return;
    const game = state.game;
    saveChessGame(game);
    clearSelection();
    view.setState(game);
    if (game.status === 'playing') view.setOrientation(orientationFor(game));
    renderPanel();
    renderHighlights();

    const movePlayed = game.moves.length === previous.game.moves.length + 1 && game.lastMove;
    let message = movePlayed && game.lastMove ? describeMove(game.lastMove) : '';
    if (game.status !== 'playing') {
      const r = describeResult(game.status, game.winner);
      message += ` ${r.title}. ${r.detail}`;
    } else {
      if (game.inCheck) message += ' Échec !';
      message += ` Trait aux ${COLOR_NAME[game.turn]}.`;
    }
    announce(message.trim());
  });

  view.setState(initial);
  renderPanel();
  renderHighlights();
  announce(`Partie d’échecs. Trait aux ${COLOR_NAME[initial.turn]}.`);

  // --- Entrées plateau
  view.onSquareClick = (square) => {
    if (busy || freeView) return;
    const game = store.getState().game;
    const outcome = handleSquareClick(game, selected, square);
    switch (outcome.kind) {
      case 'select':
        selected = outcome.square;
        targets = outcome.targets;
        renderHighlights();
        break;
      case 'clear':
        clearSelection();
        renderHighlights();
        break;
      case 'move':
        store.dispatch({ type: 'move', move: outcome.move });
        break;
      case 'promotion':
        void askPromotion(game.turn, outcome.from, outcome.to);
        break;
      case 'ignore':
        break;
    }
  };

  async function askPromotion(color: Color, from: Square, to: Square): Promise<void> {
    busy = true;
    const white = color === 'w';
    const piece = await choiceDialog<PromotionPiece>({
      title: 'Promotion du pion',
      message: `Choisis la pièce qui remplace le pion en ${to}, puis confirme.`,
      confirmLabel: 'Confirmer la promotion',
      choices: [
        { value: 'q', label: 'Dame', glyph: white ? '♕' : '♛' },
        { value: 'r', label: 'Tour', glyph: white ? '♖' : '♜' },
        { value: 'b', label: 'Fou', glyph: white ? '♗' : '♝' },
        { value: 'n', label: 'Cavalier', glyph: white ? '♘' : '♞' },
      ],
    });
    busy = false;
    if (piece) store.dispatch({ type: 'move', move: { from, to, promotion: piece } });
    else {
      clearSelection();
      renderHighlights();
    }
  }

  // --- Boutons
  const withDialog = async (fn: () => Promise<void>): Promise<void> => {
    busy = true;
    try {
      await fn();
    } finally {
      busy = false;
    }
  };

  btnView.addEventListener('click', () => {
    freeView = !freeView;
    view.setFreeCamera(freeView);
    btnView.setAttribute('aria-pressed', String(freeView));
    btnView.textContent = freeView ? 'Recadrer' : 'Bouger la vue';
    if (freeView) {
      clearSelection();
      renderHighlights();
      announce(
        'Vue libre : fais glisser pour tourner, pince pour zoomer. Appuie sur Recadrer pour rejouer.',
      );
    } else {
      announce('Vue recadrée.');
    }
  });

  btnReplay.addEventListener('click', () => view.replayLastMove());
  btnUndo.addEventListener('click', () => store.dispatch({ type: 'undo' }));

  btnResign.addEventListener(
    'click',
    () =>
      void withDialog(async () => {
        const color = store.getState().game.turn;
        const ok = await confirmDialog({
          title: 'Abandonner ?',
          message: `Les ${COLOR_NAME[color]} abandonnent la partie. Les ${COLOR_NAME[opposite(color)]} gagnent.`,
          confirmLabel: 'Abandonner',
          danger: true,
        });
        if (ok) store.dispatch({ type: 'resign', color });
      }),
  );

  btnDraw.addEventListener(
    'click',
    () =>
      void withDialog(async () => {
        const color = store.getState().game.turn;
        store.dispatch({ type: 'offer-draw', color });
        const other = opposite(color);
        const accepted = await confirmDialog({
          title: 'Proposition de nulle',
          message: `Les ${COLOR_NAME[color]} proposent la nulle. Les ${COLOR_NAME[other]} acceptent-ils ?`,
          confirmLabel: 'Accepter la nulle',
          cancelLabel: 'Refuser',
        });
        if (accepted) store.dispatch({ type: 'accept-draw', color: other });
        else {
          store.dispatch({ type: 'decline-draw' });
          toast('Nulle refusée.');
        }
      }),
  );

  btnNew.addEventListener(
    'click',
    () =>
      void withDialog(async () => {
        const game = store.getState().game;
        if (game.status === 'playing' && game.moves.length > 0) {
          const ok = await confirmDialog({
            title: 'Nouvelle partie ?',
            message: 'La partie en cours et sa sauvegarde seront effacées.',
            confirmLabel: 'Effacer et recommencer',
            danger: true,
          });
          if (!ok) return;
        }
        clearChessGame();
        onNewGame();
      }),
  );

  btnPgn.addEventListener('click', () => {
    const pgn = store.getState().game.pgn;
    const fallback = (): void =>
      void withDialog(() =>
        textDialog('PGN de la partie', 'Sélectionne et copie le texte ci-dessous.', pgn),
      );
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(pgn)
        .then(() => toast('PGN copié dans le presse-papiers.'), fallback);
    } else {
      fallback();
    }
  });

  btnHome.addEventListener('click', () => ctx.navigate('/'));

  rotate.addEventListener('change', () => {
    settings.rotateBoard = rotate.checked;
    saveChessSettings(settings);
    view.setOrientation(orientationFor(store.getState().game));
  });
  coords.addEventListener('change', () => {
    settings.showCoordinates = coords.checked;
    saveChessSettings(settings);
    view.setCoordinatesVisible(coords.checked);
  });

  return {
    async canLeave() {
      const game = store.getState().game;
      if (game.status !== 'playing' || game.moves.length === 0) return true;
      busy = true;
      const ok = await confirmDialog({
        title: 'Quitter vers l’accueil ?',
        message:
          'Ta partie est sauvegardée sur cet appareil : tu pourras la reprendre depuis l’accueil.',
        confirmLabel: 'Quitter',
      });
      busy = false;
      if (ok) saveChessGame(game);
      return ok;
    },
    unmount() {
      unsubscribe();
      motionQuery.removeEventListener('change', onMotionChange);
      view.dispose();
      replace(root);
    },
  };
}

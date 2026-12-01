import {
  aiColor,
  createGame,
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
import { AiPlayer } from './engine/ai-player';
import { levelById } from './engine/levels';
import { EngineError } from './engine/uci';
import { COLOR_NAME, describeMove, describeResult, sanToFrench } from './notation';
import { handleSquareClick } from './selection';
import { newId, setupScreen } from './setup-screen';
import { ChessView } from './view3d';

/**
 * Écran /chess : configuration puis partie (deux joueurs sur le même appareil, ou contre
 * Stockfish). Paramètres d'URL : `?resume=1` reprend la sauvegarde locale ; `?fen=…` démarre
 * une partie à deux depuis une position de test (voir README).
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
    show(() =>
      gameScreen(root, ctx, game, {
        onNewGame: startSetup,
        onEngineError: (current) => show(() => engineErrorScreen(root, () => startGame(current))),
      }),
    );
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
    leave: () => active?.leave?.() ?? Promise.resolve(),
  };
};

/** Le moteur n'a pas pu se charger (WASM absent, navigateur trop ancien…) : jamais d'écran blanc. */
function engineErrorScreen(root: HTMLElement, retry: () => void): Screen {
  replace(
    root,
    h(
      'div',
      { class: 'page' },
      h(
        'div',
        { class: 'panel-box error-box', role: 'alert' },
        h('h1', {}, 'L’adversaire n’a pas pu démarrer'),
        h(
          'p',
          {},
          'Le moteur d’échecs (Stockfish, en WebAssembly) ne s’est pas chargé. Ta partie est sauvegardée sur cet appareil.',
        ),
        h('h2', { style: 'font-size:1.05rem' }, 'Prérequis'),
        h(
          'ul',
          {},
          h('li', {}, 'Un navigateur à jour : Chrome, Edge, Firefox ou Safari récents.'),
          h('li', {}, 'WebAssembly et les Web Workers activés (c’est le cas par défaut).'),
          h(
            'li',
            {},
            'Une connexion pour télécharger le moteur (environ 1,8 Mo) la première fois.',
          ),
        ),
        h(
          'p',
          {},
          h(
            'a',
            {
              href: 'https://developer.mozilla.org/fr/docs/WebAssembly',
              target: '_blank',
              rel: 'noopener noreferrer',
            },
            'En savoir plus sur WebAssembly',
          ),
        ),
        h(
          'div',
          { class: 'btn-row' },
          h('a', { class: 'btn', href: '/', 'data-link': true }, 'Retour à l’accueil'),
          h('button', { class: 'btn btn-primary', type: 'button', onclick: retry }, 'Réessayer'),
        ),
      ),
    ),
  );
  return { unmount: () => replace(root) };
}

// ---------------------------------------------------------------------------
// Partie

interface GameCallbacks {
  onNewGame(): void;
  onEngineError(game: ChessGameState): void;
}

function gameScreen(
  root: HTMLElement,
  ctx: ScreenContext,
  initial: ChessGameState,
  callbacks: GameCallbacks,
): Screen {
  const settings: ChessSettings = loadChessSettings();
  const store = createChessStore(initial);

  // Mode IA : couleur de l'ordinateur, de l'humain, et niveau.
  const ai = initial.mode === 'ai' ? aiColor(initial) : null;
  const human: Color | null = ai ? opposite(ai) : null;
  const level = initial.engine ? levelById(initial.engine.level) : null;

  const orientationFor = (game: ChessGameState): Color =>
    human ?? (settings.rotateBoard ? game.turn : 'w');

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
  // Contre Stockfish, pas de nulle « diplomatique » : seule une nulle constatée par chess.js existe.
  const btnDraw = ai ? null : h('button', { class: 'btn', type: 'button' }, 'Proposer nulle');
  const btnResign = h('button', { class: 'btn btn-danger', type: 'button' }, 'Abandonner');
  const btnNew = h('button', { class: 'btn', type: 'button' }, 'Nouvelle partie');
  const btnPgn = h('button', { class: 'btn', type: 'button' }, 'Copier le PGN');
  const btnHome = h('button', { class: 'btn', type: 'button' }, 'Accueil');
  const rotate = h('input', { type: 'checkbox', checked: settings.rotateBoard });
  const coords = h('input', { type: 'checkbox', checked: settings.showCoordinates });

  const title = ai ? 'Échecs — contre l’ordinateur' : 'Échecs — 2 joueurs';
  const subtitle =
    ai && human && level
      ? h(
          'p',
          { class: 'muted', style: 'margin:0' },
          `Niveau : ${level.label}. Tu joues les ${COLOR_NAME[human]}.`,
        )
      : null;

  const side = h(
    'aside',
    { class: 'side', 'aria-label': 'Commandes de la partie' },
    h('div', { class: 'side-header' }, h('h1', {}, title)),
    subtitle,
    resultBox,
    // Emplacement réservé aux horloges (absentes au MVP, jamais affichées).
    h('div', { class: 'clock-slot', hidden: true, 'data-slot': 'clocks' }),
    // Actions essentielles : en haut du panneau sur bureau, épinglées en bas (zone du pouce) sur mobile.
    h(
      'div',
      { class: 'action-bar action-bar-4', role: 'toolbar', 'aria-label': 'Actions principales' },
      btnView,
      btnUndo,
      btnResign,
      btnHome,
    ),
    h('div', { class: 'btn-row' }, btnReplay, btnDraw, btnNew),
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
      ai
        ? null
        : h('label', { class: 'check' }, rotate, 'Tourner le plateau vers le joueur au trait'),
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
  let disposed = false;

  // --- Moteur (mode IA)
  let player: AiPlayer | null = null;
  let engineReady = ai === null;
  let requestId = 0;

  const isThinking = (): boolean => store.getState().game.engine?.status === 'thinking';
  /** L'humain peut-il agir sur le plateau maintenant ? */
  const humanCanPlay = (game: ChessGameState): boolean =>
    ai === null || (engineReady && game.turn === human && game.engine?.status !== 'thinking');

  const failEngine = (err: unknown): void => {
    if (disposed || (err instanceof EngineError && err.code === 'disposed')) return;
    console.error(err);
    callbacks.onEngineError(store.getState().game);
  };

  /** Demande un coup au moteur si c'est son tour. Un seul calcul à la fois. */
  const maybeRequestEngineMove = (): void => {
    const game = store.getState().game;
    if (!player || disposed || game.status !== 'playing' || game.turn !== ai || isThinking()) {
      return;
    }
    const token = ++requestId;
    store.dispatch({ type: 'engine-status', status: 'thinking' });
    player.chooseMove(game).then((move) => {
      if (token !== requestId || disposed) return; // demande annulée entre-temps
      store.dispatch({ type: 'engine-move', move });
    }, failEngine);
  };

  /** Annule la réflexion en cours (abandon, fin de partie). */
  const cancelEngine = (): void => {
    requestId++;
    player?.stop();
    if (isThinking()) store.dispatch({ type: 'engine-status', status: 'idle' });
  };

  if (ai && level) {
    AiPlayer.create(level).then((p) => {
      if (disposed) {
        p.dispose();
        return;
      }
      player = p;
      engineReady = true;
      renderPanel();
      maybeRequestEngineMove();
    }, failEngine);
  }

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

  const turnText = (game: ChessGameState): string => {
    if (game.status !== 'playing') return 'Partie terminée';
    if (!ai) return `Trait aux ${COLOR_NAME[game.turn]}`;
    if (!engineReady) return 'Chargement de l’adversaire…';
    if (game.turn === ai) return 'L’adversaire réfléchit…';
    return 'À toi de jouer';
  };

  const renderPanel = (): void => {
    const game = store.getState().game;
    const playing = game.status === 'playing';
    const waiting = ai !== null && playing && (!engineReady || game.turn === ai);

    replace(
      turnPill,
      waiting
        ? h('span', { class: 'spinner', 'aria-hidden': 'true' })
        : h('span', { class: `chip chip-${game.turn}`, 'aria-hidden': 'true' }),
      turnText(game),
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

    const undoable =
      game.moves.length > 0 && game.status !== 'resigned' && game.status !== 'draw-agreement';
    btnReplay.disabled = game.lastMove === null;
    btnUndo.disabled = ai
      ? !undoable || !engineReady || isThinking() || !game.moves.some((m) => m.color === human)
      : !undoable;
    if (btnDraw) btnDraw.disabled = !playing;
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
    const prev = previous.game;
    saveChessGame(game);

    const positionChanged = game.fen !== prev.fen || game.moves.length !== prev.moves.length;
    if (positionChanged) {
      clearSelection();
      view.setState(game);
      if (game.status === 'playing') view.setOrientation(orientationFor(game));
    }
    renderPanel();
    renderHighlights();

    // Annonces : uniquement les changements de position ou de statut (pas l'état du moteur).
    if (positionChanged || game.status !== prev.status) {
      const movePlayed = game.moves.length === prev.moves.length + 1 && game.lastMove;
      let message = movePlayed && game.lastMove ? describeMove(game.lastMove) : '';
      if (game.status !== 'playing') {
        const r = describeResult(game.status, game.winner);
        message += ` ${r.title}. ${r.detail}`;
      } else {
        if (game.inCheck) message += ' Échec !';
        message += ai
          ? game.turn === human
            ? ' À toi de jouer.'
            : ''
          : ` Trait aux ${COLOR_NAME[game.turn]}.`;
      }
      announce(message.trim());
    } else if (game.engine?.status === 'thinking' && prev.engine?.status !== 'thinking') {
      announce('L’ordinateur réfléchit.');
    }

    // Hors de la pile de dispatch : éventuelle demande de coup au moteur.
    if (ai) queueMicrotask(maybeRequestEngineMove);
  });

  view.setState(initial);
  renderPanel();
  renderHighlights();
  announce(
    ai && human
      ? `Partie contre l’ordinateur, niveau ${level?.label ?? ''}. Tu joues les ${COLOR_NAME[human]}.`
      : `Partie d’échecs. Trait aux ${COLOR_NAME[initial.turn]}.`,
  );

  // --- Entrées plateau
  view.onSquareClick = (square) => {
    if (busy || freeView) return;
    const game = store.getState().game;
    if (!humanCanPlay(game)) {
      if (selected) {
        clearSelection();
        renderHighlights();
      }
      return;
    }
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
    if (piece && humanCanPlay(store.getState().game)) {
      store.dispatch({ type: 'move', move: { from, to, promotion: piece } });
    } else {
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

  btnUndo.addEventListener('click', () => {
    const game = store.getState().game;
    if (!ai) {
      store.dispatch({ type: 'undo', plies: 1 });
      return;
    }
    if (isThinking()) return;
    // Contre l'IA : on revient au dernier coup de l'humain (son coup et la réponse du moteur).
    const plies = Math.min(game.moves.length, game.turn === human ? 2 : 1);
    store.dispatch({ type: 'undo', plies });
  });

  btnResign.addEventListener(
    'click',
    () =>
      void withDialog(async () => {
        const color = human ?? store.getState().game.turn;
        const ok = await confirmDialog({
          title: 'Abandonner ?',
          message: ai
            ? 'Tu abandonnes la partie : l’ordinateur gagne.'
            : `Les ${COLOR_NAME[color]} abandonnent la partie. Les ${COLOR_NAME[opposite(color)]} gagnent.`,
          confirmLabel: 'Abandonner',
          danger: true,
        });
        if (!ok) return;
        cancelEngine();
        store.dispatch({ type: 'resign', color });
      }),
  );

  btnDraw?.addEventListener(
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
        callbacks.onNewGame();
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

  // Toujours accessible, même pendant la réflexion du moteur.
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

  // Transition d'entrée : le plateau arrive en travelling avec un fondu.
  void view.intro();

  return {
    leave: () => view.outro(),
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
      disposed = true;
      requestId++;
      // Arrête le Worker : plus aucun message UCI après la destruction.
      player?.dispose();
      player = null;
      unsubscribe();
      motionQuery.removeEventListener('change', onMotionChange);
      view.dispose();
      replace(root);
    },
  };
}

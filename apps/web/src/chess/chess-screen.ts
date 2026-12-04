import {
  keepBoardClear,
  shareResultButton,
  type ResultToShare,
  type ShareOutcome,
} from '../ui/result-panel';
import { loadGuestName } from '../net/profile';
import { resumeCodeControl } from '../net/resume-code';
import { TIMINGS, type ChessClockMode } from '@jeux/protocol';
import {
  aiColor,
  createGame,
  applyMove,
  kingSquare,
  opposite,
  restoreGame,
  type ChessGameState,
  type Color,
  type PromotionPiece,
  type Square,
  type AiLevelId,
} from '@jeux/chess-core';
import { announce, prefersReducedMotion } from '../a11y/live';
import { chessLook } from '../cosmetics/looks';
import {
  benchActive,
  endTrial,
  loadCosmetics,
  startTrial,
  trialGame,
  trialItem,
  myItem,
} from '../cosmetics/store';
import { trialBanner } from '../cosmetics/trial-banner';
import { clearChessGame, loadChessGame, saveChessGame } from '../persist/chess-save';
import { loadChessSettings, saveChessSettings, type ChessSettings } from '../persist/settings';
import { errorScreen, type Screen, type ScreenContext, type ScreenFactory } from '../router';
import { RendererUnavailableError } from '../scene/renderer';
import { choiceDialog, confirmDialog, textDialog } from '../ui/dialogs';
import { h, replace } from '../ui/dom';
import { gameLayout } from '../ui/game-layout';
import { toast } from '../ui/toast';
import { lobbyScreen, onlineBanner } from '../net/lobby';
import { playersPanel } from '../net/players';
import { chatUi } from '../net/chat';
import { attachVoices, otherVoicePack } from '../voice/runtime';
import { attachLeitmotiv } from '../cosmetics/leitmotiv';
import { playMotif } from '../ui/sound';
import { turnAlert } from '../net/turn-alert';
import { endPanel, watchRounds } from '../net/endgame';
import { chessClocks } from '../net/timers';
import { joinRoomFlow } from '../net/join';
import { OnlineSession, describeOnlineError } from '../net/session';
import { createChessStore } from './chess-store';
import { AiPlayer } from './engine/ai-player';
import { levelById } from './engine/levels';
import { EngineError } from './engine/uci';
import { COLOR_NAME, describeMove, describeResult, sanToFrench } from './notation';
import { handleSquareClick } from './selection';
import { cancelEffect, noteEffect } from '../scene/probe';
import { gameHeading, hasEngineOpponent, opponentLoading, type ChessGameMode } from './game-mode';
import { clockPicker, localGameFrom, newId, setupScreen } from './setup-screen';
import { inviteScreen } from '../net/invite-screen';
import { ChessEventSource, GameEventBus } from '../game/game-events';
import { ChessView } from './view3d';
import { fenColorAt, livePresenceControl, liveSender, onLiveSignal } from '../net/live-presence';

/**
 * Écran /chess : configuration puis partie (deux joueurs sur le même appareil, ou contre
 * Stockfish). Paramètres d'URL : `?resume=1` reprend la sauvegarde locale ; `?fen=…` démarre
 * une partie à deux depuis une position de test (voir README).
 */
export const chessScreen: ScreenFactory = (root, ctx) => {
  let active: Screen | null = null;
  /** Session en ligne en cours (salle d'attente ou partie). */
  let session: OnlineSession | null = null;
  // L'écran précédent est démonté AVANT de construire le suivant (tous deux écrivent dans root).
  const show = (build: () => Screen): void => {
    active?.unmount();
    active = null;
    active = build();
  };

  const startGame = (game: ChessGameState, online?: OnlineContext): void =>
    show(() =>
      gameScreen(
        root,
        ctx,
        game,
        {
          onNewGame: startSetup,
          onEngineError: (current) => show(() => engineErrorScreen(root, () => startGame(current))),
        },
        online,
      ),
    );
  const startSetup = (): void => {
    endTrial();
    show(() =>
      setupScreen(root, startGame, {
        create: (hostColor, aiLevel, clock) => void createRoom(hostColor, aiLevel, clock),
        join: (code) => ctx.navigate(`/chess/room/${code}`),
      }),
    );
  };

  // --- En ligne (étape E)
  let offRounds: (() => void) | null = null;
  const leaveRoom = (): void => {
    offRounds?.();
    offRounds = null;
    session?.leave();
    session = null;
    ctx.navigate('/chess');
  };
  const enterRoom = (s: OnlineSession): void => {
    session = s;
    history.replaceState(null, '', `/chess/room/${s.code}`);
    let started = false;
    const startOnline = (): void => {
      const game = s.state ? restoreGame(s.state) : null;
      const color = s.mySeat;
      if (started || !game || (color !== 'w' && color !== 'b')) return;
      started = true;
      const ai = s.room?.aiOpponent;
      startGame(game, {
        session: s,
        color,
        onLeave: leaveRoom,
        ...(ai && (ai.seat === 'w' || ai.seat === 'b')
          ? { aiOpponent: { seat: ai.seat, level: ai.level } }
          : {}),
      });
    };
    // Revanche : nouvelle partie dans la même salle, couleurs inversées.
    offRounds?.();
    offRounds = watchRounds(s, () => {
      started = false;
      startOnline();
      if (s.mySeat === 'w' || s.mySeat === 'b') {
        toast(`Nouvelle partie : tu joues les ${COLOR_NAME[s.mySeat]}.`);
      }
    });
    if (s.room?.started && s.state) startOnline();
    else {
      show(() =>
        lobbyScreen(root, s, {
          title: 'Échecs en ligne',
          onStarted: startOnline,
          onLeave: leaveRoom,
        }),
      );
    }
  };
  const createRoom = async (
    hostColor: 'w' | 'b' | 'random',
    aiLevel?: AiLevelId,
    clock: ChessClockMode = 'none',
  ): Promise<void> => {
    show(() =>
      loadingScreen(root, aiLevel ? 'Préparation de la partie arbitrée…' : 'Création de la salle…'),
    );
    try {
      enterRoom(
        await OnlineSession.create('chess', {
          type: 'create_room',
          game: 'chess',
          // Lot 3 : contre un ami, le créateur lance la partie depuis la salle d'attente.
          options: aiLevel
            ? { hostColor, ai: { level: aiLevel }, startMode: 'auto', clock: 'none' }
            : { hostColor, startMode: 'host', clock },
        }),
      );
    } catch (err) {
      startSetup();
      toast(describeOnlineError(err), 6000);
    }
  };

  /**
   * Lancement direct depuis l'accueil (Lot 2bis) : `?jouer=dernier` (derniers réglages),
   * `?jouer=ordi` (contre l'ordinateur, dernier niveau), `?jouer=ami` (invitation : la salle
   * n'est créée qu'au partage).
   */
  const quickStart = async (kind: string): Promise<void> => {
    const settings = loadChessSettings();
    // Adresse propre : un rechargement rouvre l'écran des échecs, pas une nouvelle partie.
    history.replaceState(null, '', '/chess');
    if (kind === 'ami' || (kind === 'dernier' && settings.mode === 'online')) {
      const clock = clockPicker();
      show(() =>
        inviteScreen(root, {
          game: 'chess',
          title: 'Échecs en ligne',
          onBack: () => ctx.navigate('/'),
          advanced: h('fieldset', {}, h('legend', {}, 'Pendule'), clock.select),
          create: async () => {
            try {
              const s = await OnlineSession.create('chess', {
                type: 'create_room',
                game: 'chess',
                options: { hostColor: 'w', startMode: 'host', clock: clock.read() },
              });
              return {
                link: `${location.origin}/chess/room/${s.code}`,
                enter: () => enterRoom(s),
              };
            } catch (err) {
              toast(describeOnlineError(err), 6000);
              return null;
            }
          },
        }),
      );
      return;
    }
    const mode = kind === 'ordi' || settings.mode === 'ai' ? 'ai' : 'local-hotseat';
    if (loadChessGame()) {
      const ok = await confirmDialog({
        title: 'Nouvelle partie ?',
        message: 'Une partie est sauvegardée sur cet appareil : elle sera effacée.',
        confirmLabel: 'Effacer et commencer',
        cancelLabel: 'Reprendre ma partie',
        danger: true,
      });
      if (disposed) return;
      if (!ok) {
        const saved = loadChessGame();
        if (saved) startGame(saved);
        else startSetup();
        return;
      }
    }
    clearChessGame();
    saveChessSettings({ ...settings, mode });
    startGame(localGameFrom(mode, settings));
  };

  const roomCode = ctx.route['code'];
  const fen = ctx.params.get('fen');
  const essai = ctx.params.get('essai');
  let disposed = false;
  if (roomCode) {
    joinRoomFlow({
      root,
      game: 'chess',
      code: roomCode.toUpperCase(),
      show,
      loading: (text) => loadingScreen(root, text),
      enter: enterRoom,
    });
  } else if (fen) {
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
  } else if (essai) {
    // Essai d'un objet de la boutique (Lot 1.3) : partie à deux sur l'appareil, jamais enregistrée.
    show(() => loadingScreen(root, 'Préparation de l’essai…'));
    void loadCosmetics().then(() => {
      if (disposed) return;
      const item = startTrial(essai);
      if (!item || trialGame(item) !== 'chess') {
        startSetup();
        toast('Cet objet ne s’essaie pas aux échecs.');
        return;
      }
      startGame(createGame({ id: newId(), mode: 'local-hotseat' }));
    });
  } else if (ctx.params.get('jouer')) {
    void quickStart(ctx.params.get('jouer') ?? '');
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
    unmount: () => {
      disposed = true;
      active?.unmount();
      endTrial();
      // Navigation hors de la salle (retour navigateur…) : on se déconnecte sans libérer le siège,
      // qui reste gardé 3 minutes côté serveur.
      session?.dispose();
      session = null;
    },
    canLeave: () => active?.canLeave?.() ?? Promise.resolve(true),
    leave: () => active?.leave?.() ?? Promise.resolve(),
  };
};

/** Partie en ligne : session, couleur de ce joueur, et départ volontaire de la salle. */
interface OnlineContext {
  session: OnlineSession;
  color: Color;
  onLeave(): void;
  /** G6 : partie arbitrée contre Stockfish ; ce navigateur fait jouer l'ordinateur. */
  aiOpponent?: { seat: Color; level: AiLevelId };
}

function loadingScreen(root: HTMLElement, text: string): Screen {
  replace(
    root,
    h('div', { class: 'loader', role: 'status' }, h('div', { class: 'loader-bar' }), text),
  );
  return { unmount: () => replace(root) };
}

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
  online?: OnlineContext,
): Screen {
  const settings: ChessSettings = loadChessSettings();
  const store = createChessStore(initial);
  /** Partie d'essai d'un objet de la boutique : rien n'est enregistré (Lot 1.3). */
  const trial = online ? null : trialItem();

  // Mode IA : couleur de l'ordinateur, de l'humain, et niveau.
  const ai = initial.mode === 'ai' ? aiColor(initial) : null;
  // Couleur de ce joueur : contre l'IA, ou en ligne (null : deux joueurs sur l'appareil).
  const human: Color | null = online ? online.color : ai ? opposite(ai) : null;
  const level = initial.engine ? levelById(initial.engine.level) : null;
  // Partie arbitrée contre Stockfish (G6) : en ligne pour le serveur, « contre l'IA » pour le joueur.
  const onlineAi = online?.aiOpponent ?? null;
  const mode: ChessGameMode = onlineAi ? 'arbitrated' : online ? 'online' : ai ? 'ai' : 'hotseat';
  /** Camp de l'ordinateur (local ou arbitré), ou null contre un humain. */
  const engineSide: Color | null = ai ?? onlineAi?.seat ?? null;

  const orientationFor = (game: ChessGameState): Color =>
    human ?? (settings.rotateBoard ? game.turn : 'w');

  // --- Structure
  const stage = h('div', { class: 'stage' });
  const turnPill = h('div', { class: 'turn-pill lg' });
  const resultBox = h('div', { class: 'result', role: 'status', hidden: true });
  const historyList = h('ol', { class: 'history', 'aria-label': 'Coups joués' });

  // Recentrer la caméra : utile seulement après un geste (deux doigts, molette, clic droit).
  const btnView = h(
    'button',
    { class: 'btn', type: 'button', hidden: true, 'aria-label': 'Recentrer la caméra' },
    '⟲ Recentrer',
  );
  const btnReplay = h('button', { class: 'btn', type: 'button' }, 'Revoir le dernier coup');
  const btnUndo = h('button', { class: 'btn', type: 'button' }, 'Annuler le coup');
  const heading = gameHeading(mode, {
    human,
    levelLabel: (onlineAi ? levelById(onlineAi.level) : level)?.label,
    roomCode: online?.session.code,
  });
  // Contre Stockfish, pas de nulle « diplomatique » : seule une nulle constatée par chess.js existe.
  const btnDraw = heading.canOfferDraw
    ? h('button', { class: 'btn', type: 'button' }, 'Proposer nulle')
    : null;
  const btnResign = h('button', { class: 'btn btn-danger', type: 'button' }, 'Abandonner');
  const btnNew = h('button', { class: 'btn', type: 'button' }, 'Nouvelle partie');
  const btnPgn = h('button', { class: 'btn', type: 'button' }, 'Copier le PGN');
  const btnPgnFile = h('button', { class: 'btn', type: 'button' }, 'Télécharger le PGN');
  // Fin de partie en ligne : résumé, revanche, PGN (lot 3).
  const btnPgnEnd = h('button', { class: 'btn', type: 'button' }, 'Copier le PGN');
  const btnPgnEndFile = h('button', { class: 'btn', type: 'button' }, 'Télécharger');
  const end = online ? endPanel(online.session, [btnPgnEnd, btnPgnEndFile]) : null;
  const btnHome = h('button', { class: 'btn', type: 'button' }, 'Accueil');
  const rotate = h('input', { type: 'checkbox', checked: settings.rotateBoard });
  const coords = h('input', { type: 'checkbox', checked: settings.showCoordinates });
  const steep = h('input', { type: 'checkbox', checked: settings.steepView });

  const title = heading.title;
  // L'adresse /chess/room/… donne « Échecs en ligne » : une partie arbitrée est « contre l'IA ».
  if (mode === 'arbitrated') document.title = 'Échecs contre l’IA — Salle de jeux 3D';
  const banner = online ? onlineBanner(online.session) : null;
  // Chat de salle (lot 4) : tiroir fermé par défaut, bulles près des avatars.
  const chat = online ? chatUi(online.session) : null;
  const players = online ? playersPanel(online.session, chat) : null;
  // Lot 2b : code de reprise, pour l'invité seulement.
  const resumeCtl = online ? resumeCodeControl(online.session) : null;
  const alerts = online ? turnAlert(online.session) : null;
  // Tension (Lot 4) : branchée sur la vue dès qu'elle existe ; seul le temps compte.
  const clockTension: { set: (critical: boolean) => void } = { set: () => {} };
  const timers = online ? chessClocks(online.session, (c) => clockTension.set(c)) : null;
  // Présence vivante (lot 3) : coupée par défaut, active si les deux joueurs l'acceptent.
  const live = online ? livePresenceControl(online.session, 'chess') : null;
  const liveOut = online ? liveSender(online.session) : null;
  /** Pièce que l'adversaire regarde ou touche (null : rien à montrer). */
  let remoteLook: { square: Square; touched: boolean } | null = null;
  let sentTouch: Square | null = null;
  const subtitle = heading.subtitle
    ? h('p', { class: 'muted', style: 'margin:0' }, heading.subtitle)
    : null;

  // Fin de partie : le résultat flotte sur le plateau avec la suite logique, sans ouvrir le menu.
  const resultActions = h(
    'div',
    { class: 'btn-row' },
    online
      ? null
      : h(
          'button',
          { class: 'btn btn-primary', type: 'button', onclick: () => btnNew.click() },
          'Nouvelle partie',
        ),
    // Lot 2c : partager le résultat (seulement son propre pseudo, jamais le code de la salle).
    shareResultButton(() => chessResultToShare()),
    h('button', { class: 'btn', type: 'button', onclick: () => btnHome.click() }, 'Accueil'),
  );

  const layout = gameLayout({
    title,
    subtitle,
    stage,
    status: players
      ? h('div', { class: 'status-stack' }, turnPill, timers?.element ?? null, players.strip)
      : turnPill,
    overlay: [chat?.fab ?? null],
    float: [banner?.element ?? null, resultBox],
    recenter: btnView,
    // « Annuler le coup » en local seulement (en ligne, le serveur fait foi).
    actions: [online ? null : btnUndo, btnReplay, btnDraw, btnResign, online ? null : btnNew],
    sections: [
      players?.details ?? null,
      resumeCtl?.element ?? null,
      alerts?.control ?? null,
      live?.element ?? null,
      h(
        'details',
        { open: true },
        h('summary', {}, 'Historique et PGN'),
        historyList,
        h('div', { class: 'btn-row', style: 'margin-top:8px' }, btnPgn, btnPgnFile),
      ),
      h(
        'details',
        {},
        h('summary', {}, 'Options'),
        ai || online
          ? null
          : h('label', { class: 'check' }, rotate, 'Tourner le plateau vers le joueur au trait'),
        h('label', { class: 'check' }, coords, 'Afficher les coordonnées'),
        h('label', { class: 'check' }, steep, 'Vue de dessus (plus plongeante)'),
      ),
    ],
    home: btnHome,
  });
  if (chat) layout.element.append(chat.dialog);
  replace(root, layout.element);
  if (trial) layout.element.prepend(trialBanner(trial, () => ctx.navigate('/boutique')));

  // --- Vue 3D
  let view: ChessView;
  // Bus d'événements (Lot 0) : décide « en direct » ou « rattrapage silencieux » pour chaque état.
  const ownColors: Color[] = human ? [human] : ['w', 'b'];
  const gameEvents = new GameEventBus();
  const eventSource = new ChessEventSource(
    gameEvents,
    (c) => ownColors.includes(c),
    () => document.hidden,
  );
  // Lot 5 : voix des moments forts, branchées sur le même bus (jamais sur un rattrapage).
  const offVoices = attachVoices(gameEvents, {
    online: online !== undefined,
    mine: (c) => (ownColors as readonly string[]).includes(c),
    colors: () => ['w', 'b'],
    otherPack: (c) => {
      const seat = online?.session.seats.find((s) => s.seat === c);
      return seat?.kind === 'human' ? otherVoicePack(seat.cosmetics?.voice) : null;
    },
    host: () => stage,
  });
  // Lot 5 : leitmotiv de mes Légendaires (prise, montée de rang, victoire).
  const offMotif = attachLeitmotiv(gameEvents, { equipped: myItem, play: playMotif });
  try {
    const others: Partial<Record<Color, string | undefined>> = {};
    for (const seat of online?.session.seats ?? []) {
      if (seat.seat === 'w' || seat.seat === 'b') others[seat.seat] = seat.cosmetics?.chessSet;
    }
    view = new ChessView(stage, {
      orientation: orientationFor(initial),
      showCoordinates: settings.showCoordinates,
      steepView: settings.steepView,
      reducedMotion: prefersReducedMotion(),
      look: chessLook(ownColors, others, online !== undefined),
    });
    if (benchActive()) view.startFxBench();
    const v = view;
    clockTension.set = (critical) => v.setClockTension(critical);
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
  let busy = false; // un dialogue est ouvert : on ignore les clics sur le plateau
  // En ligne : ma proposition de nulle part (réponse attendue) et son demi-coup.
  let drawAwaiting = false;
  let myLastOffer: number | null = null;
  let disposed = false;

  // --- Moteur (mode IA)
  let player: AiPlayer | null = null;
  // Moteur de l'adversaire prêt ? Toujours vrai contre un humain.
  let engineReady = !hasEngineOpponent(mode);
  let requestId = 0;

  const isThinking = (): boolean => store.getState().game.engine?.status === 'thinking';

  // --- Partie arbitrée contre Stockfish (G6) : le moteur tourne ici, le serveur valide.
  let onlineEngine: AiPlayer | null = null;
  let onlineAiAsked = -1;
  const maybeOnlineAiMove = (): void => {
    const game = store.getState().game;
    if (!online || !onlineAi || !onlineEngine || disposed) return;
    if (game.status !== 'playing' || game.turn !== onlineAi.seat) return;
    if (onlineAiAsked === game.moves.length) return; // une seule demande par position
    onlineAiAsked = game.moves.length;
    onlineEngine.chooseMove(game).then(
      (move) => {
        if (disposed || store.getState().game.moves.length !== onlineAiAsked) return;
        online.session.send({ type: 'ai_move', ...move });
      },
      (err: unknown) => {
        if (disposed || (err instanceof EngineError && err.code === 'disposed')) return;
        onlineAiAsked = -1;
        toast('Le moteur ne répond pas. Tu peux abandonner la partie ou recharger la page.', 6000);
      },
    );
  };
  if (onlineAi) {
    AiPlayer.create(levelById(onlineAi.level)).then(
      (p) => {
        if (disposed) return p.dispose();
        onlineEngine = p;
        engineReady = true;
        renderPanel();
        maybeOnlineAiMove();
      },
      () => {
        if (disposed) return;
        // Plateau rendu utilisable (le menu permet d'abandonner) ; le message explique l'arrêt.
        engineReady = true;
        renderPanel();
        toast('Le moteur Stockfish n’a pas pu se charger dans ce navigateur.', 6000);
      },
    );
  }
  /**
   * En ligne : coup affiché tout de suite, avant la réponse du serveur (Lot 1 réactivité). Le
   * serveur reste l'arbitre : son état remplace la prédiction ; s'il refuse le coup, la pièce
   * revient à sa case. La pendule n'est jamais prédite (tenue par le serveur). Les sons et effets
   * du bus d'événements ne partent que sur l'état du serveur.
   */
  let provisional: {
    state: ChessGameState;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  /** Sans réponse du serveur après ce délai, la prédiction est retirée (la reconnexion recale). */
  const PROVISIONAL_TIMEOUT_MS = 8000;
  /** État montré à l'écran : la prédiction en attente, sinon l'état officiel. */
  const shownGame = (): ChessGameState => provisional?.state ?? store.getState().game;
  /** Retire la prédiction ; `resync` : l'écran revient à l'état officiel. */
  const dropProvisional = (resync: boolean): void => {
    if (!provisional) return;
    clearTimeout(provisional.timer);
    provisional = null;
    if (resync) {
      view.setState(store.getState().game, false);
      renderHighlights();
    }
  };

  /** L'humain peut-il agir sur le plateau maintenant ? */
  const humanCanPlay = (game: ChessGameState): boolean =>
    online
      ? engineReady && !provisional && game.status === 'playing' && game.turn === online.color
      : ai === null || (engineReady && game.turn === human && game.engine?.status !== 'thinking');

  /** Joue un coup : localement, ou proposé au serveur qui le valide puis diffuse l'état. */
  const playMove = (move: { from: Square; to: Square; promotion?: PromotionPiece }): void => {
    if (!online) {
      store.dispatch({ type: 'move', move });
      return;
    }
    const base = store.getState().game;
    online.session.send({ type: 'chess_move', ...move });
    clearSelection();
    const predicted = applyMove(base, move);
    if (predicted.ok) {
      provisional = {
        state: predicted.value.state,
        timer: setTimeout(() => {
          if (disposed) return;
          dropProvisional(true);
          toast('Le serveur ne répond pas : ton coup sera rejoué dès la reconnexion.');
        }, PROVISIONAL_TIMEOUT_MS),
      };
      view.setState(predicted.value.state);
    }
    renderHighlights();
  };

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
  const onMotionChange = (): void => view.setReducedMotion(prefersReducedMotion());
  motionQuery.addEventListener('change', onMotionChange);

  const clearSelection = (): void => {
    selected = null;
    targets = [];
  };

  const renderHighlights = (): void => {
    const game = shownGame();
    view.setHighlights({
      selected,
      targets,
      lastMove: game.lastMove ? { from: game.lastMove.from, to: game.lastMove.to } : null,
      check: game.inCheck ? kingSquare(game.fen, game.turn) : null,
      presence: online?.session.room?.livePresence?.active ? remoteLook : null,
    });
    // Présence vivante : la pièce prise en main (ou lâchée) est signalée à l'adversaire.
    if (liveOut && selected !== sentTouch) {
      sentTouch = selected;
      liveOut.send(selected ? 'touch' : 'look', selected);
    }
  };

  const turnText = (game: ChessGameState): string => {
    if (game.status !== 'playing') return 'Partie terminée';
    if (opponentLoading(mode, engineReady)) return 'Chargement de l’adversaire…';
    if (online) {
      if (game.turn === online.color) return 'À toi';
      return online.aiOpponent ? 'L’IA réfléchit…' : 'Au tour de ton adversaire';
    }
    if (!ai) return `Trait aux ${COLOR_NAME[game.turn]}`;
    if (game.turn === ai) return 'L’IA réfléchit…';
    return 'À toi';
  };

  const renderPanel = (): void => {
    const game = store.getState().game;
    const playing = game.status === 'playing';
    const waiting = engineSide !== null && playing && (!engineReady || game.turn === engineSide);

    replace(
      turnPill,
      waiting
        ? h('span', { class: 'spinner', 'aria-hidden': 'true' })
        : h('span', { class: `chip chip-${game.turn}`, 'aria-hidden': 'true' }),
      turnText(game),
      playing && game.inCheck ? h('span', { class: 'check-flag' }, ' — Échec !') : null,
    );
    turnPill.classList.toggle('is-check', playing && game.inCheck);
    // Adversaire en chargement : plateau grisé (les taps sont déjà ignorés, voir humanCanPlay).
    stage.classList.toggle('is-waiting', opponentLoading(mode, engineReady));

    if (playing) {
      resultBox.hidden = true;
    } else {
      const r = describeResult(game.status, game.winner, game.endReason);
      replace(resultBox, h('strong', {}, r.title), r.detail, end?.element ?? null, resultActions);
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
    if (btnDraw) {
      if (online) {
        // Une proposition à la fois, au plus une tous les 5 coups ; le serveur le vérifie aussi.
        const mine = game.drawOfferBy === online.color || drawAwaiting;
        const wait =
          myLastOffer === null
            ? 0
            : myLastOffer + TIMINGS.drawOfferCooldownPlies - game.moves.length;
        btnDraw.disabled = !playing || mine || wait > 0;
        btnDraw.textContent = mine ? 'Proposition envoyée…' : 'Proposer nulle';
        btnDraw.title =
          wait > 0 && !mine
            ? `Nouvelle proposition possible dans ${Math.ceil(wait / 2)} coup(s).`
            : '';
      } else btnDraw.disabled = !playing;
    }
    btnResign.disabled = !playing;
    btnPgn.disabled = game.moves.length === 0;
    btnPgnFile.disabled = game.moves.length === 0;
    btnPgnEnd.hidden = btnPgnEndFile.hidden = game.moves.length === 0;
  };

  /** L'état officiel contient-il tous les coups de la prédiction (il peut en avoir un de plus) ? */
  const containsMoves = (official: ChessGameState, predicted: ChessGameState): boolean => {
    const n = predicted.moves.length;
    return (
      official.id === predicted.id &&
      official.moves.length >= n &&
      official.moves[n - 1]?.fenAfter === predicted.moves[n - 1]?.fenAfter
    );
  };

  // --- Abonnement au store : sauvegarde, rendu 3D, annonces
  const unsubscribe = store.subscribe((state, previous) => {
    if (state.lastError && state.lastError !== previous.lastError) {
      toast('Ce coup n’est pas autorisé.');
    }
    if (state.game === previous.game) return;
    const game = state.game;
    const prev = previous.game;
    // En ligne, la partie vit sur le serveur : rien n'est sauvegardé localement.
    if (!online && !trial) saveChessGame(game);

    const positionChanged = game.fen !== prev.fen || game.moves.length !== prev.moves.length;
    if (positionChanged) {
      clearSelection();
      view.setState(game, eventSource.feed(game).live);
      if (game.status === 'playing') view.setOrientation(orientationFor(game));
    }
    renderPanel();
    renderHighlights();

    // Annonces : uniquement les changements de position ou de statut (pas l'état du moteur).
    if (positionChanged || game.status !== prev.status) {
      const movePlayed = game.moves.length === prev.moves.length + 1 && game.lastMove;
      let message = movePlayed && game.lastMove ? describeMove(game.lastMove) : '';
      if (game.status !== 'playing') {
        const r = describeResult(game.status, game.winner, game.endReason);
        message += ` ${r.title}. ${r.detail}`;
      } else {
        if (game.inCheck) message += ' Échec !';
        message += human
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

  // En ligne : chaque état officiel du serveur est relu (chess.js rejoue les coups) puis affiché.
  let promptedOffer: string | null = null;
  /** Proposition de l'adversaire affichée : fermée si elle expire ou devient sans objet. */
  let offerPrompt: AbortController | null = null;
  // Lot 2c : le panneau de fin ne recouvre pas le plateau, qui se cadre au-dessus.
  const offClear = keepBoardClear(resultBox, stage, (px) => view.setBottomInset(px));

  /** Résultat à partager, vu de ce joueur (local à deux : le camp gagnant). */
  function chessResultToShare(): ResultToShare {
    const game = store.getState().game;
    const mine: Color | null = online ? online.color : ai ? human : null;
    const winner = game.winner;
    const outcome: ShareOutcome =
      winner === null
        ? { kind: 'draw' }
        : mine === null
          ? { kind: 'winner', winner: `les ${COLOR_NAME[winner]}`, plural: true }
          : winner === mine
            ? { kind: 'win' }
            : { kind: 'loss' };
    const seatName = online?.session.seats.find((x) => x.seat === online.color)?.displayName;
    const ownName =
      seatName && seatName !== COLOR_NAME[online?.color ?? 'w'] ? seatName : loadGuestName();
    const plies = game.moves.length;
    return {
      game: 'chess',
      outcome,
      name: mine === null ? undefined : ownName || undefined,
      detail: game.status === 'checkmate' ? `mat en ${Math.ceil(plies / 2)} coups` : undefined,
    };
  }

  const offSession = online?.session.on((e) => {
    if (e.kind === 'state') {
      const game = restoreGame(e.state);
      remoteLook = null; // un coup joué : la lueur de l'adversaire s'efface
      const predicted = provisional?.state ?? null;
      dropProvisional(false);
      if (game) store.dispatch({ type: 'load', game });
      // Prédiction démentie (coup refusé, temps écoulé…) : l'écran revient à l'état officiel.
      const official = store.getState().game;
      if (predicted && !containsMoves(official, predicted)) {
        view.setState(official, false);
        renderHighlights();
        toast('Coup refusé par le serveur : la pièce revient à sa place.');
      }
      if (onlineAi) queueMicrotask(maybeOnlineAiMove);
    } else if (e.kind === 'message' && e.message.type === 'game_over') {
      announce(e.message.summary);
    } else if (e.kind === 'message' && e.message.type === 'draw_offer_result') {
      const { by, result } = e.message;
      if (by === online?.color) {
        drawAwaiting = false;
        toast(
          result === 'accepted'
            ? 'Nulle acceptée.'
            : result === 'declined'
              ? 'Proposition de nulle refusée.'
              : 'Pas de réponse : la proposition de nulle a expiré.',
        );
      } else {
        offerPrompt?.abort();
        offerPrompt = null;
        if (result === 'expired') toast('La proposition de nulle a expiré.');
      }
      renderPanel();
    } else if (e.kind === 'message' && e.message.type === 'invalid_action' && drawAwaiting) {
      drawAwaiting = false; // proposition refusée par le serveur (délai entre deux propositions)
      renderPanel();
    }
  });
  const offOffers = online
    ? store.subscribe((state) => {
        const g = state.game;
        const key = `${g.moves.length}:${g.drawOfferBy ?? ''}`;
        if (!g.drawOfferBy || g.drawOfferBy === online.color || promptedOffer === key) return;
        promptedOffer = key;
        const prompt = new AbortController();
        offerPrompt = prompt;
        void withDialog(async () => {
          const accepted = await confirmDialog({
            title: 'Proposition de nulle',
            message: `Les ${COLOR_NAME[opposite(online.color)]} proposent la nulle. Acceptes-tu ?`,
            confirmLabel: 'Accepter la nulle',
            cancelLabel: 'Refuser',
            signal: prompt.signal,
          });
          if (prompt.signal.aborted) return; // expirée ou retirée entre-temps
          offerPrompt = null;
          online.session.send({ type: accepted ? 'accept_draw' : 'decline_draw' });
        });
      })
    : null;

  eventSource.feed(initial); // premier état : rien n'est rejoué
  view.setState(initial);
  renderPanel();
  renderHighlights();
  announce(
    ai && human
      ? `Partie contre l’ordinateur, niveau ${level?.label ?? ''}. Tu joues les ${COLOR_NAME[human]}.`
      : `Partie d’échecs. Trait aux ${COLOR_NAME[initial.turn]}.`,
  );

  // --- Entrées plateau
  // Glisser-déposer (bonus) : mêmes règles que le tap — pièce du camp au trait, coups légaux.
  view.canDrag = (square) => {
    if (busy) return false;
    const game = store.getState().game;
    if (!humanCanPlay(game)) return false;
    const outcome = handleSquareClick(game, null, square);
    if (outcome.kind !== 'select') return false;
    selected = outcome.square;
    targets = outcome.targets;
    renderHighlights();
    return true;
  };
  view.onDrop = (from, to) => {
    const game = store.getState().game;
    const outcome = to ? handleSquareClick(game, from, to) : null;
    if (outcome?.kind === 'move') {
      playMove(outcome.move);
      return true;
    }
    if (outcome?.kind === 'promotion') {
      void askPromotion(game.turn, from, outcome.to, true);
      return true;
    }
    clearSelection();
    renderHighlights();
    return false;
  };

  // Présence vivante : pièce de son camp survolée à la souris (rien pendant une sélection).
  view.onSquareHover = (square) => {
    if (!online || !liveOut || selected) return;
    const fen = store.getState().game.fen;
    liveOut.send('look', square && fenColorAt(fen, square) === online.color ? square : null);
  };
  const offLive = online
    ? onLiveSignal(online.session, (signal) => {
        remoteLook = signal.square
          ? { square: signal.square as Square, touched: signal.kind === 'touch' }
          : null;
        renderHighlights();
      })
    : null;
  const offLiveRoom = online?.session.on((e) => {
    if (e.kind === 'room') renderHighlights();
  });

  // Zone de clic = la case : une case est utile si elle porte une pièce du camp au trait ou si
  // c'est une arrivée possible de la pièce choisie ; sinon une pièce traversée prend le relais.
  view.isUseful = (square) => {
    if (targets.some((t) => t.square === square)) return true;
    const game = shownGame();
    return fenColorAt(game.fen, square) === game.turn;
  };

  view.onSquareClick = (square) => {
    if (busy) return;
    const game = store.getState().game;
    if (!humanCanPlay(game)) {
      if (selected) {
        clearSelection();
        renderHighlights();
      }
      return;
    }
    const outcome = handleSquareClick(game, selected, square);
    if (outcome.kind !== 'ignore') noteEffect('feedback');
    if (outcome.kind !== 'move') cancelEffect('move');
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
        playMove(outcome.move);
        break;
      case 'promotion':
        void askPromotion(game.turn, outcome.from, outcome.to);
        break;
      case 'ignore':
        break;
    }
  };

  async function askPromotion(
    color: Color,
    from: Square,
    to: Square,
    dropped = false,
  ): Promise<void> {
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
      playMove({ from, to, promotion: piece });
    } else {
      if (dropped) view.returnPiece(from); // promotion annulée après un glisser : le pion revient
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
    view.recenter();
    announce('Caméra recentrée.');
  });
  view.onViewChange = (moved) => {
    btnView.hidden = !moved;
  };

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
          message: online
            ? 'Tu abandonnes la partie : ton adversaire gagne.'
            : ai
              ? 'Tu abandonnes la partie : l’ordinateur gagne.'
              : `Les ${COLOR_NAME[color]} abandonnent la partie. Les ${COLOR_NAME[opposite(color)]} gagnent.`,
          confirmLabel: 'Abandonner',
          danger: true,
        });
        if (!ok) return;
        cancelEngine();
        if (online) online.session.send({ type: 'resign' });
        else store.dispatch({ type: 'resign', color });
      }),
  );

  btnDraw?.addEventListener(
    'click',
    () =>
      void withDialog(async () => {
        if (online) {
          drawAwaiting = true;
          myLastOffer = store.getState().game.moves.length;
          online.session.send({ type: 'offer_draw' });
          toast('Proposition envoyée… On attend la réponse.');
          renderPanel();
          return;
        }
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
        if (!trial) clearChessGame();
        callbacks.onNewGame();
      }),
  );

  const copyPgn = (): void => {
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
  };
  /** Fichier .pgn créé dans le navigateur (aucun envoi). */
  const downloadPgn = (): void => {
    const pgn = store.getState().game.pgn;
    const day = new Date().toISOString().slice(0, 10);
    const url = URL.createObjectURL(new Blob([`${pgn}\n`], { type: 'application/x-chess-pgn' }));
    const a = h('a', { href: url, download: `partie-echecs-${day}.pgn` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  btnPgn.addEventListener('click', copyPgn);
  btnPgnEnd.addEventListener('click', copyPgn);
  btnPgnFile.addEventListener('click', downloadPgn);
  btnPgnEndFile.addEventListener('click', downloadPgn);

  // Toujours accessible, même pendant la réflexion du moteur.
  btnHome.addEventListener('click', () => ctx.navigate('/'));

  rotate.addEventListener('change', () => {
    settings.rotateBoard = rotate.checked;
    saveChessSettings(settings);
    view.setOrientation(orientationFor(store.getState().game));
  });
  steep.addEventListener('change', () => {
    settings.steepView = steep.checked;
    saveChessSettings(settings);
    view.setSteepView(steep.checked);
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
      if (online) {
        if (game.status === 'playing') {
          busy = true;
          const ok = await confirmDialog({
            title: 'Quitter la salle ?',
            message:
              'Tu quittes la partie en ligne : ta place sera libérée et la partie interrompue.',
            confirmLabel: 'Quitter la salle',
            danger: true,
          });
          busy = false;
          if (!ok) return false;
        }
        online.session.leave();
        return true;
      }
      if (trial || game.status !== 'playing' || game.moves.length === 0) return true;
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
      if (provisional) clearTimeout(provisional.timer);
      if (provisional) clearTimeout(provisional.timer);
      requestId++;
      // Arrête le Worker : plus aucun message UCI après la destruction.
      player?.dispose();
      onlineEngine?.dispose();
      player = null;
      unsubscribe();
      offSession?.();
      offOffers?.();
      banner?.dispose();
      players?.dispose();
      chat?.dispose();
      offVoices();
      offMotif();
      timers?.dispose();
      alerts?.dispose();
      end?.dispose();
      live?.dispose();
      liveOut?.dispose();
      offLive?.();
      offLiveRoom?.();
      motionQuery.removeEventListener('change', onMotionChange);
      layout.dispose();
      offClear();
      view.dispose();
      replace(root);
    },
  };
}

import {
  COLORS,
  COLOR_LETTERS,
  COLOR_NAMES_FR,
  START_SQUARE,
  chooseAiMove,
  createLudoGame,
  finishedCount,
  legalMoves,
  playerOf,
  restoreLudoGame,
  type LudoColor,
  type LudoGameState,
  type LudoMove,
  type SeatConfig,
  type TokenPosition,
  type TokenRef,
} from '@jeux/ludo-core';
import { playerCountHelp, presentColors } from './help';
import { announce, prefersReducedMotion } from '../a11y/live';
import { ludoLook } from '../cosmetics/looks';
import { benchActive } from '../cosmetics/store';
import { clearLudoGame, loadLudoGame, saveLudoGame } from '../persist/ludo-save';
import { readJson, writeJson } from '../persist/storage';
import { errorScreen, type Screen, type ScreenContext, type ScreenFactory } from '../router';
import { RendererUnavailableError } from '../scene/renderer';
import { confirmDialog } from '../ui/dialogs';
import { h, replace } from '../ui/dom';
import { gameLayout } from '../ui/game-layout';
import { toast } from '../ui/toast';
import { lobbyScreen, onlineBanner } from '../net/lobby';
import { joinRoomFlow } from '../net/join';
import { OnlineSession, describeOnlineError } from '../net/session';
import { LUDO_COLORS, LUDO_COLORS_ACTIVE } from './board-texture';
import { describeEvent } from './describe';
import { createLudoStore, secureDie } from './ludo-store';
import { dieButtonColor, loadFastAnimations, ludoTimings, saveFastAnimations } from './timing';
import { LudoView } from './view3d';

/** Écran /ludo : configuration puis partie locale (humains sur cet appareil + IA). */
export const ludoScreen: ScreenFactory = (root, ctx) => {
  let active: Screen | null = null;
  let session: OnlineSession | null = null;
  const show = (build: () => Screen): void => {
    active?.unmount();
    active = null;
    active = build();
  };
  const startGame = (game: LudoGameState, online?: OnlineContext): void =>
    show(() => gameScreen(root, ctx, game, startSetup, online));
  const startSetup = (): void =>
    show(() =>
      setupScreen(root, startGame, {
        create: (options) => void createRoom(options),
        join: (code) => ctx.navigate(`/ludo/room/${code}`),
      }),
    );

  // --- En ligne (étape E)
  const leaveRoom = (): void => {
    session?.leave();
    session = null;
    ctx.navigate('/ludo');
  };
  const enterRoom = (s: OnlineSession): void => {
    session = s;
    history.replaceState(null, '', `/ludo/room/${s.code}`);
    let started = false;
    const startOnline = (): void => {
      const game = s.state ? restoreLudoGame(s.state) : null;
      const color = s.mySeat as LudoColor | null;
      if (started || !game || !color || !COLORS.includes(color)) return;
      started = true;
      startGame(game, { session: s, color, onLeave: leaveRoom });
    };
    if (s.room?.started && s.state) startOnline();
    else {
      show(() =>
        lobbyScreen(root, s, {
          title: 'Ludo en ligne',
          onStarted: startOnline,
          onLeave: leaveRoom,
        }),
      );
    }
  };
  const createRoom = async (options: OnlineLudoOptions): Promise<void> => {
    replace(
      root,
      h(
        'div',
        { class: 'loader', role: 'status' },
        h('div', { class: 'loader-bar' }),
        'Création de la salle…',
      ),
    );
    try {
      enterRoom(await OnlineSession.create('ludo', { type: 'create_room', game: 'ludo', options }));
    } catch (err) {
      startSetup();
      toast(describeOnlineError(err), 6000);
    }
  };

  const roomCode = ctx.route['code'];
  if (roomCode) {
    joinRoomFlow({
      root,
      game: 'ludo',
      code: roomCode.toUpperCase(),
      show,
      loading: (text) => {
        replace(
          root,
          h('div', { class: 'loader', role: 'status' }, h('div', { class: 'loader-bar' }), text),
        );
        return { unmount: () => replace(root) };
      },
      enter: enterRoom,
    });
  } else if (ctx.params.get('resume') === '1') {
    const saved = loadLudoGame();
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
      active?.unmount();
      // Navigation hors de la salle : déconnexion sans libérer le siège (gardé 3 min).
      session?.dispose();
      session = null;
    },
    canLeave: () => active?.canLeave?.() ?? Promise.resolve(true),
    leave: () => active?.leave?.() ?? Promise.resolve(),
  };
};

type AiTakeover = 30 | 60 | 120 | 'never';

interface OnlineLudoOptions {
  playerCount: 2 | 3 | 4;
  humans: number;
  aiLevel: 'easy' | 'normal';
  fullRanking: boolean;
  aiTakeover: AiTakeover;
}

const AI_TAKEOVER_CHOICES: readonly { value: AiTakeover; label: string }[] = [
  { value: 30, label: 'Après 30 s' },
  { value: 60, label: 'Après 1 min' },
  { value: 120, label: 'Après 2 min' },
  { value: 'never', label: 'Jamais' },
];

interface OnlineContext {
  session: OnlineSession;
  color: LudoColor;
  onLeave(): void;
}

// ---------------------------------------------------------------------------
// Configuration

type SeatChoice = 'human' | 'ai-easy' | 'ai-normal';

interface LudoSetupSettings {
  playerCount: 2 | 3 | 4;
  seats: Record<LudoColor, SeatChoice>;
  /** Bonus : jouer jusqu'au classement complet. */
  fullRanking: boolean;
  online: boolean;
  humans: number;
  aiLevel: 'easy' | 'normal';
}

const SETTINGS_KEY = 'settings:ludo';
const DEFAULT_SETUP: LudoSetupSettings = {
  playerCount: 2,
  seats: { red: 'human', green: 'ai-normal', yellow: 'ai-normal', blue: 'ai-normal' },
  fullRanking: false,
  online: false,
  humans: 2,
  aiLevel: 'normal',
};

function loadSetup(): LudoSetupSettings {
  const raw = readJson(SETTINGS_KEY) as Partial<LudoSetupSettings> | null;
  const count = raw?.playerCount;
  const seats = { ...DEFAULT_SETUP.seats };
  for (const c of COLORS) {
    const v = raw?.seats?.[c];
    if (v === 'human' || v === 'ai-easy' || v === 'ai-normal') seats[c] = v;
  }
  return {
    playerCount: count === 3 || count === 4 ? count : 2,
    seats,
    fullRanking: raw?.fullRanking === true,
    online: raw?.online === true,
    humans: typeof raw?.humans === 'number' && raw.humans >= 1 && raw.humans <= 4 ? raw.humans : 2,
    aiLevel: raw?.aiLevel === 'easy' ? 'easy' : 'normal',
  };
}

function setupScreen(
  root: HTMLElement,
  onStart: (game: LudoGameState) => void,
  online: { create(options: OnlineLudoOptions): void; join(code: string): void },
): Screen {
  const settings = loadSetup();
  const saved = loadLudoGame();
  const modeLocal = h('input', {
    type: 'radio',
    name: 'ludo-mode',
    value: 'local',
    checked: !settings.online,
  });
  const modeOnline = h('input', {
    type: 'radio',
    name: 'ludo-mode',
    value: 'online',
    checked: settings.online,
  });
  const fullRanking = h('input', { type: 'checkbox', checked: settings.fullRanking });
  const fastInput = h('input', { type: 'checkbox', checked: loadFastAnimations() });
  fastInput.addEventListener('change', () => saveFastAnimations(fastInput.checked));
  const humansSelect = h('select', { class: 'select', 'aria-label': 'Nombre de joueurs humains' });
  const aiLevelSelect = h(
    'select',
    { class: 'select', 'aria-label': 'Niveau de l’ordinateur' },
    h('option', { value: 'normal' }, 'Ordinateur — normal'),
    h('option', { value: 'easy' }, 'Ordinateur — facile'),
  );
  aiLevelSelect.value = settings.aiLevel;
  // Joueur inactif à son tour : l'ordinateur joue pour lui après ce délai (il reprend la main à
  // son retour). « Jamais » : on attend, et un absent depuis 2 min peut être confié à l'ordinateur.
  const takeoverSelect = h(
    'select',
    { class: 'select', 'aria-label': 'Joueur inactif : l’ordinateur joue pour lui' },
    ...AI_TAKEOVER_CHOICES.map((c) => h('option', { value: String(c.value) }, c.label)),
  );
  takeoverSelect.value = '60';
  const readTakeover = (): AiTakeover =>
    AI_TAKEOVER_CHOICES.find((c) => String(c.value) === takeoverSelect.value)?.value ?? 60;
  const codeInput = h('input', {
    class: 'code-input',
    type: 'text',
    autocomplete: 'off',
    maxlength: 6,
    'aria-label': 'Code de la salle',
    placeholder: 'CODE',
  });

  const countInputs = ([2, 3, 4] as const).map((n) =>
    h('input', {
      type: 'radio',
      name: 'count',
      value: String(n),
      checked: settings.playerCount === n,
    }),
  );
  const seatSelects = new Map<LudoColor, HTMLSelectElement>();
  const seatRows = new Map<LudoColor, HTMLElement>();
  for (const c of COLORS) {
    const select = h(
      'select',
      { class: 'select', 'aria-label': `Joueur ${COLOR_NAMES_FR[c]}` },
      h('option', { value: 'human' }, 'Humain (cet appareil)'),
      h('option', { value: 'ai-normal' }, 'Ordinateur — normal'),
      h('option', { value: 'ai-easy' }, 'Ordinateur — facile'),
    );
    select.value = settings.seats[c];
    seatSelects.set(c, select);
    seatRows.set(
      c,
      h(
        'label',
        { class: 'seat-row' },
        h(
          'span',
          { class: `token-chip`, style: `background:${LUDO_COLORS[c]}`, 'aria-hidden': 'true' },
          COLOR_LETTERS[c],
        ),
        h('span', { class: 'seat-name' }, COLOR_NAMES_FR[c]),
        select,
      ),
    );
  }

  const read = (): LudoSetupSettings => {
    const count = Number(countInputs.find((i) => i.checked)?.value ?? 2) as 2 | 3 | 4;
    const seats = { ...DEFAULT_SETUP.seats };
    for (const c of COLORS) seats[c] = (seatSelects.get(c)?.value ?? 'human') as SeatChoice;
    return {
      playerCount: count,
      seats,
      fullRanking: fullRanking.checked,
      online: modeOnline.checked,
      humans: Math.min(count, Number(humansSelect.value) || 2),
      aiLevel: aiLevelSelect.value === 'easy' ? 'easy' : 'normal',
    };
  };
  // Partie locale sauvegardée : proposée seulement pour jouer sur cet appareil (pas en ligne).
  const resumeBox = saved
    ? h(
        'div',
        { class: 'resume', style: 'margin-bottom:16px' },
        h(
          'div',
          {},
          h('strong', {}, 'Partie en cours sur cet appareil'),
          h(
            'div',
            { class: 'muted' },
            `${saved.playerCount} joueurs — au tour de ${COLOR_NAMES_FR[saved.currentPlayer]}.`,
          ),
        ),
        h(
          'button',
          { class: 'btn btn-primary', type: 'button', onclick: () => onStart(saved) },
          'Reprendre',
        ),
      )
    : null;
  const localBox = h('div', {});
  const onlineBox = h('div', {});
  const refresh = (): void => {
    const s = read();
    const present = presentColors(s.playerCount);
    for (const c of COLORS) {
      const row = seatRows.get(c);
      if (row) row.hidden = !present.includes(c); // une couleur absente n'apparaît pas
    }
    // Humains en ligne : 1 (seul contre l'IA du serveur, partie arbitrée, G6) au nombre de places.
    const wanted = Math.min(Math.max(1, s.humans), s.playerCount);
    replace(
      humansSelect,
      h('option', { value: '1' }, 'Seul contre l’ordinateur (partie arbitrée : Jetons et succès)'),
      ...Array.from({ length: s.playerCount - 1 }, (_, i) =>
        h('option', { value: String(i + 2) }, `${i + 2} humains`),
      ),
    );
    humansSelect.value = String(wanted);
    localBox.hidden = s.online;
    if (resumeBox) resumeBox.hidden = s.online;
    onlineBox.hidden = !s.online;
    fullRankingNote.textContent = s.fullRanking
      ? 'La partie continue jusqu’à ce qu’il ne reste qu’un joueur.'
      : 'La partie s’arrête dès qu’un joueur a rentré ses 4 pions.';
    writeJson(SETTINGS_KEY, { ...s, humans: wanted });
  };
  const fullRankingNote = h('span', { class: 'muted' });
  for (const i of [...countInputs, modeLocal, modeOnline, fullRanking])
    i.addEventListener('change', refresh);
  for (const sel of [...seatSelects.values(), humansSelect, aiLevelSelect])
    sel.addEventListener('change', refresh);
  const joinRoom = (): void => {
    const code = codeInput.value.trim().toUpperCase();
    if (!/^[A-Z2-9]{6}$/.test(code)) {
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

  const start = async (): Promise<void> => {
    if (saved) {
      const ok = await confirmDialog({
        title: 'Nouvelle partie ?',
        message: 'La partie de Ludo sauvegardée sur cet appareil sera effacée.',
        confirmLabel: 'Effacer et commencer',
        danger: true,
      });
      if (!ok) return;
    }
    clearLudoGame();
    const s = read();
    const seats: SeatConfig[] = presentColors(s.playerCount).map((color) => {
      const choice = s.seats[color];
      return choice === 'human'
        ? { color, type: 'human' }
        : { color, type: 'ai', aiLevel: choice === 'ai-easy' ? 'easy' : 'normal' };
    });
    onStart(
      createLudoGame({
        id: typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : String(Date.now()),
        playerCount: s.playerCount,
        seats,
        fullRanking: s.fullRanking,
      }),
    );
  };

  replace(
    localBox,
    h(
      'fieldset',
      {},
      h('legend', {}, 'Qui joue chaque couleur ?'),
      ...COLORS.map((c) => seatRows.get(c) ?? null),
    ),
    h(
      'button',
      { class: 'btn btn-primary', type: 'button', onclick: () => void start() },
      'Commencer la partie',
    ),
  );
  replace(
    onlineBox,
    h(
      'p',
      { class: 'muted', style: 'margin-top:0' },
      'Crée la salle, puis envoie le lien à tes amis : chacun l’ouvre sur son téléphone ou son ordinateur et prend une place. Les places sans joueur sont tenues par l’ordinateur.',
    ),
    h(
      'label',
      { class: 'seat-row' },
      h('span', {}, ''),
      h('span', {}, 'Joueurs humains'),
      humansSelect,
    ),
    h(
      'label',
      { class: 'seat-row' },
      h('span', {}, ''),
      h('span', {}, 'Places libres'),
      aiLevelSelect,
    ),
    h(
      'label',
      { class: 'seat-row' },
      h('span', {}, ''),
      h('span', {}, 'Joueur absent à son tour : l’ordinateur joue pour lui'),
      takeoverSelect,
    ),
    h(
      'button',
      {
        class: 'btn btn-primary',
        type: 'button',
        style: 'margin-top:12px',
        onclick: () => {
          const s = read();
          online.create({
            playerCount: s.playerCount,
            humans: Math.min(s.humans, s.playerCount),
            aiLevel: s.aiLevel,
            fullRanking: s.fullRanking,
            aiTakeover: readTakeover(),
          });
        },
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

  replace(
    root,
    h(
      'div',
      { class: 'page' },
      h(
        'div',
        { class: 'page-header' },
        h('a', { class: 'btn', href: '/', 'data-link': true }, '← Accueil'),
        h('h1', {}, 'Ludo'),
      ),
      resumeBox,
      h(
        'div',
        { class: 'panel-box' },
        h(
          'fieldset',
          {},
          h('legend', {}, 'Nombre de joueurs'),
          h(
            'div',
            { class: 'btn-row' },
            ...countInputs.map((input, i) =>
              h('label', { class: 'check' }, input, `${i + 2} joueurs`),
            ),
          ),
          h('p', { class: 'muted', style: 'margin:4px 0 0' }, playerCountHelp()),
        ),
        h(
          'fieldset',
          {},
          h('legend', {}, 'Où jouer ?'),
          h('label', { class: 'check' }, modeLocal, 'Sur cet appareil (humains et ordinateur)'),
          h('label', { class: 'check' }, modeOnline, 'En ligne'),
        ),
        h(
          'fieldset',
          {},
          h('legend', {}, 'Fin de partie'),
          h('label', { class: 'check' }, fullRanking, 'Jouer jusqu’au classement complet'),
          fullRankingNote,
        ),
        h(
          'fieldset',
          {},
          h('legend', {}, 'Rythme'),
          h('label', { class: 'check' }, fastInput, 'Animations rapides'),
          h('span', { class: 'muted' }, 'Dé, déplacements et tours de l’ordinateur plus courts.'),
        ),
        localBox,
        onlineBox,
      ),
    ),
  );
  refresh();
  return { unmount: () => replace(root) };
}

// ---------------------------------------------------------------------------
// Partie

function gameScreen(
  root: HTMLElement,
  ctx: ScreenContext,
  initial: LudoGameState,
  onNewGame: () => void,
  online?: OnlineContext,
): Screen {
  const store = createLudoStore(initial);
  // Humains sur cet appareil (hotseat) ; en ligne, seul ce joueur agit ici.
  const humans = online
    ? [online.color]
    : initial.players.filter((p) => p.type === 'human').map((p) => p.color);
  const banner = online ? onlineBanner(online.session) : null;

  // --- Structure
  const stage = h('div', { class: 'stage' });
  const turnPill = h('div', { class: 'turn-pill' });

  const handoff = h('div', { class: 'result', hidden: true });
  const resultBox = h('div', { class: 'result', role: 'status', hidden: true });
  // Le dé : un bouton rond posé près de l'écurie du joueur qui doit lancer (clavier compris).
  const btnRoll = h(
    'button',
    { class: 'die-fab', type: 'button', hidden: true, 'aria-label': 'Lancer le dé' },
    h(
      'span',
      { class: 'die-face', 'aria-hidden': 'true' },
      ...Array.from({ length: 5 }, () => h('span', { class: 'pip' })),
    ),
  ) as HTMLButtonElement;
  const moveList = h('div', { class: 'move-list', role: 'group', 'aria-label': 'Pions jouables' });
  const fast = h('input', { type: 'checkbox', checked: loadFastAnimations() });
  const scores = h('ul', { class: 'scores', 'aria-label': 'Pions arrivés' });
  const history = h('ol', { class: 'event-log', 'aria-label': 'Derniers événements' });
  // Recentrer la caméra : utile seulement après un geste (deux doigts, molette, clic droit).
  const btnView = h(
    'button',
    { class: 'btn', type: 'button', hidden: true, 'aria-label': 'Recentrer la caméra' },
    '⟲ Recentrer',
  );
  const btnNew = h('button', { class: 'btn', type: 'button' }, 'Nouvelle partie');
  const btnHome = h('button', { class: 'btn', type: 'button' }, 'Quitter');
  // En ligne : « Abandonner » retire le joueur du classement ; « Quitter » laisse l'ordinateur
  // continuer à sa place.
  const btnResign = online
    ? h('button', { class: 'btn btn-danger', type: 'button' }, 'Abandonner')
    : null;

  // En ligne avec un seul humain : partie arbitrée contre l'IA du serveur (G6), pas « en ligne ».
  // On compte les places humaines de la salle, pas les pions : un joueur momentanément joué
  // par l'ordinateur (absent, inactif) reste un joueur humain.
  const arbitrated =
    online !== undefined && online.session.seats.filter((s) => s.kind === 'human').length <= 1;
  if (arbitrated) document.title = 'Ludo contre l’IA — Salle de jeux 3D';
  // Fin de partie : le classement flotte sur le plateau avec la suite logique.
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
    h('button', { class: 'btn', type: 'button', onclick: () => btnHome.click() }, 'Quitter'),
  );

  const layout = gameLayout({
    title: arbitrated
      ? `Ludo — contre l’IA, ${initial.playerCount} joueurs`
      : online
        ? `Ludo en ligne — ${initial.playerCount} joueurs`
        : `Ludo — ${initial.playerCount} joueurs`,
    subtitle: online
      ? h(
          'p',
          { class: 'muted', style: 'margin:0' },
          arbitrated
            ? `Partie arbitrée. Tu joues ${COLOR_NAMES_FR[online.color]}.`
            : `Salle ${online.session.code}. Tu joues ${COLOR_NAMES_FR[online.color]}.`,
        )
      : null,
    stage,
    status: turnPill,
    overlay: [btnRoll],
    float: [banner?.element ?? null, handoff, resultBox, moveList],
    recenter: btnView,
    actions: [online ? btnResign : btnNew],
    sections: [
      h('div', {}, h('p', { class: 'section-title' }, 'Pions arrivés'), scores),
      h('details', { open: true }, h('summary', {}, 'Journal'), history),
      h(
        'details',
        {},
        h('summary', {}, 'Options'),
        h('label', { class: 'check' }, fast, 'Animations rapides'),
      ),
    ],
    home: btnHome,
  });
  replace(root, layout.element);

  // --- Vue 3D
  let view: LudoView;
  try {
    const present = initial.players.map((p) => p.color);
    const others: Partial<Record<LudoColor, string | undefined>> = {};
    for (const seat of online?.session.seats ?? []) {
      if (present.includes(seat.seat as LudoColor)) {
        others[seat.seat as LudoColor] = seat.cosmetics?.ludoTokens;
      }
    }
    view = new LudoView(stage, initial, {
      present,
      reducedMotion: prefersReducedMotion(),
      look: ludoLook(humans, present, others),
    });
    if (benchActive()) view.startFxBench();
    view.setTimings(ludoTimings(fast.checked));
  } catch (err) {
    if (!(err instanceof RendererUnavailableError)) console.error(err);
    return errorScreen(
      root,
      'La 3D n’a pas pu démarrer',
      'Ton navigateur ou ta carte graphique ne permet pas d’afficher WebGL. Mets ton navigateur à jour, ou active l’accélération matérielle, puis réessaie.',
    );
  }

  // --- État d'UI
  let disposed = false;
  let busy = false; // dialogue ouvert
  let aiTimer: number | undefined;
  /** Hotseat à plusieurs humains : couleur qui doit confirmer avoir pris l'appareil. */
  let handoffPending: LudoColor | null = null;
  let lastHuman: LudoColor | null = null;
  const log: string[] = [];
  /** État affiché dans le panneau (rattrape l'état réel à la fin de chaque animation). */
  let shown = initial;
  /** Un lancer est en cours d'animation : le résultat est masqué. */
  let rolling = false;
  /** Durées en cours : normales, ou réduites par « Animations rapides ». */
  const timings = (): ReturnType<typeof ludoTimings> => ludoTimings(fast.checked);

  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const onMotionChange = (): void => view.setReducedMotion(prefersReducedMotion());
  motionQuery.addEventListener('change', onMotionChange);

  const game = (): LudoGameState => store.getState().game;
  const isHumanTurn = (g: LudoGameState): boolean =>
    online ? g.currentPlayer === online.color : playerOf(g, g.currentPlayer)?.type === 'human';
  /** L'humain dont c'est le tour peut-il agir maintenant ? */
  const humanCanAct = (): boolean => {
    const g = game();
    return (
      !disposed &&
      !busy &&
      !view.busy &&
      handoffPending === null &&
      g.phase !== 'game-over' &&
      isHumanTurn(g)
    );
  };

  /** Pastille : qui joue et quoi faire, en une ligne (le résultat du dé seulement une fois arrêté). */
  const statusText = (g: LudoGameState, aiTurn: boolean, canAct: boolean): string => {
    const name = COLOR_NAMES_FR[g.currentPlayer];
    if (aiTurn) return `${name} (IA) joue…`;
    const mine = humans.length === 1 && humans[0] === g.currentPlayer;
    const who = mine ? 'À toi' : `Au tour de ${name}`;
    if (rolling) return `${who} — le dé roule…`;
    if (!canAct) return who;
    if (g.phase === 'choosing-token') return `${who} — ${g.dice.value ?? ''} : choisis un pion`;
    const left = g.dice.rollsRemaining > 1 ? ` (${g.dice.rollsRemaining} essais)` : '';
    return `${who} — lance le dé${left}`;
  };

  /** Écurie près de laquelle flotte le bouton du dé (null : bouton masqué). */
  let dieColor: LudoColor | null = null;
  const placeDie = (): void => {
    const w = stage.clientWidth;
    const hgt = stage.clientHeight;
    const p = dieColor ? view.yardScreenPoint(dieColor, w > hgt ? 'x' : 'z') : null;
    if (!p) return;
    // Toujours entier à l'écran, sous la pastille et le bouton ☰ (marges en pixels CSS).
    const r = 34;
    btnRoll.style.left = `${Math.min(w - r, Math.max(r, p.x))}px`;
    btnRoll.style.top = `${Math.min(hgt - r, Math.max(r + 60, p.y))}px`;
  };
  view.onCameraChange = placeDie;

  // --- Rendu du panneau
  const render = (): void => {
    const g = shown; // état affiché : le dernier dont les animations sont terminées
    const current = g.currentPlayer;
    const player = playerOf(g, current);
    const over = g.phase === 'game-over';
    // Le joueur qui a la main (ou le gagnant) ressort : couleurs intenses, les autres atténuées.
    const highlighted = over ? g.winner : current;
    view.setActivePlayer(highlighted);
    turnPill.style.setProperty('--player', LUDO_COLORS_ACTIVE[highlighted ?? current]);
    turnPill.classList.add('player-pill');

    const canAct = humanCanAct();
    if (btnResign) {
      btnResign.disabled =
        over || (online !== undefined && (g.resigned ?? []).includes(online.color));
    }
    replace(
      turnPill,
      h('span', {
        class: 'chip',
        style: `background:${LUDO_COLORS_ACTIVE[current]}`,
        'aria-hidden': 'true',
      }),
      over ? 'Partie terminée' : statusText(g, player?.type === 'ai', canAct),
    );

    if (handoffPending) {
      replace(
        handoff,
        h('strong', {}, `C’est au tour de ${COLOR_NAMES_FR[handoffPending]}.`),
        'Passe l’appareil, puis confirme.',
        h(
          'div',
          { class: 'btn-row', style: 'margin-top:8px' },
          h(
            'button',
            { class: 'btn btn-primary', type: 'button', onclick: confirmHandoff },
            `${COLOR_NAMES_FR[handoffPending]} : j’ai pris l’appareil`,
          ),
        ),
      );
      handoff.hidden = false;
    } else {
      handoff.hidden = true;
    }

    if (over && g.winner && g.rank.length > 1) {
      replace(
        resultBox,
        h('strong', {}, `${COLOR_NAMES_FR[g.winner]} gagne !`),
        h('ol', { class: 'ranking' }, ...g.rank.map((c) => h('li', {}, COLOR_NAMES_FR[c]))),
        resultActions,
      );
      resultBox.hidden = false;
    } else if (over && g.winner) {
      replace(
        resultBox,
        h('strong', {}, `${COLOR_NAMES_FR[g.winner]} gagne !`),
        'Ses 4 pions sont arrivés.',
        resultActions,
      );
      resultBox.hidden = false;
    } else {
      resultBox.hidden = true;
    }

    // Bouton du dé : seulement quand le joueur de cet appareil peut lancer.
    dieColor = dieButtonColor(g, canAct && !rolling);
    btnRoll.hidden = dieColor === null;
    placeDie();

    // Pions jouables : boutons (clavier, lecteur d'écran) + anneaux sur le plateau.
    const moves = canAct && g.phase === 'choosing-token' ? legalMoves(g) : [];
    replace(
      moveList,
      ...moves.map((m) =>
        h(
          'button',
          { class: 'btn', type: 'button', onclick: () => choose(m.token) },
          describeMove(current, m),
        ),
      ),
    );
    view.setSelectable(moves.map((m): TokenRef => ({ color: current, token: m.token })));

    replace(
      scores,
      ...g.players.map((p) =>
        h(
          'li',
          {
            class: p.color === highlighted ? 'is-active' : '',
            style: `--player:${LUDO_COLORS_ACTIVE[p.color]}`,
            'aria-current': p.color === highlighted && !over ? 'true' : undefined,
          },
          h(
            'span',
            {
              class: 'token-chip',
              style: `background:${p.color === highlighted ? LUDO_COLORS_ACTIVE[p.color] : LUDO_COLORS[p.color]}`,
              'aria-hidden': 'true',
            },
            COLOR_LETTERS[p.color],
          ),
          `${COLOR_NAMES_FR[p.color]}${p.type === 'ai' ? ' (IA)' : ''} : ${finishedCount(g, p.color)}/4`,
        ),
      ),
    );
    replace(history, ...log.slice(-8).map((line) => h('li', {}, line)));
  };

  // --- Actions
  const roll = (): void => {
    if (!humanCanAct() || game().phase !== 'rolling') return;
    lastHuman = game().currentPlayer;
    // En ligne, le dé est tiré par le serveur.
    if (online) online.session.send({ type: 'ludo_roll' });
    else store.dispatch({ type: 'roll', value: secureDie() });
  };
  const choose = (token: number): void => {
    if (!humanCanAct() || game().phase !== 'choosing-token') return;
    if (online) online.session.send({ type: 'ludo_choose_token', token });
    else store.dispatch({ type: 'choose', token });
  };
  function confirmHandoff(): void {
    lastHuman = handoffPending;
    handoffPending = null;
    render();
  }

  /** Étape suivante, une fois les animations terminées : tour de l'IA ou passage d'appareil. */
  const step = (): void => {
    if (disposed) return;
    window.clearTimeout(aiTimer);
    const g = game();
    if (g.phase === 'game-over') {
      render();
      return;
    }
    const player = playerOf(g, g.currentPlayer);
    if (online) {
      // En ligne, l'IA et les autres joueurs sont gérés par le serveur.
    } else if (player?.type === 'ai') {
      handoffPending = null;
      aiTimer = window.setTimeout(
        () => {
          if (disposed) return;
          if (busy) {
            // Un dialogue est ouvert : l'IA attend qu'il soit fermé.
            aiTimer = window.setTimeout(step, 300);
            return;
          }
          const now = game();
          if (now.currentPlayer !== player.color || now.phase === 'game-over') return;
          if (now.phase === 'rolling') {
            store.dispatch({ type: 'roll', value: secureDie() });
          } else {
            const move = chooseAiMove(now, player.aiLevel ?? 'normal');
            if (move) store.dispatch({ type: 'choose', token: move.token });
          }
        },
        g.phase === 'rolling' ? timings().aiRollDelay : timings().aiChooseDelay,
      );
    } else if (humans.length > 1 && lastHuman !== g.currentPlayer) {
      // Plusieurs humains sur le même appareil : on évite un lancer par la mauvaise personne.
      handoffPending = g.currentPlayer;
    }
    render();
  };

  // --- Abonnement : sauvegarde, animation, annonces, puis étape suivante
  let lastAnnounced = initial.nextSeq - 1;

  const unsubscribe = store.subscribe((state, previous) => {
    if (state.lastError && state.lastError !== previous.lastError) toast('Action impossible.');
    if (state.game === previous.game) return;
    const g = state.game;
    if (!online) saveLudoGame(g); // en ligne, la partie vit sur le serveur
    view.setSelectable([]);
    view.update(g);
    const fresh = g.events.filter((e) => e.seq > lastAnnounced);
    lastAnnounced = g.nextSeq - 1;
    const lines = fresh.map(describeEvent).filter((l): l is string => l !== null);
    rolling = fresh.some((e) => e.type === 'roll');
    render(); // boutons grisés pendant l'animation, résultat masqué pendant le lancer
    void view.idle().then(() => {
      if (disposed) return;
      // Historique, annonce et panneau suivent le plateau : rien n'est révélé avant le dé.
      rolling = false;
      shown = game();
      log.push(...lines);
      if (log.length > 50) log.splice(0, log.length - 50);
      if (lines.length) announce(lines.join(' '));
      step();
    });
  });

  view.onDieClick = roll;
  view.onTokenClick = (ref) => {
    if (ref.color === game().currentPlayer) choose(ref.token);
  };

  btnRoll.addEventListener('click', roll);
  fast.addEventListener('change', () => {
    saveFastAnimations(fast.checked);
    view.setTimings(timings());
  });
  btnView.addEventListener('click', () => {
    view.recenter();
    announce('Caméra recentrée.');
  });
  view.onViewChange = (moved) => {
    btnView.hidden = !moved;
  };
  btnNew.addEventListener('click', () => {
    void (async () => {
      busy = true;
      const ok =
        game().phase === 'game-over' ||
        (await confirmDialog({
          title: 'Nouvelle partie ?',
          message: 'La partie en cours et sa sauvegarde seront effacées.',
          confirmLabel: 'Effacer et recommencer',
          danger: true,
        }));
      busy = false;
      if (!ok) return;
      clearLudoGame();
      onNewGame();
    })();
  });
  btnHome.addEventListener('click', () => ctx.navigate('/'));

  log.push(
    initial.nextSeq <= 3
      ? 'La partie commence. Rouge joue en premier.'
      : `Partie reprise. Au tour de ${COLOR_NAMES_FR[initial.currentPlayer]}.`,
  );
  announce(log[0] ?? '');
  if (!online) saveLudoGame(initial);
  const offSession = online?.session.on((e) => {
    if (e.kind === 'state') {
      const game = restoreLudoGame(e.state);
      if (game) store.dispatch({ type: 'load', game });
    } else if (e.kind === 'message' && e.message.type === 'game_over') {
      announce(e.message.summary);
    }
  });
  btnResign?.addEventListener('click', () => {
    if (!online || busy) return;
    busy = true;
    void confirmDialog({
      title: 'Abandonner ?',
      message: 'Tu te retires de la partie et du classement. Les autres joueurs continuent.',
      confirmLabel: 'Abandonner',
      danger: true,
    }).then((ok) => {
      busy = false;
      if (ok) online.session.send({ type: 'resign' });
    });
  });

  step();

  // Transition d'entrée : le plateau arrive en travelling avec un fondu.
  void view.intro();

  return {
    leave: () => view.outro(),
    async canLeave() {
      if (online) {
        if (game().phase !== 'game-over') {
          busy = true;
          const ok = await confirmDialog({
            title: 'Quitter la salle ?',
            message:
              'L’ordinateur continue la partie à ta place. Pour te retirer du classement, choisis plutôt « Abandonner ».',
            confirmLabel: 'Quitter la salle',
            danger: true,
          });
          busy = false;
          if (!ok) return false;
        }
        online.session.leave();
        return true;
      }
      if (game().phase === 'game-over') return true;
      busy = true;
      const ok = await confirmDialog({
        title: 'Quitter vers l’accueil ?',
        message:
          'Ta partie est sauvegardée sur cet appareil : tu pourras la reprendre depuis l’accueil.',
        confirmLabel: 'Quitter',
      });
      busy = false;
      return ok;
    },
    unmount() {
      disposed = true;
      window.clearTimeout(aiTimer);
      unsubscribe();
      offSession?.();
      banner?.dispose();
      layout.dispose();
      motionQuery.removeEventListener('change', onMotionChange);
      view.dispose();
      replace(root);
    },
  };
}

function place(color: LudoColor, pos: TokenPosition): string {
  if (pos === 'yard') return 'écurie';
  if (pos === 'finished') return 'arrivée';
  if ('track' in pos) return pos.track === START_SQUARE[color] ? 'départ' : `case ${pos.track}`;
  return `couloir ${pos.homeColumn + 1}`;
}

function describeMove(color: LudoColor, m: LudoMove): string {
  const label = `Pion ${COLOR_LETTERS[color]}${m.token + 1}`;
  const capture = m.captures.length > 0 ? ' — prise !' : '';
  return `${label} : ${place(color, m.from)} → ${place(color, m.to)}${capture}`;
}

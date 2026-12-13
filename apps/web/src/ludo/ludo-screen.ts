import { ludo as setupArt } from '../hub/hero-ludo';
import { inviteScreen } from '../net/invite-screen';
import {
  keepBoardClear,
  shareResultButton,
  type ResultToShare,
  type ShareOutcome,
} from '../ui/result-panel';
import { loadGuestName } from '../net/profile';
import { resumeCodeControl } from '../net/resume-code';
import { livePresenceControl, liveSender, onLiveSignal } from '../net/live-presence';
import {
  COLORS,
  COLOR_LETTERS,
  COLOR_NAMES_FR,
  chooseAiMove,
  createLudoGame,
  finishedCount,
  legalMoves,
  pathOf,
  playerOf,
  restoreLudoGame,
  type LudoColor,
  type LudoGameState,
  type SeatConfig,
} from '@jeux/ludo-core';
import { playerCountHelp, presentColors } from './help';
import { announce, prefersReducedMotion } from '../a11y/live';
import { ludoLook } from '../cosmetics/looks';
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
import { clearLudoGame, loadLudoGame, saveLudoGame } from '../persist/ludo-save';
import { readJson, writeJson } from '../persist/storage';
import { errorScreen, type Screen, type ScreenContext, type ScreenFactory } from '../router';
import { RendererUnavailableError } from '../scene/renderer';
import { confirmDialog } from '../ui/dialogs';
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
import { ludoTurnTimer } from '../net/timers';
import { joinRoomFlow } from '../net/join';
import { OnlineSession, describeOnlineError } from '../net/session';
import { LUDO_COLORS, LUDO_COLORS_ACTIVE } from './board-texture';
import { describeEvent, describeRanks } from './describe';
import { createLudoStore, secureDie } from './ludo-store';
import { appendEvents, loadLog, saveLog, type LogEntry } from './move-log';
import { describeMove, shortMove } from './move-label';
import {
  autoMoveToken,
  dieButtonColor,
  loadAutoMove,
  loadFastAnimations,
  loadFastMoves,
  loadRotateBoard,
  ludoTimings,
  saveAutoMove,
  saveFastAnimations,
  saveFastMoves,
  saveRotateBoard,
} from './timing';
import { GameEventBus, LudoEventSource } from '../game/game-events';
import { LudoView, type SelectableToken } from './view3d';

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
  const startSetup = (): void => {
    endTrial();
    show(() =>
      setupScreen(root, startGame, {
        create: (options) => void createRoom(options),
        join: (code) => ctx.navigate(`/ludo/room/${code}`),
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
    // Revanche : nouvelle partie dans la même salle, le premier joueur tourne.
    offRounds?.();
    offRounds = watchRounds(s, () => {
      started = false;
      startOnline();
      const color = s.mySeat as LudoColor | null;
      if (color && COLORS.includes(color)) {
        toast(`Nouvelle partie : tu joues ${COLOR_NAMES_FR[color]}.`);
      }
    });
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
      // Lot 3 : le créateur lance la partie depuis la salle d'attente.
      enterRoom(
        await OnlineSession.create('ludo', {
          type: 'create_room',
          game: 'ludo',
          options: { ...options, startMode: 'host' },
        }),
      );
    } catch (err) {
      startSetup();
      toast(describeOnlineError(err), 6000);
    }
  };

  /**
   * Lancement direct depuis l'accueil (Lot 2bis) : `?jouer=dernier` (derniers réglages),
   * `?jouer=ordi` (toi contre l'ordinateur), `?jouer=ami` (invitation : salle créée au partage).
   */
  const quickStart = async (kind: string): Promise<void> => {
    const settings = loadSetup();
    history.replaceState(null, '', '/ludo');
    if (kind === 'ami' || (kind === 'dernier' && settings.online)) {
      const count = h(
        'select',
        { class: 'select', 'aria-label': 'Nombre de joueurs' },
        ...[2, 3, 4].map((n) => h('option', { value: String(n) }, `${n} joueurs`)),
      ) as HTMLSelectElement;
      show(() =>
        inviteScreen(root, {
          game: 'ludo',
          title: 'Ludo en ligne',
          onBack: () => ctx.navigate('/'),
          advanced: h(
            'fieldset',
            {},
            h('legend', {}, 'Joueurs'),
            count,
            h(
              'p',
              { class: 'muted small' },
              'Places vides = l’ordinateur, si tu lances sans attendre.',
            ),
          ),
          create: async () => {
            const n = Number(count.value) as 2 | 3 | 4;
            try {
              const s = await OnlineSession.create('ludo', {
                type: 'create_room',
                game: 'ludo',
                options: {
                  playerCount: n,
                  humans: n,
                  aiLevel: settings.aiLevel,
                  fullRanking: false,
                  aiTakeover: 60,
                  turnTimer: 'none',
                  startMode: 'host',
                },
              });
              return { link: `${location.origin}/ludo/room/${s.code}`, enter: () => enterRoom(s) };
            } catch (err) {
              toast(describeOnlineError(err), 6000);
              return null;
            }
          },
        }),
      );
      return;
    }
    if (loadLudoGame()) {
      const ok = await confirmDialog({
        title: 'Nouvelle partie ?',
        message: 'Une partie de Ludo est sauvegardée sur cet appareil : elle sera effacée.',
        confirmLabel: 'Effacer et commencer',
        cancelLabel: 'Reprendre ma partie',
        danger: true,
      });
      if (disposed) return;
      if (!ok) {
        const saved = loadLudoGame();
        if (saved) startGame(saved);
        else startSetup();
        return;
      }
    }
    clearLudoGame();
    const vsComputer: LudoSetupSettings['seats'] = {
      red: 'human',
      green: 'ai-normal',
      yellow: settings.aiLevel === 'easy' ? 'ai-easy' : 'ai-normal',
      blue: 'ai-normal',
    };
    startGame(
      localLudoGameFrom(
        kind === 'ordi' ? { playerCount: 2, seats: vsComputer, fullRanking: false } : settings,
      ),
    );
  };

  const roomCode = ctx.route['code'];
  const essai = ctx.params.get('essai');
  let disposed = false;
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
  } else if (essai) {
    // Essai d'un objet de la boutique (Lot 1.3) : toi contre l'ordinateur, jamais enregistré.
    replace(
      root,
      h(
        'div',
        { class: 'loader', role: 'status' },
        h('div', { class: 'loader-bar' }),
        'Préparation de l’essai…',
      ),
    );
    void loadCosmetics().then(() => {
      if (disposed) return;
      const item = startTrial(essai);
      if (!item || trialGame(item) !== 'ludo') {
        startSetup();
        toast('Cet objet ne s’essaie pas au Ludo.');
        return;
      }
      const [me = 'red', other = 'yellow'] = presentColors(2);
      startGame(
        createLudoGame({
          id: typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : String(Date.now()),
          playerCount: 2,
          seats: [
            { color: me, type: 'human' },
            { color: other, type: 'ai', aiLevel: 'easy' },
          ],
        }),
      );
    });
  } else if (ctx.params.get('jouer')) {
    void quickStart(ctx.params.get('jouer') ?? '');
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
      disposed = true;
      active?.unmount();
      endTrial();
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
  turnTimer: TurnTimer;
}

type TurnTimer = 'none' | 15 | 30 | 60;
const TURN_TIMER_CHOICES: readonly { value: TurnTimer; label: string }[] = [
  { value: 'none', label: 'Aucun' },
  { value: 15, label: '15 s' },
  { value: 30, label: '30 s' },
  { value: 60, label: '60 s' },
];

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

/** Partie locale à partir des réglages (configuration, ou lancement direct, Lot 2bis). */
function localLudoGameFrom(
  s: Pick<LudoSetupSettings, 'playerCount' | 'seats' | 'fullRanking'>,
): LudoGameState {
  const seats: SeatConfig[] = presentColors(s.playerCount).map((color) => {
    const choice = s.seats[color];
    return choice === 'human'
      ? { color, type: 'human' }
      : { color, type: 'ai', aiLevel: choice === 'ai-easy' ? 'easy' : 'normal' };
  });
  return createLudoGame({
    id: typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : String(Date.now()),
    playerCount: s.playerCount,
    seats,
    fullRanking: s.fullRanking,
  });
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
  const fastMovesInput = h('input', { type: 'checkbox', checked: loadFastMoves() });
  fastMovesInput.addEventListener('change', () => saveFastMoves(fastMovesInput.checked));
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
  // Lot 3 : minuteur de tour tenu par le serveur ; à zéro, il lance le dé ou joue pour le joueur.
  const timerSelect = h(
    'select',
    { class: 'select', 'aria-label': 'Minuteur de tour' },
    ...TURN_TIMER_CHOICES.map((c) => h('option', { value: String(c.value) }, c.label)),
  );
  timerSelect.value = 'none';
  const readTimer = (): TurnTimer =>
    TURN_TIMER_CHOICES.find((c) => String(c.value) === timerSelect.value)?.value ?? 'none';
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
  const modeHint = h('p', {class:'mode-hint', role:'status'});
  const refresh = (): void => {
    const s = read();
    modeHint.textContent = s.online
      ? 'Partie arbitrée · Gains possibles avec un compte'
      : 'Partie locale · Sans gains';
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
    onStart(localLudoGameFrom(read()));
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
      'label',
      { class: 'seat-row' },
      h('span', {}, ''),
      h('span', {}, 'Minuteur de tour'),
      timerSelect,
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
            turnTimer: readTimer(),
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
      { class: 'page setup-page ludo-setup' },
      h(
        'div',
        { class: 'page-header' },
        h('a', { class: 'btn', href: '/', 'data-link': true }, '← Accueil'),
        h('h1', {}, 'Ludo'),
        h('img', {class:'setup-art',alt:'',src:setupArt}),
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
            { class: 'segmented' },
            ...countInputs.map((input, i) =>
              h('label', { class: 'check' }, input, `${i + 2} joueurs`),
            ),
          ),
        ),
        h('p', { class: 'muted', style: 'margin:-4px 0 12px' }, playerCountHelp()),
        h(
          'fieldset',
          {},
          h('legend', {}, 'Où jouer ?'),
          h(
            'div',
            { class: 'segmented' },
            h(
              'label',
              { class: 'check', title: 'Humains et ordinateur, sur cet appareil' },
              modeLocal,
              'Sur cet appareil',
            ),
            h('label', { class: 'check' }, modeOnline, 'En ligne'),
          ),
        ),
        modeHint,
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
          h('label', { class: 'check' }, fastMovesInput, 'Déplacements rapides'),
          h('span', { class: 'muted' }, 'Un pion arrive en moins d’une demi-seconde.'),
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

/** Coup unique joué tout seul : le temps de voir quel pion part (« Animations rapides » : moins). */
const AUTO_MOVE_MS = 400;
const AUTO_MOVE_FAST_MS = 150;

function gameScreen(
  root: HTMLElement,
  ctx: ScreenContext,
  initial: LudoGameState,
  onNewGame: () => void,
  online?: OnlineContext,
): Screen {
  const store = createLudoStore(initial);
  /** Partie d'essai d'un objet de la boutique : rien n'est enregistré (Lot 1.3). */
  const trial = online ? null : trialItem();
  // Humains sur cet appareil (hotseat) ; en ligne, seul ce joueur agit ici.
  const humans = online
    ? [online.color]
    : initial.players.filter((p) => p.type === 'human').map((p) => p.color);
  const banner = online ? onlineBanner(online.session) : null;
  // Chat de salle (lot 4) : tiroir fermé par défaut, bulles près des avatars.
  const chat = online ? chatUi(online.session) : null;
  const players = online ? playersPanel(online.session, chat) : null;
  // Lot 2b : code de reprise, pour l'invité seulement.
  const resumeCtl = online ? resumeCodeControl(online.session) : null;
  const alerts = online ? turnAlert(online.session) : null;
  const end = online ? endPanel(online.session) : null;
  const timers = online ? ludoTurnTimer(online.session) : null;
  // Présence vivante (lot 3) : coupée par défaut, active si tous les joueurs l'acceptent.
  const live = online ? livePresenceControl(online.session, 'ludo') : null;
  const liveOut = online ? liveSender(online.session) : null;

  // --- Structure
  const stage = h('div', { class: 'stage' });
  const turnPill = h('div', { class: 'turn-pill lg' });

  const handoff = h('div', { class: 'result', hidden: true });
  const resultBox = h('div', { class: 'result', role: 'status', hidden: true });
  // Présence vivante : main d'un autre joueur qui secoue le dé, près de son écurie.
  const hand = h('span', { class: 'live-hand' });
  // Poing dessiné (aucun glyphe dépendant des polices), à la couleur du joueur.
  hand.innerHTML =
    '<svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">' +
    '<g fill="currentColor" stroke="#2b2118" stroke-width="1.5" stroke-linejoin="round">' +
    '<rect x="5" y="8" width="6" height="11" rx="3"/><rect x="10.5" y="6" width="6" height="12" rx="3"/>' +
    '<rect x="16" y="6" width="6" height="12" rx="3"/><rect x="21.5" y="8" width="5.5" height="11" rx="2.75"/>' +
    '<path d="M5 15h22v6a8 8 0 0 1-8 8h-5a9 9 0 0 1-9-9z"/>' +
    '<path d="M4.5 17.5c4-1.5 8-.5 10.5 2.5" fill="none"/></g></svg>';
  const liveShake = h(
    'div',
    { class: 'live-shake', hidden: true, 'aria-hidden': 'true' },
    hand,
    h(
      'span',
      { class: 'die-face' },
      ...Array.from({ length: 5 }, () => h('span', { class: 'pip' })),
    ),
  );
  let shakeTimer: ReturnType<typeof setTimeout> | null = null;
  // Le dé : un bouton rond posé près de l'écurie du joueur qui doit lancer (clavier compris).
  const btnRoll = h(
    'button',
    { class: 'die-fab lg', type: 'button', hidden: true, 'aria-label': 'Lancer le dé' },
    h(
      'span',
      { class: 'die-face', 'aria-hidden': 'true' },
      ...Array.from({ length: 5 }, () => h('span', { class: 'pip' })),
    ),
    h('span', { class: 'die-label', 'aria-hidden': 'true' }, 'Lancer le dé'),
  ) as HTMLButtonElement;
  // Téléphone (Lot 2a) : le dé devient un large bouton en bas, sous le pouce, au lieu de flotter
  // près de l'écurie (petite cible, qui bouge avec la caméra).
  const thumbQuery = window.matchMedia('(max-width: 700px), (pointer: coarse)');
  const applyThumb = (): void => {
    btnRoll.classList.toggle('is-thumb', thumbQuery.matches);
    if (thumbQuery.matches) {
      btnRoll.style.left = '';
      btnRoll.style.top = '';
    } else placeDie();
  };
  const moveList = h('div', { class: 'move-list', role: 'group', 'aria-label': 'Pions jouables' });
  const fast = h('input', { type: 'checkbox', checked: loadFastAnimations() });
  const fastMoves = h('input', { type: 'checkbox', checked: loadFastMoves() });
  // Partie sur cet appareil : plateau tourné vers le joueur actif (en ligne : toujours vers soi).
  const rotateInput = online ? null : h('input', { type: 'checkbox', checked: loadRotateBoard() });
  const autoMove = h('input', { type: 'checkbox', checked: loadAutoMove() });
  const scores = h('ul', { class: 'scores', 'aria-label': 'Pions arrivés' });
  const history = h('ol', { class: 'event-log', 'aria-label': 'Journal des coups' });
  const historyCount = h('span', { class: 'muted' });
  // Lot 2a : les deux derniers coups restent visibles sur le plateau (le journal complet est dans
  // le menu). Déjà dits par la région aria-live : masqués des lecteurs d'écran.
  const recentLog = h('ol', { class: 'recent-log', 'aria-hidden': 'true' });
  // En ligne : « Tu joues Vert », en grand quelques secondes à l'arrivée.
  const arrival = online
    ? h(
        'div',
        { class: 'result arrival', style: `--player:${LUDO_COLORS_ACTIVE[online.color]}` },
        h('span', { class: 'chip', 'aria-hidden': 'true' }),
        h('strong', {}, `Tu joues ${COLOR_NAMES_FR[online.color]}`),
      )
    : null;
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
    // Lot 2c : partager le résultat (seulement son propre pseudo, jamais le code de la salle).
    shareResultButton(() => ludoResultToShare()),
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
    status: players
      ? h('div', { class: 'status-stack' }, turnPill, timers?.element ?? null, players.strip)
      : turnPill,
    overlay: [btnRoll, liveShake, chat?.fab ?? null],
    float: [banner?.element ?? null, arrival, handoff, resultBox, recentLog, moveList],
    recenter: btnView,
    actions: [online ? btnResign : btnNew],
    sections: [
      players?.details ?? null,
      resumeCtl?.element ?? null,
      alerts?.control ?? null,
      live?.element ?? null,
      h('div', {}, h('p', { class: 'section-title' }, 'Pions arrivés'), scores),
      // Journal complet, replié par défaut (tous les joueurs, IA comprise ; gardé au rechargement).
      h(
        'details',
        { class: 'log-panel' },
        h('summary', {}, 'Journal des coups ', historyCount),
        h('div', { class: 'event-log-scroll' }, history),
      ),
      h(
        'details',
        {},
        h('summary', {}, 'Repères'),
        h(
          'ul',
          { class: 'legend' },
          h(
            'li',
            {},
            h('span', { class: 'legend-icon', 'aria-hidden': 'true' }, '★'),
            'Case sûre (étoile ou case de départ) : aucun pion n’y est pris.',
          ),
          h(
            'li',
            {},
            h('span', { class: 'legend-icon', 'aria-hidden': 'true' }, '×2'),
            'Plusieurs pions sur la même case.',
          ),
          h(
            'li',
            {},
            h('span', { class: 'legend-icon legend-halo', 'aria-hidden': 'true' }),
            'Pion jouable. Survole-le, ou garde le doigt dessus, pour voir où il arrivera ; lève le doigt sur le pion pour le jouer.',
          ),
        ),
      ),
      h(
        'details',
        {},
        h('summary', {}, 'Options'),
        h('label', { class: 'check' }, fast, 'Animations rapides'),
        h('label', { class: 'check' }, fastMoves, 'Déplacements rapides'),
        h('label', { class: 'check' }, autoMove, 'Un seul coup possible : le pion part tout seul'),
        rotateInput
          ? h('label', { class: 'check' }, rotateInput, 'Tourner le plateau vers le joueur actif')
          : null,
      ),
    ],
    home: btnHome,
  });
  if (chat) layout.element.append(chat.dialog);
  replace(root, layout.element);
  if (trial) layout.element.prepend(trialBanner(trial, () => ctx.navigate('/boutique')));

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
      look: ludoLook(humans, present, others, online !== undefined),
    });
    if (benchActive()) view.startFxBench();
    view.setTimings(ludoTimings(fast.checked, online !== undefined, fastMoves.checked));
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
  /** Journal des coups, gardé sur l'appareil (rechargement compris). */
  let log: LogEntry[] = appendEvents(loadLog(!!online, initial.id), initial.events, describeEvent);
  /** État affiché dans le panneau (rattrape l'état réel à la fin de chaque animation). */
  let shown = initial;
  /** Un lancer est en cours d'animation : le résultat est masqué. */
  let rolling = false;
  /** Durées en cours : normales, ou réduites par « Animations rapides » / « Déplacements rapides ». */
  const timings = (): ReturnType<typeof ludoTimings> =>
    ludoTimings(fast.checked, online !== undefined, fastMoves.checked);
  /** Coup unique joué automatiquement : une seule fois par état (numéro du prochain événement). */
  let autoKey = -1;
  let autoTimer: number | undefined;
  /** Couleur vers laquelle le plateau est tourné. */
  let facing: LudoColor | null | undefined = undefined;
  /** Dernier humain de cet appareil qui a eu la main (le plateau reste vers lui pendant l'IA). */
  let lastFacedHuman: LudoColor | null = humans[0] ?? null;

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
    if (thumbQuery.matches) return; // bouton du pouce : position fixée par le CSS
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
  thumbQuery.addEventListener('change', applyThumb);
  applyThumb();

  /** Plateau tourné vers soi (en ligne), vers le joueur actif humain (option locale), ou d'origine. */
  const orient = (animate: boolean): void => {
    const g = shown;
    let target: LudoColor | null;
    if (online) target = online.color;
    else if (!rotateInput?.checked) target = null;
    else {
      if (humans.includes(g.currentPlayer)) lastFacedHuman = g.currentPlayer;
      target = lastFacedHuman;
    }
    if (target === facing) return;
    facing = target;
    void view.setOrientation(target, animate && !prefersReducedMotion()).then(placeDie);
  };

  // --- Rendu du panneau
  const render = (): void => {
    const g = shown; // état affiché : le dernier dont les animations sont terminées
    const current = g.currentPlayer;
    orient(true);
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
        end?.element ?? null,
        resultActions,
      );
      resultBox.hidden = false;
    } else if (over && g.winner) {
      replace(
        resultBox,
        h('strong', {}, `${COLOR_NAMES_FR[g.winner]} gagne !`),
        // Victoire après un abandon : ses pions ne sont pas forcément tous arrivés.
        finishedCount(g, g.winner) === 4
          ? 'Ses 4 pions sont arrivés.'
          : 'Par abandon de l’adversaire.',
        end?.element ?? null,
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

    // Pions jouables : boutons courts (clavier, lecteur d'écran) + halo et aperçu sur le plateau.
    const moves = canAct && g.phase === 'choosing-token' ? legalMoves(g) : [];
    replace(
      moveList,
      ...moves.map((m) => {
        const ref = { color: current, token: m.token };
        const button = h(
          'button',
          {
            class: 'btn',
            type: 'button',
            'aria-label': describeMove(current, m),
            onclick: () => choose(m.token),
          },
          shortMove(current, m),
        );
        // Le focus clavier ou le survol du bouton montre aussi le trajet sur le plateau.
        for (const on of ['focus', 'mouseenter'])
          button.addEventListener(on, () => view.preview(ref));
        for (const off of ['blur', 'mouseleave'])
          button.addEventListener(off, () => view.preview(null));
        return button;
      }),
    );
    view.setSelectable(
      moves.map((m): SelectableToken => ({
        ref: { color: current, token: m.token },
        path: pathOf(current, m),
        captures: m.captures.length > 0,
      })),
    );
    // Un seul coup possible (ou des coups qui reviennent au même : pions de l'écurie qui sortent
    // sur un 6, pile qui avance) : le pion part tout seul, après un court instant (option).
    const only = autoMoveToken(moves);
    if (only !== null && autoMove.checked && autoKey !== g.nextSeq) {
      autoKey = g.nextSeq;
      const key = g.nextSeq;
      window.clearTimeout(autoTimer);
      autoTimer = window.setTimeout(
        () => {
          if (game().nextSeq === key && autoMove.checked) choose(only);
        },
        fast.checked ? AUTO_MOVE_FAST_MS : AUTO_MOVE_MS,
      );
    }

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
  };

  /** Journal des coups : affiché en entier (replié par défaut), gardé sur l'appareil. */
  const renderLog = (): void => {
    replace(history, ...log.map((e) => h('li', {}, e.text)));
    replace(recentLog, ...log.slice(-2).map((e) => h('li', {}, e.text)));
    recentLog.hidden = log.length === 0;
    historyCount.textContent = `(${log.length})`;
    history.parentElement?.scrollTo({ top: history.scrollHeight });
  };

  // --- Actions
  const roll = (): void => {
    if (!humanCanAct() || game().phase !== 'rolling') return;
    lastHuman = game().currentPlayer;
    // En ligne, le dé est tiré par le serveur.
    if (online) online.session.send({ type: 'ludo_roll' });
    else store.dispatch({ type: 'roll', value: secureDie() });
  };
  /** Coup en ligne affiché avant la réponse du serveur (rattrapé si le serveur le refuse). */
  let optimistic = false;
  /** Joue un pion ; false si le geste n'est pas pris en compte (pion qui ne peut pas jouer). */
  const choose = (token: number): boolean => {
    if (!humanCanAct() || game().phase !== 'choosing-token') return false;
    if (!legalMoves(game()).some((m) => m.token === token)) return false;
    if (online) {
      online.session.send({ type: 'ludo_choose_token', token });
      // Le pion part tout de suite : même moteur de règles que le serveur, sans hasard dans un
      // déplacement. L'état du serveur, identique, le confirme sans rien rejouer.
      optimistic = true;
    }
    store.dispatch({ type: 'choose', token });
    return true;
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
  // Bus d'événements (Lot 0) : décide « en direct » ou « rattrapage silencieux » pour chaque état.
  const gameEvents = new GameEventBus();
  const eventSource = new LudoEventSource(
    gameEvents,
    (c) => humans.includes(c),
    () => document.hidden,
  );
  eventSource.feed(initial); // premier état : rien n'est rejoué
  // Lot 5 : voix des moments forts, branchées sur le même bus (jamais sur un rattrapage).
  const offVoices = attachVoices(gameEvents, {
    online: online !== undefined,
    mine: (c) => (humans as readonly string[]).includes(c),
    colors: () => initial.players.map((p) => p.color),
    otherPack: (c) => {
      const seat = online?.session.seats.find((s) => s.seat === c);
      return seat?.kind === 'human' ? otherVoicePack(seat.cosmetics?.voice) : null;
    },
    host: () => stage,
  });
  // Lot 5 : leitmotiv de mes Légendaires (prise, montée de rang, victoire).
  const offMotif = attachLeitmotiv(gameEvents, { equipped: myItem, play: playMotif });

  const unsubscribe = store.subscribe((state, previous) => {
    if (state.lastError && state.lastError !== previous.lastError) toast('Action impossible.');
    if (state.game === previous.game) return;
    const g = state.game;
    if (!online && !trial) saveLudoGame(g); // en ligne, la partie vit sur le serveur
    view.setSelectable([]);
    const live = eventSource.feed(g).live;
    view.update(g, live);
    const fresh = g.events.filter((e) => e.seq > lastAnnounced);
    lastAnnounced = g.nextSeq - 1;
    const lines = fresh.map(describeEvent).filter((l): l is string => l !== null);
    // Rang de chasseur : montée et perte de rang annoncées comme le reste (lecteurs d'écran).
    for (const e of fresh) {
      if (e.type === 'capture') lines.push(...describeRanks(e, previous.game, g));
    }
    const captures = fresh.filter((e) => e.type === 'capture').map(describeEvent);
    rolling = live && fresh.some((e) => e.type === 'roll');
    render(); // boutons grisés pendant l'animation, résultat masqué pendant le lancer
    void view.idle().then(() => {
      if (disposed) return;
      // Historique, annonce et panneau suivent le plateau : rien n'est révélé avant le dé.
      rolling = false;
      shown = game();
      log = appendEvents(log, fresh, describeEvent);
      saveLog(!!online, g.id, log);
      renderLog();
      // Prise : message bref à l'écran (le son et l'animation du retour à l'écurie sont joués).
      // Rattrapage : l'historique est complété, mais rien n'est annoncé ni affiché en toast.
      if (live) for (const c of captures) if (c) toast(c, 2500);
      if (live && lines.length) announce(lines.join(' '));
      step();
    });
  });

  view.onDieClick = roll;
  view.onTokenClick = (ref) => ref.color === game().currentPlayer && choose(ref.token);

  btnRoll.addEventListener('click', roll);
  // Présence vivante : la main qui hésite sur le dé (survol, appui, focus clavier).
  const shake = (): void => liveOut?.send('shake');
  btnRoll.addEventListener('pointerenter', shake);
  btnRoll.addEventListener('pointermove', shake);
  btnRoll.addEventListener('pointerdown', shake);
  btnRoll.addEventListener('focus', shake);
  const showShake = (seat: LudoColor): void => {
    const w = stage.clientWidth;
    const hgt = stage.clientHeight;
    const p = view.yardScreenPoint(seat, w > hgt ? 'x' : 'z');
    if (!p) return;
    liveShake.className = `live-shake seat-${seat}`;
    liveShake.style.left = `${Math.min(w - 40, Math.max(40, p.x))}px`;
    liveShake.style.top = `${Math.min(hgt - 34, Math.max(94, p.y))}px`;
    liveShake.hidden = false;
    if (shakeTimer) clearTimeout(shakeTimer);
    shakeTimer = setTimeout(() => (liveShake.hidden = true), 900);
  };
  const offLive = online
    ? onLiveSignal(online.session, (signal) => {
        if (signal.kind === 'shake' && online.session.room?.livePresence?.active) {
          showShake(signal.seat as LudoColor);
        }
      })
    : null;
  fast.addEventListener('change', () => {
    saveFastAnimations(fast.checked);
    view.setTimings(timings());
  });
  fastMoves.addEventListener('change', () => {
    saveFastMoves(fastMoves.checked);
    view.setTimings(timings());
  });
  autoMove.addEventListener('change', () => {
    saveAutoMove(autoMove.checked);
    autoKey = -1;
    render();
  });
  rotateInput?.addEventListener('change', () => {
    saveRotateBoard(rotateInput.checked);
    render();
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
      if (!trial) clearLudoGame();
      onNewGame();
    })();
  });
  btnHome.addEventListener('click', () => ctx.navigate('/'));

  saveLog(!!online, initial.id, log);
  renderLog();
  const welcome =
    initial.nextSeq <= 3
      ? 'La partie commence. Rouge joue en premier.'
      : `Partie reprise. Au tour de ${COLOR_NAMES_FR[initial.currentPlayer]}.`;
  // En ligne : la couleur du joueur d'abord (« Tu joues Vert »), affichée puis effacée.
  announce(online ? `Tu joues ${COLOR_NAMES_FR[online.color]}. ${welcome}` : welcome);
  // Partie déjà finie (retour sur la salle) : pas d'annonce d'arrivée par-dessus le résultat.
  if (arrival && initial.phase === 'game-over') arrival.hidden = true;
  if (arrival) window.setTimeout(() => arrival.classList.add('is-leaving'), 3200);
  if (arrival) window.setTimeout(() => (arrival.hidden = true), 3700);
  if (!online && !trial) saveLudoGame(initial);
  // Lot 2c : le panneau de fin ne recouvre pas le plateau, qui se cadre au-dessus.
  const offClear = keepBoardClear(resultBox, stage, (px) => view.setBottomInset(px));

  /** Résultat à partager : sa place (seul humain de l'appareil) ou le vainqueur (à plusieurs). */
  function ludoResultToShare(): ResultToShare {
    const g = game();
    const me = humans.length === 1 ? humans[0] : undefined;
    const rank = g.rank.length ? g.rank : g.winner ? [g.winner] : [];
    const place = me ? rank.indexOf(me) + 1 : 0;
    const outcome: ShareOutcome =
      me === undefined
        ? { kind: 'winner', winner: g.winner ? COLOR_NAMES_FR[g.winner] : '?' }
        : place === 1
          ? { kind: 'win' }
          : place > 1
            ? { kind: 'place', place, of: g.playerCount }
            : { kind: 'loss' };
    const seatName = me ? online?.session.seats.find((x) => x.seat === me)?.displayName : undefined;
    const ownName = seatName && me && seatName !== COLOR_NAMES_FR[me] ? seatName : loadGuestName();
    return {
      game: 'ludo',
      outcome,
      name: me ? ownName || undefined : undefined,
      detail: me && place === 1 ? '4 pions rentrés' : undefined,
    };
  }

  const offSession = online?.session.on((e) => {
    if (e.kind === 'state') {
      optimistic = false;
      const game = restoreLudoGame(e.state);
      if (game) store.dispatch({ type: 'load', game });
    } else if (e.kind === 'message' && e.message.type === 'game_over') {
      announce(e.message.summary);
    } else if (
      e.kind === 'message' &&
      (e.message.type === 'invalid_action' || e.message.type === 'error') &&
      optimistic
    ) {
      // Coup refusé par le serveur (minuteur écoulé, tour passé) : retour à son état (l'état
      // officiel qui suit le refus le confirme).
      optimistic = false;
      const game = online.session.state ? restoreLudoGame(online.session.state) : null;
      if (game) store.dispatch({ type: 'load', game });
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

  orient(false);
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
      if (trial || game().phase === 'game-over') return true;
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
      window.clearTimeout(autoTimer);
      unsubscribe();
      offSession?.();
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
      if (shakeTimer) clearTimeout(shakeTimer);
      layout.dispose();
      motionQuery.removeEventListener('change', onMotionChange);
      thumbQuery.removeEventListener('change', applyThumb);
      offClear();
      view.dispose();
      replace(root);
    },
  };
}

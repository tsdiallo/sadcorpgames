/**
 * @jeux/protocol — source unique des messages échangés entre le client web et le serveur
 * (étape E, jeu en LAN). Chaque message est un objet JSON `{ type, ... }` validé par zod
 * des deux côtés ; les types TypeScript sont dérivés des schémas.
 *
 * Le serveur est la source de vérité : le client propose (coup, lancer, choix de pion), le serveur
 * valide avec chess-core / ludo-core et diffuse l'état officiel.
 */
import { z } from 'zod';

/**
 * Version du protocole. Le client l'annonce à l'ouverture du WebSocket (`/ws?v=2`). Un client
 * plus ancien que MIN_CLIENT_PROTOCOL reçoit une erreur lisible l'invitant à recharger la page,
 * sans perdre son siège. Règle : un ajout compatible (message ou champ optionnel nouveau, que les
 * anciens clients ignorent) ne change pas la version ; seul un changement incompatible l'augmente.
 */
export const PROTOCOL_VERSION = 2;
export const MIN_CLIENT_PROTOCOL = 2;

/** Taille maximale d'un message (octets) ; au-delà, la connexion est refusée ou fermée. */
export const MAX_MESSAGE_BYTES = 4096;

/** Codes de salle : 6 caractères lisibles, sans 0/O ni 1/I/L. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;
export const roomCodeSchema = z
  .string()
  .length(ROOM_CODE_LENGTH)
  .regex(new RegExp(`^[${ROOM_CODE_ALPHABET}]+$`));

/** Identifiant de siège attribué par le serveur (aléatoire, 128 bits en hexadécimal). */
export const playerIdSchema = z.string().regex(/^[0-9a-f]{32}$/);

const square = z.string().regex(/^[a-h][1-8]$/);
const chessColor = z.enum(['w', 'b']);
const ludoColor = z.enum(['red', 'green', 'yellow', 'blue']);

// ---------------------------------------------------------------------------
// Client → serveur

/** Niveaux de Stockfish (identiques à chess-core ; le moteur tourne dans le navigateur). */
export const aiLevelSchema = z.enum([
  'very-easy',
  'beginner',
  'intermediate',
  'advanced',
  'expert',
]);
export type AiLevel = z.infer<typeof aiLevelSchema>;

/**
 * En ligne v2 (lot 3) : démarrage de la partie. `auto` (ancien comportement, gardé pour les pages
 * en cache) : dès que la salle est complète. `host` : le créateur lance la partie avec le bouton
 * « Lancer la partie » ; les sièges encore vides sont alors tenus par l'ordinateur.
 */
export const startModeSchema = z.enum(['auto', 'host']).default('auto');

export const CHESS_CLOCK_MODES = ['none', '10+0', '3+2', 'corr-24h'] as const;
export const chessClockModeSchema = z.enum(CHESS_CLOCK_MODES).default('none');
export type ChessClockMode = (typeof CHESS_CLOCK_MODES)[number];

export const chessRoomOptionsSchema = z.object({
  /** Couleur de l'hôte (Blancs par défaut). */
  hostColor: z.enum(['w', 'b', 'random']).default('w'),
  /**
   * Phase 3 (G6) : partie ARBITRÉE contre Stockfish. Le moteur reste dans le navigateur de
   * l'hôte, qui envoie aussi les coups de l'ordinateur (`ai_move`) ; le serveur valide chaque
   * coup. Seule une partie ainsi arbitrée peut rapporter succès et Jetons.
   */
  ai: z.object({ level: aiLevelSchema }).optional(),
  startMode: startModeSchema,
  /** Pendule tenue par le serveur : aucune, 10 min, 3 min + 2 s par coup, ou 24 h par coup. */
  clock: chessClockModeSchema,
});

/** Minuteur de chaque décision au Ludo (secondes) ; à zéro, le serveur joue ce coup-là. */
export const ludoTurnTimerSchema = z
  .union([z.literal('none'), z.literal(15), z.literal(30), z.literal(60)])
  .default('none');

export const ludoRoomOptionsSchema = z
  .object({
    playerCount: z.union([z.literal(2), z.literal(3), z.literal(4)]),
    /** Nombre d'humains attendus ; les autres places sont tenues par l'IA du serveur. */
    /** 1 : seul contre l'IA du serveur (G6, partie arbitrée) ; 2 à 4 : entre humains. */
    humans: z.number().int().min(1).max(4),
    aiLevel: z.enum(['easy', 'normal']).default('normal'),
    /** Jouer jusqu'au classement complet (sinon la partie s'arrête au premier arrivé). */
    fullRanking: z.boolean().default(false),
    /**
     * En ligne v2 : délai d'inactivité au trait avant que l'ordinateur joue à la place d'un
     * joueur humain (en secondes), ou jamais. Le joueur reprend la main dès son retour.
     */
    aiTakeover: z
      .union([z.literal(30), z.literal(60), z.literal(120), z.literal('never')])
      .default(60),
    startMode: startModeSchema,
    turnTimer: ludoTurnTimerSchema,
  })
  .refine((o) => o.humans <= o.playerCount, { message: 'Plus d’humains que de places' });

/**
 * Nom choisi par un invité (sans compte). Le serveur le nettoie (20 caractères au plus, sans
 * balise ni caractère invisible) et le rend unique dans la salle.
 */
export const guestNameSchema = z.string().max(80);

/**
 * Lot 4, chat : longueur maximale d'un message libre (en caractères, après nettoyage par le
 * serveur), phrases rapides et réactions. Phrases et réactions ne permettent aucun texte libre :
 * elles restent disponibles pour tous, invités compris, même quand le chat libre est coupé.
 */
/** Lot 5, voix : description de session WebRTC (offre ou réponse) relayée telle quelle. */
const voiceDescriptionSchema = z.object({
  type: z.enum(['offer', 'answer']),
  sdp: z.string().max(20000),
});
/** Candidat ICE relayé tel quel (vide : fin des candidats). */
const voiceCandidateSchema = z.object({
  candidate: z.string().max(1000),
  sdpMid: z.string().max(64).nullable().optional(),
  sdpMLineIndex: z.number().int().min(0).max(64).nullable().optional(),
  usernameFragment: z.string().max(256).nullable().optional(),
});
const iceServerSchema = z.object({
  urls: z.array(z.string().max(300)).min(1).max(8),
  username: z.string().max(300).optional(),
  credential: z.string().max(300).optional(),
});
export type IceServer = z.infer<typeof iceServerSchema>;

export const CHAT_MAX = 200;
export const QUICK_PHRASES = {
  bravo: 'Bien joué !',
  aie: 'Aïe…',
  revanche: 'Revanche ?',
  la: 'Tu es là ?',
  merci: 'Merci !',
  bonne: 'Bonne partie !',
} as const;
export type QuickPhrase = keyof typeof QUICK_PHRASES;
const quickPhraseSchema = z.enum(Object.keys(QUICK_PHRASES) as [QuickPhrase, ...QuickPhrase[]]);
export const REACTIONS = ['👍', '😂', '😮', 'GG'] as const;
const reactionSchema = z.enum(REACTIONS);
export const REPORT_REASONS = ['insulte', 'spam', 'autre'] as const;

/** Décalage de l'heure locale sur UTC, en minutes (heure locale = UTC + décalage). */
export const utcOffsetSchema = z.number().int().min(-840).max(840);

/** Qualité réseau d'un joueur, en trois niveaux (jamais en millisecondes). */
export const netLevelSchema = z.enum(['good', 'fair', 'poor']);
export type NetLevel = z.infer<typeof netLevelSchema>;

/** Création de salle : discriminée par le jeu. */
export const createRoomSchema = z.discriminatedUnion('game', [
  z.object({
    type: z.literal('create_room'),
    game: z.literal('chess'),
    options: chessRoomOptionsSchema,
    guestName: guestNameSchema.optional(),
  }),
  z.object({
    type: z.literal('create_room'),
    game: z.literal('ludo'),
    options: ludoRoomOptionsSchema,
    guestName: guestNameSchema.optional(),
  }),
]);

/**
 * Identifiant unique d'une action de jeu, choisi par le client. Une action renvoyée après une
 * coupure avec le même identifiant n'est pas appliquée deux fois ; le serveur répond `ack`.
 */
export const actionIdSchema = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
const action = {
  actionId: actionIdSchema.optional(),
  /** Mesure de latence : heure d'envoi selon l'horloge du client (ms). */
  sentAt: z.number().finite().nonnegative().optional(),
};

const otherClientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('join_room'),
    code: roomCodeSchema,
    /** Fourni pour reprendre son siège après une déconnexion. */
    playerId: playerIdSchema.optional(),
    guestName: guestNameSchema.optional(),
  }),
  z.object({ type: z.literal('leave_room') }),
  /** Salle d'attente : prendre une autre place libre (couleur). */
  z.object({ type: z.literal('choose_seat'), seat: z.union([chessColor, ludoColor]) }),
  /** Salle d'attente, créateur seulement (mode `host`) : lancer la partie. */
  z.object({ type: z.literal('start_game') }),
  /** Lot 3 : vote pour une revanche, partie finie (elle part quand tous les joueurs ont voté). */
  z.object({ type: z.literal('rematch'), want: z.boolean() }),
  /** Lot 3 (créateur seulement) : verrouiller la salle, exclure un joueur. */
  z.object({ type: z.literal('lock_room'), locked: z.boolean() }),
  z.object({ type: z.literal('kick'), seat: z.union([chessColor, ludoColor]) }),
  /**
   * Lot 3, présence vivante : accord de ce joueur (coupée par défaut). Elle n'est active que si
   * tous les joueurs humains l'acceptent, et jamais avec une pendule rapide.
   */
  z.object({ type: z.literal('live_presence'), on: z.boolean() }),
  /**
   * Signal de présence vivante : pièce regardée (`look`) ou prise en main (`touch`) aux échecs,
   * case `null` pour effacer ; main qui secoue le dé au Ludo (`shake`). Limité en débit.
   */
  z.object({
    type: z.literal('live_signal'),
    kind: z.enum(['look', 'touch', 'shake']),
    square: square.nullable().optional(),
  }),
  /** Lot 4 : message libre (refusé tant que le chat libre n'est pas actif pour tous). */
  z.object({ type: z.literal('chat_text'), text: z.string().min(1).max(1000) }),
  z.object({ type: z.literal('chat_quick'), phrase: quickPhraseSchema }),
  z.object({ type: z.literal('chat_react'), reaction: reactionSchema }),
  /** Accord de ce joueur pour le chat libre (compte : oui par défaut ; invité : non). */
  z.object({ type: z.literal('chat_free'), on: z.boolean() }),
  /** Ne plus recevoir les messages et réactions d'un joueur (pour soi seulement). */
  z.object({
    type: z.literal('chat_mute'),
    seat: z.union([chessColor, ludoColor]),
    muted: z.boolean(),
  }),
  z.object({
    type: z.literal('chat_report'),
    seat: z.union([chessColor, ludoColor]),
    reason: z.enum(REPORT_REASONS),
  }),
  /**
   * Lot 5, voix : rejoindre ou quitter la voix de la salle. Réservée aux comptes connectés, avec
   * l'accord explicite de chacun (les autres peuvent voir son adresse IP).
   */
  z.object({ type: z.literal('voice_join'), on: z.boolean() }),
  /** Signalisation WebRTC vers un autre joueur de la voix (relayée par le serveur). */
  z.object({
    type: z.literal('voice_signal'),
    to: z.union([chessColor, ludoColor]),
    description: voiceDescriptionSchema.optional(),
    candidate: voiceCandidateSchema.optional(),
  }),
  /** Salle d'attente, invité seulement : changer le nom affiché aux autres. */
  z.object({ type: z.literal('set_name'), name: guestNameSchema }),
  /** Montrer (ou cacher, null) son heure locale aux autres joueurs. Désactivé par défaut. */
  z.object({ type: z.literal('share_local_time'), utcOffset: utcOffsetSchema.nullable() }),
  z.object({
    type: z.literal('chess_move'),
    from: square,
    to: square,
    promotion: z.enum(['q', 'r', 'b', 'n']).optional(),
    ...action,
  }),
  /** G6 : coup de l'ordinateur, calculé par Stockfish dans le navigateur, validé par le serveur. */
  z.object({
    type: z.literal('ai_move'),
    from: square,
    to: square,
    promotion: z.enum(['q', 'r', 'b', 'n']).optional(),
    ...action,
  }),
  z.object({ type: z.literal('ludo_roll'), ...action }),
  z.object({
    type: z.literal('ludo_choose_token'),
    token: z.number().int().min(0).max(3),
    ...action,
  }),
  /** Échecs : abandon (défaite). Ludo : « Abandonner » (le joueur quitte le classement). */
  z.object({ type: z.literal('resign'), ...action }),
  z.object({ type: z.literal('offer_draw'), ...action }),
  z.object({ type: z.literal('accept_draw'), ...action }),
  z.object({ type: z.literal('decline_draw'), ...action }),
  /** Échecs : l'adversaire est déconnecté depuis le délai de grâce ; on réclame la victoire. */
  z.object({ type: z.literal('claim_victory'), ...action }),
  /** Ludo : reprendre la main sur son siège joué par l'ordinateur. */
  z.object({ type: z.literal('resume_control'), ...action }),
  /** Ludo (option « jamais ») : confier à l'ordinateur le siège d'un joueur absent depuis 2 min. */
  z.object({ type: z.literal('hand_to_ai'), seat: ludoColor, ...action }),
  /** `c` : horloge du client à la réponse, pour estimer son décalage avec le serveur. */
  z.object({ type: z.literal('pong'), t: z.number(), c: z.number().finite().optional() }),
]);

export const clientMessageSchema = z.union([createRoomSchema, otherClientMessageSchema]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;

// ---------------------------------------------------------------------------
// Serveur → client

export const seatSchema = z.union([chessColor, ludoColor]);
export type Seat = z.infer<typeof seatSchema>;

export const seatInfoSchema = z.object({
  seat: seatSchema,
  kind: z.enum(['human', 'ai', 'open']),
  connected: z.boolean(),
  displayName: z.string().max(40),
  /** Ludo : siège humain joué pour le moment par l'ordinateur (inactivité, départ). */
  autoplay: z.boolean().optional(),
  /**
   * Phase 3 (G7) : apparence de ce joueur que voient les AUTRES — seulement son set d'échecs ou
   * ses pions (matériaux), jamais ses particules, traînées, finishers ni sons. Possession vérifiée
   * par le serveur.
   */
  cosmetics: z
    .object({ chessSet: z.string().max(60).optional(), ludoTokens: z.string().max(60).optional() })
    .optional(),
  /** Présence : en ligne, en cours de reconnexion, ou parti (absent : déduite de `connected`). */
  presence: z.enum(['online', 'reconnecting', 'gone']).optional(),
  /** Qualité réseau mesurée par le serveur (aller-retour du ping), en trois niveaux. */
  net: netLevelSchema.optional(),
  /** Avatar choisi par un compte (identifiant de la liste du site). Invité : aucun. */
  avatar: z.string().max(20).optional(),
  /** Heure locale partagée par le joueur (décalage sur UTC en minutes), s'il l'a choisi. */
  utcOffset: utcOffsetSchema.optional(),
});
export type SeatInfo = z.infer<typeof seatInfoSchema>;

export const invalidReasonSchema = z.enum([
  'not-your-turn',
  'illegal-move',
  'wrong-phase',
  'game-not-started',
  'game-over',
  'not-in-room',
  'not-allowed',
]);
export type InvalidReason = z.infer<typeof invalidReasonSchema>;

export const errorCodeSchema = z.enum([
  'bad-message',
  'room-not-found',
  'room-full',
  'rate-limited',
  'seat-taken',
  'server-error',
  /** Phase 3 : le même compte a repris son siège dans un autre onglet. */
  'moved-elsewhere',
  /** Phase 3 (G4) : ce compte a déjà une partie en cours ailleurs. */
  'already-playing',
  /** En ligne v2 : la page est trop ancienne pour ce serveur ; il faut la recharger. */
  'outdated-client',
  /** Lot 3 : le créateur a verrouillé la salle (plus de nouveaux joueurs). */
  'room-locked',
  /** Lot 3 : exclu de cette salle par le créateur (compte ou jeton d'onglet). */
  'banned',
  /** Lot 3 : on vient d'être exclu de la salle. */
  'kicked',
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

/** Niveau et progression dans le niveau (XP acquise / XP du niveau au suivant). */
export const levelInfoSchema = z.object({
  level: z.number().int().min(1),
  into: z.number().int().min(0),
  span: z.number().int().min(1),
});
export type LevelInfo = z.infer<typeof levelInfoSchema>;

const chatEntrySchema = z.object({
  id: z.number().int().positive(),
  seat: seatSchema,
  name: z.string().max(40),
  at: z.number().int().nonnegative(),
  text: z.string().max(CHAT_MAX).optional(),
  phrase: quickPhraseSchema.optional(),
});
export type ChatEntry = z.infer<typeof chatEntrySchema>;

export const serverMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('room_created'), code: roomCodeSchema, playerId: playerIdSchema }),
  z.object({
    type: z.literal('room_state'),
    code: roomCodeSchema,
    game: z.enum(['chess', 'ludo']),
    you: z.object({
      playerId: playerIdSchema,
      seat: seatSchema,
      /** Créateur de la salle (ou son remplaçant s'il est parti avant le lancement). */
      host: z.boolean().optional(),
    }),
    /** Mode de démarrage (absent : `auto`). */
    startMode: z.enum(['auto', 'host']).optional(),
    /** Lot 3 : salle verrouillée par le créateur (plus de nouveaux joueurs). */
    locked: z.boolean().optional(),
    /**
     * Lot 4, chat (salles à plusieurs humains) : `free` vrai quand chaque joueur a activé le chat
     * libre ; `on` : sièges qui l'ont activé ; `muted` : joueurs que TU as coupés.
     */
    chat: z
      .object({ free: z.boolean(), on: z.array(seatSchema), muted: z.array(seatSchema) })
      .optional(),
    /**
     * Lot 5, voix (salles à plusieurs humains) : `allowed` faux pour un invité (jamais de voix
     * sans compte) ; `on` : sièges qui ont rejoint la voix.
     */
    voice: z.object({ allowed: z.boolean(), on: z.array(seatSchema) }).optional(),
    /**
     * Lot 3, présence vivante (salles à plusieurs humains) : `allowed` faux avec une pendule
     * rapide ; `votes` : sièges qui l'acceptent ; `active` : tous l'acceptent.
     */
    livePresence: z
      .object({ allowed: z.boolean(), active: z.boolean(), votes: z.array(seatSchema) })
      .optional(),
    /** Places libres qu'un joueur peut prendre avant le lancement. */
    freeSeats: z.array(seatSchema).optional(),
    seats: z.array(seatInfoSchema),
    started: z.boolean(),
    /** Humains encore attendus avant le démarrage. */
    waitingFor: z.number().int().min(0),
    /** G6 : partie d'échecs arbitrée contre Stockfish (le navigateur fait jouer l'ordinateur). */
    aiOpponent: z.object({ seat: seatSchema, level: aiLevelSchema }).optional(),
    /**
     * Lot 3 : série de parties dans cette salle. `round` 1 pour la première, 2 pour la revanche…
     * Heures en ms (serveur). `votes` : sièges qui veulent la revanche ; `belle` : la revanche a
     * été gagnée par l'autre, la prochaine partie est « la belle ».
     */
    series: z
      .object({
        round: z.number().int().min(1),
        startedAt: z.number().int().nonnegative(),
        endedAt: z.number().int().nonnegative().nullable(),
        votes: z.array(seatSchema),
        belle: z.boolean(),
        /** Partie finie : coups joués (échecs : demi-coups ; Ludo : lancers de dé). */
        moves: z.number().int().nonnegative().optional(),
      })
      .optional(),
  }),
  z.object({ type: z.literal('game_started'), code: roomCodeSchema }),
  /**
   * Pendule d'échecs tenue par le serveur : temps restant de chaque camp (ms) au moment de
   * l'envoi, et camp dont le temps s'écoule. Le client décompte seul jusqu'au message suivant.
   */
  z.object({
    type: z.literal('clock'),
    mode: z.enum(CHESS_CLOCK_MODES),
    remaining: z.object({ w: z.number().int().min(0), b: z.number().int().min(0) }),
    running: chessColor.nullable(),
  }),
  /** Ludo : minuteur de la décision en cours (null : aucun minuteur qui court). */
  z.object({
    type: z.literal('turn_timer'),
    seat: ludoColor.nullable(),
    remainingMs: z.number().int().min(0),
    totalMs: z.number().int().min(0),
  }),
  /** État officiel de la partie (ChessGameState ou LudoGameState, relu par le client). */
  z.object({
    type: z.literal('game_state'),
    code: roomCodeSchema,
    game: z.enum(['chess', 'ludo']),
    state: z.unknown(),
    /**
     * Mesure de latence de l'action qui a produit cet état, en heure du serveur (ms) : envoi chez
     * le joueur (t0, converti), réception (t1) et diffusion (t2) par le serveur. Le temps de
     * réflexion n'y entre pas : la mesure commence à l'envoi.
     */
    trace: z
      .object({ seat: seatSchema, t0: z.number(), t1: z.number(), t2: z.number() })
      .optional(),
  }),
  z.object({
    type: z.literal('invalid_action'),
    reason: invalidReasonSchema,
    message: z.string(),
  }),
  z.object({
    type: z.literal('opponent_disconnected'),
    seat: seatSchema,
    /** Phase 3 (G5) : durée pendant laquelle la place est gardée (24 h pour un compte). */
    graceSeconds: z.number().int().min(0).optional(),
    /** Échecs : l'adversaire pourra réclamer la victoire après ce délai (secondes). */
    claimAfterSeconds: z.number().int().min(0).optional(),
    /** Ludo (« jamais ») : le siège pourra être confié à l'ordinateur après ce délai. */
    handOverAfterSeconds: z.number().int().min(0).optional(),
  }),
  z.object({ type: z.literal('opponent_reconnected'), seat: seatSchema }),
  z.object({ type: z.literal('seat_replaced_by_ai'), seat: seatSchema }),
  /** Ludo : le joueur a repris la main sur son siège (l'ordinateur ne joue plus pour lui). */
  z.object({ type: z.literal('seat_restored'), seat: seatSchema }),
  /** Action reçue et traitée (ou déjà traitée : renvoi après une coupure). */
  z.object({ type: z.literal('ack'), actionId: actionIdSchema }),
  /** Réponse à une proposition de nulle, envoyée aux deux joueurs. */
  z.object({
    type: z.literal('draw_offer_result'),
    by: chessColor,
    result: z.enum(['accepted', 'declined', 'expired']),
  }),
  /** Le serveur redémarre (mise à jour) : la partie reprendra seule après ce délai environ. */
  z.object({ type: z.literal('server_restarting'), etaSeconds: z.number().int().min(0) }),
  z.object({
    type: z.literal('game_over'),
    code: roomCodeSchema,
    /** Résumé lisible, en français. */
    summary: z.string(),
  }),
  z.object({
    type: z.literal('inactivity_warning'),
    seat: seatSchema,
    secondsLeft: z.number().int().min(0),
  }),
  z.object({ type: z.literal('error'), code: errorCodeSchema, message: z.string() }),
  /** Lot 4 : message du chat (texte libre nettoyé, ou phrase rapide). `at` : heure serveur (ms). */
  z.object({ type: z.literal('chat'), entry: chatEntrySchema }),
  /** Messages récents de la salle, à l'arrivée ou au retour (jamais gardés après la salle). */
  z.object({ type: z.literal('chat_history'), entries: z.array(chatEntrySchema).max(100) }),
  z.object({ type: z.literal('chat_reaction'), seat: seatSchema, reaction: reactionSchema }),
  /** Signalement bien reçu. */
  z.object({ type: z.literal('chat_reported'), seat: seatSchema }),
  /**
   * Lot 5 : serveurs ICE pour la voix (STUN public, et relais TURN avec des identifiants
   * temporaires quand il est configuré). `relay` : un relais est disponible.
   */
  z.object({
    type: z.literal('voice_config'),
    iceServers: z.array(iceServerSchema).max(8),
    relay: z.boolean(),
  }),
  /** Signalisation WebRTC venant d'un autre joueur de la voix. */
  z.object({
    type: z.literal('voice_signal'),
    from: seatSchema,
    description: voiceDescriptionSchema.optional(),
    candidate: voiceCandidateSchema.optional(),
  }),
  /** Lot 3 : signal de présence vivante d'un autre joueur (jamais envoyé à son auteur). */
  z.object({
    type: z.literal('live_signal'),
    seat: seatSchema,
    kind: z.enum(['look', 'touch', 'shake']),
    square: square.nullable().optional(),
  }),
  /** `off` : décalage estimé de l'horloge du client sur celle du serveur (ms, client − serveur). */
  z.object({ type: z.literal('ping'), t: z.number(), off: z.number().finite().optional() }),
  /** Phase 3 (G3) : statut d'un ami, tel que la confidentialité de cet ami permet de le voir. */
  z.object({
    type: z.literal('presence'),
    userId: z.string().max(64),
    status: z.enum(['offline', 'online', 'in-game']),
    /** Jeu en cours (jamais le détail du plateau). */
    game: z.enum(['chess', 'ludo']).optional(),
  }),
  /** Phase 3 (G3) : la liste d'amis a changé (demande, acceptation, retrait, blocage). */
  z.object({ type: z.literal('friends_changed') }),
  /** Phase 3 (G4) : invitation reçue d'un ami, en temps réel. */
  z.object({
    type: z.literal('invitation'),
    id: z.string().uuid(),
    fromPseudo: z.string().max(40),
    game: z.enum(['chess', 'ludo']),
    code: roomCodeSchema,
    expiresAt: z.number(),
  }),
  /** Phase 3 (G6) : gains d'une partie terminée (ou raison de leur absence) et succès débloqués. */
  z.object({
    type: z.literal('rewards'),
    gameId: z.string().uuid(),
    jetons: z.number().int().min(0),
    eclats: z.number().int().min(0),
    achievements: z.array(z.object({ id: z.string().max(60), title: z.string().max(80) })).max(40),
    /** Pourquoi il n'y a pas (ou moins) de gain : partie trop courte, plafond du jour… */
    note: z.enum(['too-short', 'aborted', 'daily-cap', 'reduced']).nullable(),
  }),
  /**
   * Refonte (lot 5a) : bilan d'une partie arbitrée terminée, pour l'écran de fin — résultat, XP
   * (niveau avant et après, pour animer la barre), quêtes (lot 5b, vide d'ici là), succès.
   * Envoyé une seule fois par partie et par compte, juste avant le message `rewards`.
   */
  z.object({
    type: z.literal('game_summary'),
    gameId: z.string().uuid(),
    game: z.enum(['chess', 'ludo']),
    outcome: z.enum(['win', 'loss', 'draw']),
    xp: z.object({
      gained: z.number().int().min(0),
      total: z.number().int().min(0),
      before: levelInfoSchema,
      after: levelInfoSchema,
    }),
    jetons: z.number().int().min(0),
    eclats: z.number().int().min(0),
    quests: z
      .array(
        z.object({
          id: z.string().max(60),
          title: z.string().max(80),
          progress: z.number().int().min(0),
          target: z.number().int().min(1),
          done: z.boolean(),
        }),
      )
      .max(10),
    achievements: z.array(z.object({ id: z.string().max(60), title: z.string().max(80) })).max(40),
    note: z.enum(['too-short', 'aborted', 'daily-cap', 'reduced']).nullable(),
  }),
  /** Phase 3 (G4) : mes invitations reçues ont changé (expirée, annulée…). */
  z.object({ type: z.literal('invitations_changed') }),
  /** Phase 3 (G4) : invitations de la salle, pour ses membres (l'hôte voit la file). */
  z.object({
    type: z.literal('room_invites'),
    code: roomCodeSchema,
    invites: z
      .array(
        z.object({
          id: z.string().uuid(),
          pseudo: z.string().max(40),
          state: z.enum(['pending', 'accepted', 'declined', 'expired', 'cancelled', 'too-late']),
          rank: z.number().int().nullable(),
        }),
      )
      .max(50),
  }),
]);
export type ServerMessage = z.infer<typeof serverMessageSchema>;

// ---------------------------------------------------------------------------
// Aides

export type ParseResult<T> = { ok: true; message: T } | { ok: false; error: string };

/** Lit un message brut (texte JSON) et le valide. Ne lève jamais d'exception. */
export function parseClientMessage(raw: string): ParseResult<ClientMessage> {
  return parse(raw, clientMessageSchema);
}

export function parseServerMessage(raw: string): ParseResult<ServerMessage> {
  return parse(raw, serverMessageSchema);
}

function parse<T>(raw: string, schema: z.ZodType<T>): ParseResult<T> {
  if (raw.length > MAX_MESSAGE_BYTES * 64) return { ok: false, error: 'message trop long' };
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'JSON invalide' };
  }
  const result = schema.safeParse(data);
  return result.success
    ? { ok: true, message: result.data }
    : { ok: false, error: result.error.issues[0]?.message ?? 'message invalide' };
}

/** Durées du protocole (millisecondes), partagées par le client et le serveur. */
export const TIMINGS = {
  /** Intervalle des pings serveur. */
  pingInterval: 15_000,
  /** Un siège déconnecté est gardé ce temps (bascule d'appli, veille mobile). */
  seatGrace: 3 * 60_000,
  /**
   * Phase 3 (G5) : siège d'un joueur CONNECTÉ À UN COMPTE, gardé ce temps (partie persistée,
   * reprise par le compte, même après un redémarrage du serveur). À calibrer.
   */
  accountResume: 24 * 60 * 60_000,
  /** Salle d'attente : un membre déconnecté avant le début garde sa place ce temps. */
  waitingGrace: 60_000,
  /** Salle vide ou inactive détruite après ce délai. */
  roomExpiry: 15 * 60_000,
  /** Inactivité d'un joueur au trait : avertissement puis abandon. */
  turnInactivity: 5 * 60_000,
  turnInactivityWarning: 60_000,
  /** Copie d'identité en localStorage : valable 90 s (secours si sessionStorage a été vidé). */
  identityFallback: 90_000,
  /** Échecs : délai avant de pouvoir réclamer la victoire contre un adversaire déconnecté. */
  claimVictoryAfter: 60_000,
  /** Proposition de nulle : expire sans réponse après ce délai. */
  drawOfferExpiry: 30_000,
  /** Proposition de nulle : au plus une tous les 5 coups (10 demi-coups) par joueur. */
  drawOfferCooldownPlies: 10,
  /** Ludo : avertissement avant que l'ordinateur joue à la place d'un joueur inactif. */
  aiTakeoverWarning: 10_000,
  /** Ludo, option « jamais » : délai d'absence avant de pouvoir confier un siège à l'IA. */
  handOverAfter: 2 * 60_000,
  /** Redémarrage annoncé : délai estimé avant que la partie reprenne. */
  restartEta: 60_000,
} as const;

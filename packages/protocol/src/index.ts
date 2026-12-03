/**
 * @jeux/protocol — source unique des messages échangés entre le client web et le serveur
 * (étape E, jeu en LAN). Chaque message est un objet JSON `{ type, ... }` validé par zod
 * des deux côtés ; les types TypeScript sont dérivés des schémas.
 *
 * Le serveur est la source de vérité : le client propose (coup, lancer, choix de pion), le serveur
 * valide avec chess-core / ludo-core et diffuse l'état officiel.
 */
import { z } from 'zod';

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

export const chessRoomOptionsSchema = z.object({
  /** Couleur de l'hôte (Blancs par défaut). */
  hostColor: z.enum(['w', 'b', 'random']).default('w'),
  /**
   * Phase 3 (G6) : partie ARBITRÉE contre Stockfish. Le moteur reste dans le navigateur de
   * l'hôte, qui envoie aussi les coups de l'ordinateur (`ai_move`) ; le serveur valide chaque
   * coup. Seule une partie ainsi arbitrée peut rapporter succès et Jetons.
   */
  ai: z.object({ level: aiLevelSchema }).optional(),
});

export const ludoRoomOptionsSchema = z
  .object({
    playerCount: z.union([z.literal(2), z.literal(3), z.literal(4)]),
    /** Nombre d'humains attendus ; les autres places sont tenues par l'IA du serveur. */
    /** 1 : seul contre l'IA du serveur (G6, partie arbitrée) ; 2 à 4 : entre humains. */
    humans: z.number().int().min(1).max(4),
    aiLevel: z.enum(['easy', 'normal']).default('normal'),
    /** Jouer jusqu'au classement complet (sinon la partie s'arrête au premier arrivé). */
    fullRanking: z.boolean().default(false),
  })
  .refine((o) => o.humans <= o.playerCount, { message: 'Plus d’humains que de places' });

/** Création de salle : discriminée par le jeu. */
export const createRoomSchema = z.discriminatedUnion('game', [
  z.object({
    type: z.literal('create_room'),
    game: z.literal('chess'),
    options: chessRoomOptionsSchema,
  }),
  z.object({
    type: z.literal('create_room'),
    game: z.literal('ludo'),
    options: ludoRoomOptionsSchema,
  }),
]);

const otherClientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('join_room'),
    code: roomCodeSchema,
    /** Fourni pour reprendre son siège après une déconnexion. */
    playerId: playerIdSchema.optional(),
  }),
  z.object({ type: z.literal('leave_room') }),
  z.object({
    type: z.literal('chess_move'),
    from: square,
    to: square,
    promotion: z.enum(['q', 'r', 'b', 'n']).optional(),
  }),
  /** G6 : coup de l'ordinateur, calculé par Stockfish dans le navigateur, validé par le serveur. */
  z.object({
    type: z.literal('ai_move'),
    from: square,
    to: square,
    promotion: z.enum(['q', 'r', 'b', 'n']).optional(),
  }),
  z.object({ type: z.literal('ludo_roll') }),
  z.object({ type: z.literal('ludo_choose_token'), token: z.number().int().min(0).max(3) }),
  z.object({ type: z.literal('resign') }),
  z.object({ type: z.literal('offer_draw') }),
  z.object({ type: z.literal('accept_draw') }),
  z.object({ type: z.literal('decline_draw') }),
  z.object({ type: z.literal('pong'), t: z.number() }),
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
  /**
   * Phase 3 (G7) : apparence de ce joueur que voient les AUTRES — seulement son set d'échecs ou
   * ses pions (matériaux), jamais ses particules, traînées, finishers ni sons. Possession vérifiée
   * par le serveur.
   */
  cosmetics: z
    .object({ chessSet: z.string().max(60).optional(), ludoTokens: z.string().max(60).optional() })
    .optional(),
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
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

/** Niveau et progression dans le niveau (XP acquise / XP du niveau au suivant). */
export const levelInfoSchema = z.object({
  level: z.number().int().min(1),
  into: z.number().int().min(0),
  span: z.number().int().min(1),
});
export type LevelInfo = z.infer<typeof levelInfoSchema>;

export const serverMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('room_created'), code: roomCodeSchema, playerId: playerIdSchema }),
  z.object({
    type: z.literal('room_state'),
    code: roomCodeSchema,
    game: z.enum(['chess', 'ludo']),
    you: z.object({ playerId: playerIdSchema, seat: seatSchema }),
    seats: z.array(seatInfoSchema),
    started: z.boolean(),
    /** Humains encore attendus avant le démarrage. */
    waitingFor: z.number().int().min(0),
    /** G6 : partie d'échecs arbitrée contre Stockfish (le navigateur fait jouer l'ordinateur). */
    aiOpponent: z.object({ seat: seatSchema, level: aiLevelSchema }).optional(),
  }),
  z.object({ type: z.literal('game_started'), code: roomCodeSchema }),
  /** État officiel de la partie (ChessGameState ou LudoGameState, relu par le client). */
  z.object({
    type: z.literal('game_state'),
    code: roomCodeSchema,
    game: z.enum(['chess', 'ludo']),
    state: z.unknown(),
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
  }),
  z.object({ type: z.literal('opponent_reconnected'), seat: seatSchema }),
  z.object({ type: z.literal('seat_replaced_by_ai'), seat: seatSchema }),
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
  z.object({ type: z.literal('ping'), t: z.number() }),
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
  /** Salle vide ou inactive détruite après ce délai. */
  roomExpiry: 15 * 60_000,
  /** Inactivité d'un joueur au trait : avertissement puis abandon. */
  turnInactivity: 5 * 60_000,
  turnInactivityWarning: 60_000,
  /** Copie d'identité en localStorage : valable 90 s (secours si sessionStorage a été vidé). */
  identityFallback: 90_000,
} as const;

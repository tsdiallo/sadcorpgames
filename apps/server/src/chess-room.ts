import {
  acceptDraw,
  applyMove,
  createGame,
  declineDraw,
  flagFall,
  offerDraw,
  resign,
  restoreGame,
  type AiLevelId,
  type ChessGameState,
  type Color,
  type Square,
} from '@jeux/chess-core';
import { TIMINGS, chessRoomOptionsSchema, type ChessClockMode, type Seat } from '@jeux/protocol';
import { ChessClock, type ClockSnapshot } from './clock.js';
import type { RoomSnapshot } from './games/record.js';
import { Room, type GameMessage, type Member } from './rooms.js';

/** Niveau de l'ordinateur qui prend une place restée vide au lancement. */
const LAUNCH_AI_LEVEL: AiLevelId = 'intermediate';

/**
 * Salle d'échecs : deux humains. L'hôte prend la couleur choisie (Blancs par défaut, ou au
 * hasard) ; la partie démarre dès que le second joueur rejoint, sans bouton « lancer ».
 * Chaque coup est validé par chess-core ; un coup illégal est refusé et l'état officiel renvoyé.
 * Un joueur déconnecté plus de 3 min : partie interrompue (`aborted`). Un joueur au trait
 * inactif 5 min : il perd par abandon.
 */
export class ChessRoom extends Room {
  private readonly seats: [Color, Color];
  private match: ChessGameState | null = null;
  /** G6 : partie arbitrée contre Stockfish (siège et niveau de l'ordinateur). */
  private ai: { color: Color; level: AiLevelId } | null;
  /** Lot 3 : lancement par le créateur (`host`) ou dès que la salle est complète (`auto`). */
  private readonly mode: 'auto' | 'host';
  /** Proposition de nulle en attente : expire après 30 s sans réponse. */
  private drawTimer: ReturnType<typeof setTimeout> | null = null;
  /** Demi-coup de la dernière proposition de chaque camp (au plus une tous les 5 coups). */
  private readonly lastOfferPly: Partial<Record<Color, number>> = {};
  /** Victoire réclamée contre un adversaire absent (fin de partie expliquée autrement). */
  private claimedBy: Color | null = null;
  /** Lot 3 : pendule choisie à la création (aucune contre l'ordinateur). */
  private readonly clockMode: ChessClockMode;
  private clock: ChessClock | null = null;
  private flagTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(code: string, rawOptions: unknown) {
    super(code, 'chess');
    const options = chessRoomOptionsSchema.parse(rawOptions);
    const host: Color =
      options.hostColor === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : options.hostColor;
    this.seats = [host, host === 'w' ? 'b' : 'w'];
    this.ai = options.ai ? { color: this.seats[1], level: options.ai.level } : null;
    this.mode = options.startMode;
    this.clockMode = options.ai ? 'none' : options.clock;
  }

  protected humanSeats(): Seat[] {
    // Contre Stockfish : un seul humain, la partie commence dès son arrivée.
    const ai = this.ai;
    return ai ? this.seats.filter((c) => c !== ai.color) : this.seats;
  }

  protected override startMode(): 'auto' | 'host' {
    return this.mode;
  }

  /** Lancée seul : l'ordinateur (Stockfish, dans le navigateur du joueur) prend la place vide. */
  protected override beforeLaunch(): void {
    if (this.ai) return;
    const taken = new Set(this.members.map((m) => m.seat));
    const free = this.seats.find((c) => !taken.has(c));
    if (free) this.ai = { color: free, level: LAUNCH_AI_LEVEL };
  }

  /** Avec pendule, pas de délai d'inactivité : le temps du joueur au trait s'écoule. */
  private get timed(): boolean {
    return this.clockMode !== 'none' && this.ai === null;
  }

  /** Correspondance : la partie peut durer des jours (place et salle gardées 24 h par coup). */
  protected override longGame(): boolean {
    return this.clockMode === 'corr-24h' && this.ai === null;
  }

  protected override aiSeats(): Seat[] {
    return this.ai ? [this.ai.color] : [];
  }

  /** Présence vivante : jamais en pendule rapide (sans pendule ou en correspondance seulement). */
  protected override livePresenceAllowed(): boolean {
    return this.clockMode === 'none' || this.clockMode === 'corr-24h';
  }

  protected override roomExtras() {
    return this.ai ? { aiOpponent: { seat: this.ai.color, level: this.ai.level } } : {};
  }

  protected override resultMeta(): Record<string, unknown> {
    // Une coupure n'est jamais un abandon : la fin est notée « adversaire absent ».
    const reason = this.claimedBy ? { endReason: 'opponent-absent' } : {};
    return this.ai ? { vsAi: true, aiLevel: this.ai.level, ...reason } : reason;
  }

  /** Sans pendule : l'adversaire peut réclamer la victoire après 60 s d'absence. */
  protected override awayInfo(): { claimAfterSeconds?: number } {
    return this.ai || this.timed
      ? {}
      : { claimAfterSeconds: Math.round(TIMINGS.claimVictoryAfter / 1000) };
  }

  protected seatName(seat: Seat): string {
    return seat === 'w' ? 'Blancs' : 'Noirs';
  }

  protected start(): void {
    const name = (c: Color): string =>
      this.ai?.color === c ? 'Ordinateur' : c === 'w' ? 'Blancs' : 'Noirs';
    this.match = createGame({
      id: this.code,
      mode: 'online',
      players: [
        { color: 'w', type: 'remote', displayName: name('w') },
        { color: 'b', type: 'remote', displayName: name('b') },
      ],
    });
    if (this.timed && this.clockMode !== 'none') {
      this.clock = new ChessClock(this.clockMode);
      this.clock.start('w', Date.now());
    }
  }

  // -------------------------------------------------------------------------
  // Pendule

  /** La pendule accompagne chaque état diffusé. */
  protected override broadcastState(): void {
    super.broadcastState();
    const msg = this.clockMessage();
    if (msg) this.broadcast(msg);
  }

  protected override sendState(member: Member): void {
    super.sendState(member);
    const msg = this.clockMessage();
    if (msg) member.conn?.send(msg);
  }

  private clockMessage() {
    if (!this.clock) return null;
    return { type: 'clock' as const, mode: this.clock.mode, ...this.clock.view(Date.now()) };
  }

  /** Avec pendule : le drapeau tombe à l'heure dite, sinon le délai d'inactivité habituel. */
  protected override armTurnTimer(): void {
    if (!this.timed) return super.armTurnTimer();
    if (this.flagTimer) clearTimeout(this.flagTimer);
    this.flagTimer = null;
    const ms = this.clock?.msToFlag(Date.now());
    if (ms === null || ms === undefined || this.isOver()) return;
    this.flagTimer = setTimeout(() => {
      this.flagTimer = null;
      this.checkFlag();
    }, ms + 5);
  }

  /** Drapeau tombé pour le camp au trait : il perd au temps (ou nulle sans matériel adverse). */
  private checkFlag(): boolean {
    const g = this.match;
    const flagged = this.clock?.flagged(Date.now());
    if (!g || g.status !== 'playing' || !flagged) return false;
    this.update(flagFall(g, flagged));
    return true;
  }

  protected gameState(): unknown {
    return this.match;
  }

  protected seatToPlay(): Seat | null {
    return this.match && this.match.status === 'playing' ? this.match.turn : null;
  }

  isOver(): boolean {
    return this.match !== null && this.match.status !== 'playing';
  }

  protected snapshotOptions(): unknown {
    const ai = this.ai;
    // Couleur de l'humain en premier : à la relecture, l'ordinateur reprend l'autre couleur.
    return ai
      ? { hostColor: ai.color === 'w' ? 'b' : 'w', ai: { level: ai.level }, startMode: this.mode }
      : {
          hostColor: this.seats[0],
          startMode: this.mode,
          clock: this.clockMode,
          ...(this.clock ? { clockState: this.clock.snapshot(Date.now()) } : {}),
        };
  }

  protected restoreState(snapshot: RoomSnapshot): boolean {
    // Relu et rejoué coup par coup par chess-core : un instantané incohérent est refusé.
    const game = restoreGame(snapshot.state);
    if (!game || game.status !== 'playing') return false;
    // Une proposition de nulle ne survit pas à un redémarrage (son délai de 30 s est perdu).
    this.match = declineDraw(game);
    // Pendule : reprise là où elle en était ; la durée du redémarrage n'est comptée à personne.
    const saved = (snapshot.options as { clockState?: ClockSnapshot } | null)?.clockState;
    if (this.timed && saved) {
      this.clock = ChessClock.restore(saved);
      if (this.clock && game.status === 'playing') this.clock.start(game.turn, Date.now());
    }
    return true;
  }

  protected result() {
    const g = this.match;
    return {
      status: g?.status ?? 'aborted',
      winner: g?.winner ?? null,
      ranking: [],
      plies: g?.moves.length ?? 0,
    };
  }

  handle(member: Member, message: GameMessage): void {
    this.touch();
    const game = this.match;
    if (!game) return this.reject(member, 'game-not-started', 'La partie n’a pas commencé.');
    if (game.status !== 'playing')
      return this.reject(member, 'game-over', 'La partie est terminée.');
    const color = member.seat as Color;

    switch (message.type) {
      case 'ai_move': {
        // Coup de Stockfish (calculé dans le navigateur de l'humain) : seulement à son tour, et
        // seulement s'il est légal. Le serveur arbitre, il ne fait pas confiance au client.
        if (!this.ai)
          return this.reject(member, 'not-allowed', 'Pas d’ordinateur dans cette partie.');
        if (game.turn !== this.ai.color)
          return this.reject(member, 'not-your-turn', 'Ce n’est pas au tour de l’ordinateur.');
        const res = applyMove(
          game,
          message.promotion
            ? {
                from: message.from as Square,
                to: message.to as Square,
                promotion: message.promotion,
              }
            : { from: message.from as Square, to: message.to as Square },
        );
        if (!res.ok) return this.reject(member, 'illegal-move', 'Coup de l’ordinateur illégal.');
        this.update(res.value.state);
        return;
      }
      case 'chess_move': {
        if (game.turn !== color)
          return this.reject(member, 'not-your-turn', 'Ce n’est pas ton tour.');
        // Coup arrivé après la chute du drapeau : c'est le temps qui décide.
        if (this.checkFlag()) return;
        // Cases déjà validées par le schéma du protocole (a1–h8).
        const from = message.from as Square;
        const to = message.to as Square;
        const res = applyMove(
          game,
          message.promotion ? { from, to, promotion: message.promotion } : { from, to },
        );
        if (!res.ok) return this.reject(member, 'illegal-move', 'Coup illégal.');
        const pending = game.drawOfferBy;
        let next = res.value.state;
        if (pending === color && next.status === 'playing') {
          // Proposer puis jouer son coup : la proposition reste valable pour l'adversaire.
          next = { ...next, drawOfferBy: pending };
        } else if (pending !== null) {
          // L'adversaire joue au lieu de répondre : c'est un refus.
          this.settleDraw(pending, 'declined');
        }
        this.clock?.moved(color, Date.now());
        this.update(next);
        return;
      }
      case 'resign':
        this.update(resign(game, color));
        return;
      case 'claim_victory': {
        const other: Color = color === 'w' ? 'b' : 'w';
        const absent = this.members.find((m) => m.seat === other);
        const away = absent && absent.conn === null ? absent.awaySince : null;
        if (this.timed) {
          return this.reject(
            member,
            'not-allowed',
            'La pendule tourne : s’il ne revient pas, son temps finira par tomber.',
          );
        }
        if (this.ai || away === null || away === undefined) {
          return this.reject(member, 'not-allowed', 'Ton adversaire est là : la partie continue.');
        }
        const left = away + TIMINGS.claimVictoryAfter - Date.now();
        if (left > 0) {
          return this.reject(
            member,
            'not-allowed',
            `Encore ${Math.ceil(left / 1000)} s avant de pouvoir réclamer la victoire.`,
          );
        }
        this.claimedBy = color;
        this.update(resign(game, other, 'opponent-absent'));
        return;
      }
      case 'offer_draw':
        if (this.ai) {
          return this.reject(
            member,
            'not-allowed',
            'L’ordinateur ne propose ni n’accepte de nulle.',
          );
        }
        if (game.drawOfferBy !== null)
          return this.reject(member, 'not-allowed', 'Une proposition est déjà en cours.');
        {
          const last = this.lastOfferPly[color];
          const wait =
            last === undefined ? 0 : last + TIMINGS.drawOfferCooldownPlies - game.moves.length;
          if (wait > 0) {
            const moves = Math.ceil(wait / 2);
            return this.reject(
              member,
              'not-allowed',
              `Tu pourras reproposer la nulle dans ${moves} coup${moves > 1 ? 's' : ''}.`,
            );
          }
        }
        this.lastOfferPly[color] = game.moves.length;
        this.drawTimer = setTimeout(() => {
          this.drawTimer = null;
          const g = this.match;
          if (this.disposed || !g || g.status !== 'playing' || g.drawOfferBy !== color) return;
          this.settleDraw(color, 'expired');
          this.update(declineDraw(g));
        }, TIMINGS.drawOfferExpiry);
        this.update(offerDraw(game, color));
        return;
      case 'accept_draw': {
        if (game.drawOfferBy === null || game.drawOfferBy === color) {
          return this.reject(member, 'not-allowed', 'Aucune proposition de nulle à accepter.');
        }
        this.settleDraw(game.drawOfferBy, 'accepted');
        this.update(acceptDraw(game, color));
        return;
      }
      case 'decline_draw':
        if (game.drawOfferBy === null || game.drawOfferBy === color) {
          return this.reject(member, 'not-allowed', 'Aucune proposition de nulle à refuser.');
        }
        this.settleDraw(game.drawOfferBy, 'declined');
        this.update(declineDraw(game));
        return;
      default:
        return this.reject(member, 'not-allowed', 'Action impossible dans une partie d’échecs.');
    }
  }

  protected onSeatLost(member: Member, reason: 'disconnected' | 'inactive'): void {
    const game = this.match;
    if (!game || game.status !== 'playing') return;
    if (reason === 'inactive') {
      // Inactif au trait 5 min : défaite par abandon.
      this.match = resign(game, member.seat as Color);
    } else {
      this.match = { ...game, status: 'aborted', winner: null, drawOfferBy: null };
    }
    this.announceEnd();
  }

  /** Fin d'une proposition de nulle : délai annulé, réponse annoncée aux deux joueurs. */
  private settleDraw(by: Color, result: 'accepted' | 'declined' | 'expired'): void {
    if (this.drawTimer) clearTimeout(this.drawTimer);
    this.drawTimer = null;
    this.broadcast({ type: 'draw_offer_result', by, result });
  }

  /** Revanche aux échecs : les couleurs sont inversées (l'ordinateur aussi, s'il joue). */
  protected rematchSeats(): Map<Member, Seat> {
    const flip = (c: Color): Color => (c === 'w' ? 'b' : 'w');
    if (this.ai) this.ai = { ...this.ai, color: flip(this.ai.color) };
    return new Map(this.members.map((m) => [m, flip(m.seat as Color)]));
  }

  protected resetMatch(): void {
    if (this.drawTimer) clearTimeout(this.drawTimer);
    this.drawTimer = null;
    if (this.flagTimer) clearTimeout(this.flagTimer);
    this.flagTimer = null;
    this.match = null;
    this.clock = null;
    this.claimedBy = null;
    delete this.lastOfferPly.w;
    delete this.lastOfferPly.b;
  }

  override dispose(): void {
    if (this.drawTimer) clearTimeout(this.drawTimer);
    this.drawTimer = null;
    if (this.flagTimer) clearTimeout(this.flagTimer);
    this.flagTimer = null;
    super.dispose();
  }

  private update(next: ChessGameState): void {
    this.match = next;
    if (next.status !== 'playing') this.clock?.stop(Date.now());
    if (next.status !== 'playing' && this.drawTimer) {
      clearTimeout(this.drawTimer);
      this.drawTimer = null;
    }
    this.afterChange();
    if (next.status !== 'playing') this.announceEnd();
  }

  private announceEnd(): void {
    const g = this.match;
    if (!g) return;
    const name = (c: Color | null) => (c === 'w' ? 'Blancs' : 'Noirs');
    const summary: Record<string, string> = {
      checkmate: `Échec et mat : les ${name(g.winner)} gagnent.`,
      resigned: this.claimedBy
        ? `Victoire des ${name(g.winner)} : l’adversaire n’est pas revenu à temps.`
        : g.endReason === 'timeout'
          ? `Temps écoulé : les ${name(g.winner)} gagnent.`
          : `Abandon : les ${name(g.winner)} gagnent.`,
      stalemate: 'Pat : partie nulle.',
      'draw-fifty': 'Partie nulle (règle des 50 coups).',
      'draw-threefold': 'Partie nulle (triple répétition).',
      'draw-material':
        g.endReason === 'timeout'
          ? 'Temps écoulé, mais l’adversaire ne peut plus mater : partie nulle.'
          : 'Partie nulle (matériel insuffisant).',
      'draw-agreement': 'Partie nulle d’un commun accord.',
      aborted: 'Partie interrompue : un joueur ne s’est pas reconnecté à temps.',
    };
    this.broadcast({
      type: 'game_over',
      code: this.code,
      summary: summary[g.status] ?? 'Partie terminée.',
    });
  }
}

import { randomInt } from 'node:crypto';
import {
  COLOR_NAMES_FR,
  chooseAiMove,
  chooseToken,
  colorsFor,
  createLudoGame,
  restoreLudoGame,
  roll,
  type LudoAiLevel,
  type LudoEvent,
  type LudoColor,
  type LudoGameState,
  type SeatConfig,
} from '@jeux/ludo-core';
import { ludoRoomOptionsSchema, type Seat } from '@jeux/protocol';
import type { RoomSnapshot } from './games/record.js';
import { Room, type GameMessage, type Member } from './rooms.js';

/** Délai avant chaque action de l'IA : laisse aux clients le temps d'animer le lancer et la marche. */
const AI_DELAY_MS = 1300;

/**
 * Salle de Ludo. Les `humans` premières couleurs présentes sont humaines (l'hôte a Rouge, qui
 * commence toujours), les autres sont tenues par l'IA du serveur. La partie démarre dès que le
 * nombre d'humains annoncé est atteint. Le dé est tiré par le serveur (crypto), chaque action
 * validée par ludo-core.
 *
 * Un humain déconnecté plus de 3 min, ou inactif 5 min à son tour, est remplacé par l'IA : seul
 * le type du siège change, les règles déjà appliquées restent intactes.
 */
export class LudoRoom extends Room {
  private readonly colors: LudoColor[];
  private readonly humanColors: LudoColor[];
  private readonly aiLevel: LudoAiLevel;
  private readonly fullRanking: boolean;
  private match: LudoGameState | null = null;
  /** Tous les événements depuis le début (l'état n'en garde que les 200 derniers). */
  private allEvents: LudoEvent[] = [];
  private readonly rawOptions: unknown;
  private aiTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(code: string, rawOptions: unknown) {
    super(code, 'ludo');
    const options = ludoRoomOptionsSchema.parse(rawOptions);
    this.rawOptions = options;
    this.colors = colorsFor(options.playerCount);
    this.humanColors = this.colors.slice(0, options.humans);
    this.aiLevel = options.aiLevel;
    this.fullRanking = options.fullRanking;
  }

  protected humanSeats(): Seat[] {
    return this.humanColors;
  }

  protected override aiSeats(): Seat[] {
    if (!this.match) return this.colors.filter((c) => !this.humanColors.includes(c));
    return this.match.players.filter((p) => p.type === 'ai').map((p) => p.color);
  }

  protected seatName(seat: Seat): string {
    return COLOR_NAMES_FR[seat as LudoColor] ?? String(seat);
  }

  protected start(): void {
    const seats: SeatConfig[] = this.colors.map((color) =>
      this.humanColors.includes(color)
        ? { color, type: 'remote' }
        : { color, type: 'ai', aiLevel: this.aiLevel },
    );
    this.match = createLudoGame({
      id: this.code,
      mode: 'online',
      playerCount: this.colors.length as 2 | 3 | 4,
      seats,
      fullRanking: this.fullRanking,
    });
    this.collectEvents(this.match);
    this.scheduleAi();
  }

  protected gameState(): unknown {
    return this.match;
  }

  protected snapshotOptions(): unknown {
    return this.rawOptions;
  }

  protected override resultMeta(): Record<string, unknown> {
    // Seul contre l'IA (un seul humain) : gains « contre l'ordinateur » (G6).
    return { playerCount: this.colors.length, vsAi: this.humanColors.length === 1 };
  }

  protected override fullEvents(): unknown[] {
    return this.allEvents;
  }

  protected restoreState(snapshot: RoomSnapshot): boolean {
    const game = restoreLudoGame(snapshot.state);
    if (!game || game.phase === 'game-over') return false;
    this.match = game;
    this.allEvents = Array.isArray(snapshot.events)
      ? (snapshot.events as LudoEvent[])
      : [...game.events];
    this.scheduleAi();
    return true;
  }

  /** Ajoute à l'historique complet les événements nouveaux de l'état. */
  private collectEvents(state: LudoGameState): void {
    const last = this.allEvents.at(-1)?.seq ?? 0;
    for (const e of state.events) if (e.seq > last) this.allEvents.push(e);
  }

  protected result() {
    const g = this.match;
    return {
      status: g?.phase === 'game-over' ? 'finished' : 'aborted',
      winner: g?.winner ?? null,
      ranking: g?.rank ?? [],
      plies: g ? g.nextSeq - 1 : 0,
    };
  }

  protected seatToPlay(): Seat | null {
    const g = this.match;
    if (!g || g.phase === 'game-over') return null;
    // Seuls les humains ont un délai d'inactivité ; l'IA joue d'elle-même.
    return g.players.find((p) => p.color === g.currentPlayer)?.type === 'ai'
      ? null
      : g.currentPlayer;
  }

  isOver(): boolean {
    return this.match?.phase === 'game-over';
  }

  handle(member: Member, message: GameMessage): void {
    this.touch();
    const game = this.match;
    if (!game) return this.reject(member, 'game-not-started', 'La partie n’a pas commencé.');
    if (game.phase === 'game-over')
      return this.reject(member, 'game-over', 'La partie est terminée.');
    if (game.currentPlayer !== member.seat) {
      return this.reject(member, 'not-your-turn', 'Ce n’est pas ton tour.');
    }
    switch (message.type) {
      case 'ludo_roll': {
        const r = roll(game, randomInt(1, 7)); // dé tiré par le serveur
        if (!r.ok) return this.reject(member, 'wrong-phase', 'Ce n’est pas le moment de lancer.');
        this.update(r.value);
        return;
      }
      case 'ludo_choose_token': {
        const r = chooseToken(game, message.token);
        if (!r.ok) {
          return this.reject(
            member,
            r.error === 'wrong-phase' ? 'wrong-phase' : 'illegal-move',
            'Ce pion ne peut pas jouer.',
          );
        }
        this.update(r.value);
        return;
      }
      default:
        return this.reject(member, 'not-allowed', 'Action impossible dans une partie de Ludo.');
    }
  }

  protected onSeatLost(member: Member): void {
    const game = this.match;
    this.removeMember(member);
    if (!game || game.phase === 'game-over') return;
    // Le siège passe à l'IA : seul le type du joueur change.
    this.match = {
      ...game,
      players: game.players.map((p) =>
        p.color === member.seat ? { ...p, type: 'ai', aiLevel: this.aiLevel } : p,
      ),
    };
    this.broadcast({ type: 'seat_replaced_by_ai', seat: member.seat });
    this.scheduleAi();
  }

  private update(next: LudoGameState): void {
    this.match = next;
    this.collectEvents(next);
    this.afterChange();
    if (next.phase === 'game-over') this.announceEnd();
    else this.scheduleAi();
  }

  /** Si c'est à une IA de jouer, elle lance ou choisit après un court délai. */
  private scheduleAi(): void {
    if (this.aiTimer) clearTimeout(this.aiTimer);
    this.aiTimer = null;
    const g = this.match;
    if (!g || g.phase === 'game-over' || this.disposed) return;
    const player = g.players.find((p) => p.color === g.currentPlayer);
    if (player?.type !== 'ai') return;
    this.aiTimer = setTimeout(() => {
      this.aiTimer = null;
      const now = this.match;
      if (!now || now.phase === 'game-over' || this.disposed) return;
      if (now.phase === 'rolling') {
        const r = roll(now, randomInt(1, 7));
        if (r.ok) this.update(r.value);
      } else {
        const move = chooseAiMove(now, player.aiLevel ?? 'normal');
        const r = move ? chooseToken(now, move.token) : null;
        if (r?.ok) this.update(r.value);
      }
    }, AI_DELAY_MS);
  }

  private announceEnd(): void {
    const g = this.match;
    if (!g?.winner) return;
    const ranking =
      g.rank.length > 1
        ? ` Classement : ${g.rank.map((c, i) => `${i + 1}. ${COLOR_NAMES_FR[c]}`).join(', ')}.`
        : '';
    this.broadcast({
      type: 'game_over',
      code: this.code,
      summary: `${COLOR_NAMES_FR[g.winner]} gagne la partie.${ranking}`,
    });
  }

  override dispose(): void {
    super.dispose();
    if (this.aiTimer) clearTimeout(this.aiTimer);
  }
}

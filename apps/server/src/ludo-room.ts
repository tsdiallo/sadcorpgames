import { randomInt } from 'node:crypto';
import {
  COLOR_NAMES_FR,
  DIE_SEED_MAX,
  chooseAiMove,
  chooseToken,
  colorsFor,
  createLudoGame,
  resignPlayer,
  restoreLudoGame,
  roll,
  type LudoAiLevel,
  type LudoEvent,
  type LudoColor,
  type LudoGameState,
  type SeatConfig,
} from '@jeux/ludo-core';
import { TIMINGS, ludoRoomOptionsSchema, type Seat, type SeatInfo } from '@jeux/protocol';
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
 * Joueur absent ou inactif à son tour (connecté ou non) : après le délai choisi à la création
 * (30 s, 1 min, 2 min), l'ordinateur joue pour lui — il est prévenu 10 s avant et reprend la main
 * dès qu'il revient ou agit. Avec « jamais », on l'attend ; s'il est déconnecté depuis 2 min, un
 * autre joueur peut confier son siège à l'ordinateur pour que la partie ne reste pas bloquée.
 * « Quitter » laisse définitivement la place à l'ordinateur ; « Abandonner » retire le joueur du
 * classement. Seul le type du siège change : les règles déjà appliquées restent intactes.
 */
export class LudoRoom extends Room {
  private readonly colors: LudoColor[];
  private readonly humanColors: LudoColor[];
  /** Lot 3 : lancement par le créateur ; chacun choisit librement sa couleur avant. */
  private readonly mode: 'auto' | 'host';
  private readonly humans: number;
  /** Couleurs tenues par des humains au lancement (mode `host`). */
  private launched: LudoColor[] = [];
  private readonly aiLevel: LudoAiLevel;
  private readonly fullRanking: boolean;
  private match: LudoGameState | null = null;
  /** Tous les événements depuis le début (l'état n'en garde que les 200 derniers). */
  private allEvents: LudoEvent[] = [];
  private readonly rawOptions: unknown;
  private aiTimer: ReturnType<typeof setTimeout> | null = null;
  /** Délai d'inactivité avant que l'ordinateur joue pour un humain (ms), ou null : jamais. */
  private readonly takeoverAfter: number | null;
  /** Sièges humains joués pour le moment par l'ordinateur (le joueur peut reprendre la main). */
  private readonly autoplay = new Set<LudoColor>();
  private takeoverTimer: ReturnType<typeof setTimeout> | null = null;
  private takeoverWarnTimer: ReturnType<typeof setTimeout> | null = null;
  /** Lot 3 : minuteur de chaque décision (ms), ou null. À zéro, le serveur joue ce coup-là. */
  private readonly decisionMs: number | null;
  private decision: { key: string; seat: LudoColor; deadline: number } | null = null;
  private decisionTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(code: string, rawOptions: unknown) {
    super(code, 'ludo');
    const options = ludoRoomOptionsSchema.parse(rawOptions);
    this.rawOptions = options;
    this.colors = colorsFor(options.playerCount);
    this.humanColors = this.colors.slice(0, options.humans);
    this.aiLevel = options.aiLevel;
    this.fullRanking = options.fullRanking;
    this.takeoverAfter = options.aiTakeover === 'never' ? null : options.aiTakeover * 1000;
    this.mode = options.startMode;
    this.humans = options.humans;
    this.decisionMs = options.turnTimer === 'none' ? null : options.turnTimer * 1000;
  }

  protected humanSeats(): Seat[] {
    if (this.mode === 'auto') return this.humanColors;
    // Avant le lancement, toutes les couleurs peuvent être prises ; après, celles des humains.
    return this.started ? this.launched : this.colors;
  }

  protected override capacity(): number {
    return this.humans;
  }

  protected override startMode(): 'auto' | 'host' {
    return this.mode;
  }

  /** Couleurs humaines de la partie (au lancement, selon le mode). */
  private humanSet(): LudoColor[] {
    return this.mode === 'auto' ? this.humanColors : this.launched;
  }

  protected override aiSeats(): Seat[] {
    if (!this.match) {
      return this.mode === 'auto' ? this.colors.filter((c) => !this.humanColors.includes(c)) : [];
    }
    return this.match.players.filter((p) => p.type === 'ai').map((p) => p.color);
  }

  protected seatName(seat: Seat): string {
    return COLOR_NAMES_FR[seat as LudoColor] ?? String(seat);
  }

  protected start(): void {
    if (this.mode === 'host') {
      const taken = new Set(this.members.map((m) => m.seat));
      this.launched = this.colors.filter((c) => taken.has(c));
    }
    const humans = this.humanSet();
    const seats: SeatConfig[] = this.colors.map((color) =>
      humans.includes(color)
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
    return { playerCount: this.colors.length, vsAi: this.humanSet().length === 1 };
  }

  protected override fullEvents(): unknown[] {
    return this.allEvents;
  }

  protected restoreState(snapshot: RoomSnapshot): boolean {
    const game = restoreLudoGame(snapshot.state);
    if (!game || game.phase === 'game-over') return false;
    this.match = game;
    // Un humain encore membre mais joué par l'ordinateur était en reprise automatique.
    const humans = new Set(snapshot.members.map((m) => m.seat));
    if (this.mode === 'host') this.launched = this.colors.filter((c) => humans.has(c));
    for (const p of game.players)
      if (p.type === 'ai' && humans.has(p.color)) this.autoplay.add(p.color);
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
    if (!this.match) return this.reject(member, 'game-not-started', 'La partie n’a pas commencé.');
    if (this.match.phase === 'game-over')
      return this.reject(member, 'game-over', 'La partie est terminée.');
    // Toute action du joueur lui rend la main si l'ordinateur jouait pour lui.
    if (message.type !== 'hand_to_ai') this.restoreControl(member);
    const game = this.match;
    if (message.type === 'resume_control') return;
    if (message.type === 'resign') {
      const r = resignPlayer(game, member.seat as LudoColor);
      if (!r.ok) return this.reject(member, 'not-allowed', 'Tu ne joues plus dans cette partie.');
      this.update(r.value);
      return;
    }
    if (message.type === 'hand_to_ai') return this.handToAi(member, message.seat);
    if (game.currentPlayer !== member.seat) {
      return this.reject(member, 'not-your-turn', 'Ce n’est pas ton tour.');
    }
    switch (message.type) {
      case 'ludo_roll': {
        // Dé tiré par le serveur, avec la graine de son animation : tous les joueurs voient le même lancer.
        const r = roll(game, randomInt(1, 7), dieSeed());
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

  /** « Jamais » : un joueur déconnecté depuis 2 min peut être confié à l'ordinateur. */
  private handToAi(member: Member, seat: LudoColor): void {
    const target = this.members.find((m) => m.seat === seat);
    if (this.takeoverAfter !== null || !target || target === member) {
      return this.reject(member, 'not-allowed', 'Ce siège ne peut pas être confié à l’ordinateur.');
    }
    if (this.autoplay.has(seat)) return; // déjà fait par un autre joueur
    const away = target.conn === null ? target.awaySince : null;
    const left = away === null ? Infinity : away + TIMINGS.handOverAfter - Date.now();
    if (left > 0) {
      return this.reject(
        member,
        'not-allowed',
        away === null
          ? `${this.seatName(seat)} est là : on continue ensemble.`
          : `On attend encore ${Math.ceil(left / 1000)} s avant de confier sa place.`,
      );
    }
    this.takeOver(target);
  }

  /** L'ordinateur joue pour ce joueur jusqu'à son retour (le siège reste le sien). */
  private takeOver(member: Member): void {
    const game = this.match;
    const color = member.seat as LudoColor;
    if (!game || game.phase === 'game-over' || this.autoplay.has(color)) return;
    this.autoplay.add(color);
    this.match = {
      ...game,
      players: game.players.map((p) =>
        p.color === color ? { ...p, type: 'ai', aiLevel: this.aiLevel } : p,
      ),
    };
    this.broadcast({ type: 'seat_replaced_by_ai', seat: color });
    this.broadcastRoomState();
    this.afterChange();
    this.scheduleAi();
  }

  /** Le joueur reprend la main : l'ordinateur ne joue plus pour lui. */
  private restoreControl(member: Member): void {
    const game = this.match;
    const color = member.seat as LudoColor;
    if (!game || !this.autoplay.delete(color)) return;
    this.match = {
      ...game,
      players: game.players.map((p) => {
        if (p.color !== color) return p;
        const rest = { ...p, type: 'remote' as const };
        delete rest.aiLevel;
        return rest;
      }),
    };
    this.broadcast({ type: 'seat_restored', seat: color });
    this.broadcastRoomState();
    this.afterChange();
    this.scheduleAi(); // annule un coup de l'ordinateur prévu pour ce joueur
  }

  protected override onMemberBack(member: Member): void {
    this.restoreControl(member);
  }

  protected override losesSeatAfterGrace(): boolean {
    return false;
  }

  protected override awayInfo(): { handOverAfterSeconds?: number } {
    return this.takeoverAfter === null
      ? { handOverAfterSeconds: Math.round(TIMINGS.handOverAfter / 1000) }
      : {};
  }

  protected override seatExtras(seat: Seat): Partial<SeatInfo> {
    return this.autoplay.has(seat as LudoColor) ? { autoplay: true } : {};
  }

  /**
   * Délai d'inactivité du joueur au trait, connecté ou non : avertissement 10 s avant, puis
   * l'ordinateur joue pour lui. Relancé à chaque action.
   */
  protected override armTurnTimer(): void {
    this.armDecision();
    if (this.takeoverTimer) clearTimeout(this.takeoverTimer);
    if (this.takeoverWarnTimer) clearTimeout(this.takeoverWarnTimer);
    this.takeoverTimer = this.takeoverWarnTimer = null;
    const after = this.takeoverAfter;
    const seat = this.seatToPlay();
    if (after === null || !seat || this.disposed || this.isOver()) return;
    const member = this.members.find((m) => m.seat === seat);
    if (!member) return;
    const warning = Math.min(TIMINGS.aiTakeoverWarning, after);
    this.takeoverWarnTimer = setTimeout(() => {
      this.takeoverWarnTimer = null;
      if (this.seatToPlay() !== seat) return;
      this.broadcast({
        type: 'inactivity_warning',
        seat,
        secondsLeft: Math.round(warning / 1000),
      });
    }, after - warning);
    this.takeoverTimer = setTimeout(() => {
      this.takeoverTimer = null;
      if (!this.disposed && this.seatToPlay() === seat) this.takeOver(member);
    }, after);
  }

  // -------------------------------------------------------------------------
  // Minuteur de décision (option) : lancer le dé, ou choisir le pion

  /**
   * (Re)lance le minuteur quand un humain doit décider. Le délai n'est pas remis à zéro par un
   * événement étranger (reconnexion d'un autre joueur) : seulement à chaque nouvelle décision.
   */
  private armDecision(): void {
    const g = this.match;
    const seat = this.seatToPlay() as LudoColor | null;
    const human =
      g &&
      seat &&
      g.phase !== 'game-over' &&
      !this.autoplay.has(seat) &&
      g.players.find((p) => p.color === seat)?.type !== 'ai';
    if (this.decisionMs === null || !g || !seat || !human || this.disposed) {
      this.clearDecision();
      return;
    }
    const key = `${seat}:${g.phase}:${g.nextSeq}`;
    if (this.decision?.key === key) return;
    if (this.decisionTimer) clearTimeout(this.decisionTimer);
    this.decision = { key, seat, deadline: Date.now() + this.decisionMs };
    this.decisionTimer = setTimeout(() => this.decisionExpired(key), this.decisionMs);
    this.broadcast(this.timerMessage());
  }

  private clearDecision(): void {
    if (this.decisionTimer) clearTimeout(this.decisionTimer);
    this.decisionTimer = null;
    if (this.decision) {
      this.decision = null;
      this.broadcast(this.timerMessage());
    }
  }

  private timerMessage() {
    const d = this.decision;
    return {
      type: 'turn_timer' as const,
      seat: d?.seat ?? null,
      remainingMs: d ? Math.max(0, Math.round(d.deadline - Date.now())) : 0,
      totalMs: this.decisionMs ?? 0,
    };
  }

  /** Temps écoulé : le serveur joue cette décision-là ; le joueur garde la main pour la suite. */
  private decisionExpired(key: string): void {
    this.decisionTimer = null;
    const g = this.match;
    if (!g || this.disposed || this.decision?.key !== key) return;
    this.decision = null;
    if (g.phase === 'rolling') {
      const r = roll(g, randomInt(1, 7), dieSeed());
      if (r.ok) this.update(r.value);
    } else if (g.phase !== 'game-over') {
      const move = chooseAiMove(g, this.aiLevel);
      const r = move ? chooseToken(g, move.token) : null;
      if (r?.ok) this.update(r.value);
    }
  }

  protected override sendState(member: Member): void {
    super.sendState(member);
    if (this.decision) member.conn?.send(this.timerMessage());
  }

  /** « Quitter » : la place revient définitivement à l'ordinateur. */
  protected onSeatLost(member: Member): void {
    const game = this.match;
    this.autoplay.delete(member.seat as LudoColor);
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
        const r = roll(now, randomInt(1, 7), dieSeed());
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

  /**
   * Revanche au Ludo : le premier joueur tourne. Chaque humain prend la couleur qui précède la
   * sienne dans l'ordre du jeu : celui qui jouait en deuxième commence.
   */
  protected rematchSeats(): Map<Member, Seat> {
    const pool = this.mode === 'auto' ? this.humanColors : this.colors;
    return new Map(
      this.members.map((m) => {
        const i = pool.indexOf(m.seat as LudoColor);
        return [m, i < 0 ? m.seat : (pool[(i - 1 + pool.length) % pool.length] ?? m.seat)];
      }),
    );
  }

  protected override summaryMoves(): number {
    return this.allEvents.filter((e) => e.type === 'roll').length;
  }

  protected resetMatch(): void {
    if (this.aiTimer) clearTimeout(this.aiTimer);
    if (this.takeoverTimer) clearTimeout(this.takeoverTimer);
    if (this.takeoverWarnTimer) clearTimeout(this.takeoverWarnTimer);
    this.aiTimer = null;
    this.takeoverTimer = null;
    this.takeoverWarnTimer = null;
    this.clearDecision();
    this.autoplay.clear();
    this.match = null;
    this.allEvents = [];
    this.launched = [];
  }

  override dispose(): void {
    super.dispose();
    if (this.aiTimer) clearTimeout(this.aiTimer);
    if (this.takeoverTimer) clearTimeout(this.takeoverTimer);
    if (this.takeoverWarnTimer) clearTimeout(this.takeoverWarnTimer);
    if (this.decisionTimer) clearTimeout(this.decisionTimer);
  }
}

/** Graine d'animation du dé (tirée par le serveur, comme la valeur). */
function dieSeed(): number {
  return randomInt(0, DIE_SEED_MAX);
}

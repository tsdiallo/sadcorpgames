import type { ChessClockMode } from '@jeux/protocol';

type Color = 'w' | 'b';

/** Réglages des pendules : temps de départ et ajout par coup (ms). */
const SETTINGS: Record<Exclude<ChessClockMode, 'none'>, { base: number; increment: number }> = {
  '10+0': { base: 10 * 60_000, increment: 0 },
  '3+2': { base: 3 * 60_000, increment: 2_000 },
  // Correspondance : 24 h pour chaque coup, le temps ne s'accumule pas.
  'corr-24h': { base: 24 * 3_600_000, increment: 0 },
};

export interface ClockSnapshot {
  mode: ChessClockMode;
  remaining: Record<Color, number>;
  running: Color | null;
  /** Heure (ms, serveur) où le camp `running` a commencé à réfléchir. */
  since: number;
}

/**
 * Pendule d'échecs tenue par le serveur. Le temps du camp au trait s'écoule depuis `since` ; au
 * coup, il est décompté puis l'incrément ajouté (correspondance : remis à 24 h pour l'adversaire).
 */
export class ChessClock {
  readonly mode: Exclude<ChessClockMode, 'none'>;
  private remaining: Record<Color, number>;
  private running: Color | null = null;
  private since = 0;

  constructor(mode: Exclude<ChessClockMode, 'none'>) {
    this.mode = mode;
    const { base } = SETTINGS[mode];
    this.remaining = { w: base, b: base };
  }

  static restore(s: ClockSnapshot): ChessClock | null {
    if (s.mode === 'none' || !(s.mode in SETTINGS)) return null;
    const c = new ChessClock(s.mode);
    c.remaining = { w: Math.max(0, s.remaining.w), b: Math.max(0, s.remaining.b) };
    c.running = s.running;
    c.since = s.since;
    return c;
  }

  /** Le temps de `color` commence à s'écouler. */
  start(color: Color, now: number): void {
    this.running = color;
    this.since = now;
  }

  stop(now: number): void {
    if (this.running) this.remaining[this.running] = this.left(this.running, now);
    this.running = null;
  }

  /** Temps restant de `color` à l'instant `now`. */
  left(color: Color, now: number): number {
    const r = this.remaining[color];
    return this.running === color ? Math.max(0, r - (now - this.since)) : r;
  }

  /** Le camp au trait a-t-il dépassé son temps ? */
  flagged(now: number): Color | null {
    return this.running && this.left(this.running, now) <= 0 ? this.running : null;
  }

  /** Coup joué par `color` à `now` : son temps est arrêté, l'incrément ajouté, l'autre démarre. */
  moved(color: Color, now: number): void {
    const { base, increment } = SETTINGS[this.mode];
    const other: Color = color === 'w' ? 'b' : 'w';
    this.remaining[color] = this.left(color, now) + increment;
    if (this.mode === 'corr-24h') this.remaining[other] = base;
    this.start(other, now);
  }

  /** Délai avant la chute du drapeau du camp au trait (ms), ou null si rien ne court. */
  msToFlag(now: number): number | null {
    return this.running ? this.left(this.running, now) : null;
  }

  view(now: number): { remaining: Record<Color, number>; running: Color | null } {
    return {
      remaining: { w: Math.round(this.left('w', now)), b: Math.round(this.left('b', now)) },
      running: this.running,
    };
  }

  snapshot(now: number): ClockSnapshot {
    return {
      mode: this.mode,
      remaining: { w: this.left('w', now), b: this.left('b', now) },
      running: this.running,
      since: now,
    };
  }
}

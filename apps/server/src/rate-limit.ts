/**
 * Limitation de débit par clé (adresse IP) : seau à jetons.
 * - messages de jeu : 20 par seconde ;
 * - création / jointure de salle : 6 par minute (rafale de 6).
 */
interface Bucket {
  tokens: number;
  updatedAt: number;
}

export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    /** Capacité (rafale maximale). */
    private readonly capacity: number,
    /** Jetons regagnés par seconde. */
    private readonly refillPerSecond: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Consomme un jeton ; false si la clé a dépassé son débit. */
  take(key: string): boolean {
    const t = this.now();
    const b = this.buckets.get(key) ?? { tokens: this.capacity, updatedAt: t };
    b.tokens = Math.min(
      this.capacity,
      b.tokens + ((t - b.updatedAt) / 1000) * this.refillPerSecond,
    );
    b.updatedAt = t;
    const allowed = b.tokens >= 1;
    if (allowed) b.tokens -= 1;
    this.buckets.set(key, b);
    return allowed;
  }

  /** Oublie les clés pleines depuis longtemps (appelé périodiquement). */
  sweep(): void {
    const t = this.now();
    for (const [key, b] of this.buckets) {
      const full = b.tokens + ((t - b.updatedAt) / 1000) * this.refillPerSecond >= this.capacity;
      if (full) this.buckets.delete(key);
    }
  }

  get size(): number {
    return this.buckets.size;
  }
}

export const createGameLimiter = (now?: () => number): RateLimiter => new RateLimiter(20, 20, now);
export const createRoomLimiter = (now?: () => number): RateLimiter =>
  new RateLimiter(6, 6 / 60, now);

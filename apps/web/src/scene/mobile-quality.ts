export const MOBILE_PIXEL_RATIO_CAP = 1.5;
const WINDOW = 30;
const RECOVERY_WINDOWS = 6;

/** N'échantillonne que les intervalles entre deux images demandées à pleine cadence. */
export class AnimationQuality {
  private previous: number | undefined;
  private intervals: number[] = [];
  private samples = 0;
  private healthy = 0;
  degraded = false;

  get fps(): number {
    if (!this.intervals.length) return 0;
    return (1000 * this.intervals.length) / this.intervals.reduce((a, b) => a + b, 0);
  }

  /** Une attente entre deux coups ne mesure pas la vitesse de rendu. */
  pause(): void {
    this.previous = undefined;
  }

  /** Renvoie une nouvelle densité uniquement si un redimensionnement est nécessaire. */
  frame(now: number, ratio: number, mobileLimit: number | null): number | undefined {
    const last = this.previous;
    this.previous = now;
    if (last === undefined) return;
    const dt = now - last;
    if (dt <= 0 || dt > 250) return;
    this.intervals.push(dt);
    if (this.intervals.length > WINDOW) this.intervals.shift();
    if (++this.samples < WINDOW) return;
    this.samples = 0;
    if (mobileLimit === null) return;

    // Un palier par fenêtre lente, remontée plus prudente pour éviter les oscillations.
    const fps = this.fps;
    this.healthy = fps >= 50 ? this.healthy + 1 : 0;
    if (fps < 30) {
      this.degraded = true;
      return ratio > 1.25 ? 1.25 : ratio > 1 ? 1 : undefined;
    }
    if (this.degraded && this.healthy >= RECOVERY_WINDOWS) {
      this.healthy = 0;
      const next = Math.min(mobileLimit, ratio < 1.25 ? 1.25 : MOBILE_PIXEL_RATIO_CAP);
      this.degraded = next < mobileLimit;
      if (next > ratio) return next;
    }
  }
}

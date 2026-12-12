// Le dé perd de la vitesse horizontale à chaque contact, sans freinage en plein vol.
const rebounds = [
  [0.36, 0.62, 0.55, 0.68, 0.91],
  [0.62, 0.8, 0.2, 0.91, 0.98],
  [0.8, 0.9, 0.06, 0.98, 1],
] as const;

export function dieFlight(t: number): { height: number; travel: number } {
  if (t < 0.36) return { height: 2.2 * (1 - (t / 0.36) ** 2), travel: (0.68 * t) / 0.36 };
  for (const [a, b, peak, from, to] of rebounds) {
    if (t < b) {
      const u = (t - a) / (b - a);
      return { height: 4 * peak * u * (1 - u), travel: from + (to - from) * u };
    }
  }
  return { height: 0, travel: 1 };
}

/** Retour dans l'écurie avec un rebond court, proportionné à la distance parcourue. */
export function captureHeight(t: number, distance: number): number {
  const lift = Math.min(1.8, 0.55 + distance * 0.14);
  const u = t < 0.8 ? t / 0.8 : (t - 0.8) / (1 - 0.8);
  return 4 * u * (1 - u) * lift * (t < 0.8 ? 1 : 0.09);
}

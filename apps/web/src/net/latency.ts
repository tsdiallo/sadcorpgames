/**
 * Mesure de latence de bout en bout (lot 3) : de l'envoi d'une action chez le joueur A jusqu'à
 * l'affichage du nouvel état chez le joueur B. Tout est ramené à l'heure du serveur (décalages
 * d'horloge estimés par le ping), et découpé en trois tronçons :
 *  - montée : envoi chez A → réception par le serveur ;
 *  - serveur : réception → diffusion (validation, règles) ;
 *  - descente : diffusion → image affichée chez B (réseau + rendu).
 * Le temps de réflexion n'y entre jamais : la mesure commence au moment où A envoie son coup.
 * Les chiffres restent dans cet onglet (diagnostic `?debug=1`, ou `window.__latency`).
 */

export interface LatencySample {
  up: number;
  server: number;
  down: number;
  total: number;
}

const MAX = 500;
const samples: LatencySample[] = [];

export function recordLatency(
  trace: { t0: number; t1: number; t2: number },
  shownAtServerTime: number,
): LatencySample | null {
  const s: LatencySample = {
    up: trace.t1 - trace.t0,
    server: trace.t2 - trace.t1,
    down: shownAtServerTime - trace.t2,
    total: shownAtServerTime - trace.t0,
  };
  // Horloges mal estimées (premier ping pas encore reçu) : échantillon écarté.
  if (s.total < 0 || s.total > 60_000) return null;
  samples.push(s);
  if (samples.length > MAX) samples.shift();
  return s;
}

/** Centile p (0–100) d'une liste, par la méthode du rang le plus proche. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] ?? NaN;
}

export interface LatencySummary {
  n: number;
  p50: LatencySample;
  p95: LatencySample;
}

export function latencySummary(list: readonly LatencySample[] = samples): LatencySummary | null {
  if (list.length === 0) return null;
  const at = (p: number): LatencySample => ({
    up: percentile(
      list.map((s) => s.up),
      p,
    ),
    server: percentile(
      list.map((s) => s.server),
      p,
    ),
    down: percentile(
      list.map((s) => s.down),
      p,
    ),
    total: percentile(
      list.map((s) => s.total),
      p,
    ),
  });
  return { n: list.length, p50: at(50), p95: at(95) };
}

export function clearLatency(): void {
  samples.length = 0;
}

declare global {
  interface Window {
    __latency?: { summary: () => LatencySummary | null; samples: LatencySample[] };
  }
}
if (typeof window !== 'undefined') {
  window.__latency = { summary: () => latencySummary(), samples };
}

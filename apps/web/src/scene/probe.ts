/**
 * Sonde de réactivité (Lot 1 réactivité) : mesure, sur l'appareil du joueur, le temps entre le
 * relâché d'un tap sur le plateau et l'image qui en montre l'effet.
 *
 * - `feedback` : tap → première image qui montre un retour (sélection, cases jouables, pion visé) ;
 * - `move` : tap qui joue → première image où la pièce ou le pion part (hors réseau en ligne : le
 *   coup est affiché avant la réponse du serveur).
 *
 * L'image est attendue par deux `requestAnimationFrame` : borne haute prudente (jusqu'à une image
 * de plus que la réalité). Rien n'est envoyé nulle part ; les mesures sont lisibles dans la console
 * et par les tests Playwright via `window.__jeuxProbe` quand le mode diagnostic est actif
 * (`?debug=1`).
 */
export type ProbeKind = 'feedback' | 'move';
/** Mesure côté logique (sans attendre l'image) : `logic-feedback`, `logic-move`. */
type SampleKind = ProbeKind | `logic-${ProbeKind}`;

const MAX_SAMPLES = 200;
const samples: Record<SampleKind, number[]> = {
  feedback: [],
  move: [],
  'logic-feedback': [],
  'logic-move': [],
};

function push(kind: SampleKind, value: number): void {
  const list = samples[kind];
  list.push(value);
  if (list.length > MAX_SAMPLES) list.shift();
}
/** Relâché du dernier tap (horloge `performance.now`) ; consommé par chaque type de mesure. */
let tapAt: Record<ProbeKind, number | null> = { feedback: null, move: null };

/** Un tap vient d'être relâché sur le plateau (`timeStamp` de l'événement pointeur). */
export function noteTap(at: number = performance.now()): void {
  tapAt = { feedback: at, move: at };
}

/** L'effet d'un tap vient d'être demandé : la mesure se ferme à l'image qui le montre. */
export function noteEffect(kind: ProbeKind): void {
  const start = tapAt[kind];
  if (start === null) return;
  tapAt[kind] = null;
  push(`logic-${kind}`, performance.now() - start);
  if (typeof requestAnimationFrame !== 'function') return;
  requestAnimationFrame(() => requestAnimationFrame(() => push(kind, performance.now() - start)));
}

/** Le tap n'a pas produit cet effet : la mesure en attente est abandonnée. */
export function cancelEffect(kind: ProbeKind): void {
  tapAt[kind] = null;
}

/** Percentile (0–100) d'une série ; null si elle est vide. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i] ?? null;
}

export function probeSummary(): Record<
  ProbeKind,
  { n: number; p50: number | null; p95: number | null }
> {
  const sum = (k: ProbeKind) => ({
    n: samples[k].length,
    p50: percentile(samples[k], 50),
    p95: percentile(samples[k], 95),
  });
  return { feedback: sum('feedback'), move: sum('move') };
}

export function resetProbe(): void {
  for (const k of Object.keys(samples) as SampleKind[]) samples[k] = [];
  tapAt = { feedback: null, move: null };
}

/** Accès de test : points écran des cases / pions de la vue en cours. */
export interface ProbeTarget {
  /** Point écran (coordonnées client) d'une case d'échecs ou d'un pion de Ludo. */
  point(key: string): { x: number; y: number } | null;
}

let target: ProbeTarget | null = null;

/** La vue 3D en cours s'inscrit (et se désinscrit avec `null`). */
export function setProbeTarget(t: ProbeTarget | null): void {
  target = t;
}

function debugEnabled(): boolean {
  try {
    return (
      new URLSearchParams(location.search).get('debug') === '1' ||
      sessionStorage.getItem('boardgames:debug') === '1'
    );
  } catch {
    return false;
  }
}

if (typeof window !== 'undefined' && debugEnabled()) {
  (window as unknown as { __jeuxProbe: unknown }).__jeuxProbe = {
    summary: probeSummary,
    samples: () => structuredClone(samples),
    reset: resetProbe,
    point: (key: string) => target?.point(key) ?? null,
  };
}

/**
 * Vibration légère (téléphones qui la proposent). Sans effet ailleurs, et jamais plus de 60 ms :
 * un simple accent tactile, pas une alerte.
 */
export function haptic(ms: number): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  // Sans geste de l'utilisateur, le navigateur refuse (et le note en console) : inutile d'essayer.
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  try {
    navigator.vibrate(Math.max(1, Math.min(60, Math.round(ms))));
  } catch {
    // Certains navigateurs refusent la vibration sans geste récent : sans importance.
  }
}

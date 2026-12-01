/**
 * Région ARIA live « polie » unique (déclarée dans index.html).
 * On vide puis on réécrit le texte pour que deux annonces identiques soient relues.
 */
let timer: number | undefined;

export function announce(message: string): void {
  const region = document.getElementById('live');
  if (!region) return;
  region.textContent = '';
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    region.textContent = message;
  }, 30);
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

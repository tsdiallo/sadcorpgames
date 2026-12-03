import { readJson, writeJson } from '../persist/storage';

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

const REDUCED_MOTION_KEY = 'settings:reducedMotion';

/**
 * Réduire les animations : préférence du système, OU choix « Réduire les mouvements » du compte
 * (recopié localement pour s'appliquer aussi avant la connexion au serveur).
 */
export function prefersReducedMotion(): boolean {
  return (
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
    readJson(REDUCED_MOTION_KEY) === true
  );
}

export function setAccountReducedMotion(on: boolean): void {
  writeJson(REDUCED_MOTION_KEY, on);
  // Les micro-animations CSS suivent aussi le choix du compte (classe sur <html>).
  document.documentElement.classList.toggle('reduce-motion', prefersReducedMotion());
}

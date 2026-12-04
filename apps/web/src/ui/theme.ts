import { prefersReducedMotion } from '../a11y/live';
import { readJson, writeJson } from '../persist/storage';

/**
 * Thème clair / sombre. Sombre par défaut ; le choix est mémorisé localement.
 * Le thème est porté par l'attribut `data-theme` de <html> (variables CSS) ; les scènes 3D
 * écoutent l'événement `themechange` pour reprendre leur fond (`sceneBackdrop`).
 */
export type Theme = 'dark' | 'light';

const KEY = 'settings:theme';
const EVENT = 'themechange';

export function getTheme(): Theme {
  return document.documentElement.dataset['theme'] === 'light' ? 'light' : 'dark';
}

/** Applique le thème mémorisé (appelé au démarrage, avant le premier rendu). */
export function initTheme(): void {
  const saved = readJson(KEY);
  applyTheme(saved === 'light' ? 'light' : 'dark', false);
  initGlass();
}

export function applyTheme(theme: Theme, persist = true): void {
  document.documentElement.dataset['theme'] = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  meta?.setAttribute('content', theme === 'light' ? '#f5ede1' : '#14110f');
  const scheme = document.querySelector('meta[name="color-scheme"]');
  scheme?.setAttribute('content', theme);
  if (persist) writeJson(KEY, theme);
  window.dispatchEvent(new CustomEvent(EVENT, { detail: theme }));
}

export function toggleTheme(): Theme {
  const next: Theme = getTheme() === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  return next;
}

export function onThemeChange(listener: (theme: Theme) => void): () => void {
  const handler = (ev: Event): void => listener((ev as CustomEvent<Theme>).detail);
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}

// ---------------------------------------------------------------------------
// Verre dépoli : repli sans flou (classe `no-blur` sur <html>)

export interface DeviceHints {
  deviceMemory?: number | undefined;
  hardwareConcurrency?: number | undefined;
}

/**
 * Appareil faible : 4 Go de mémoire ou moins, ou 4 cœurs ou moins. Une valeur absente (Safari ne
 * donne pas `deviceMemory`) ne compte pas comme faible.
 */
export function isWeakDevice(hints: DeviceHints): boolean {
  const memory = hints.deviceMemory;
  const cores = hints.hardwareConcurrency;
  return (
    (memory !== undefined && memory > 0 && memory <= 4) ||
    (cores !== undefined && cores > 0 && cores <= 4)
  );
}

/** Coupe le flou pour le reste de la session (appareil faible, moteur 3D en mode dégradé). */
export function disableBlur(): void {
  document.documentElement.classList.add('no-blur');
}

/** Mouvements réduits (système ou choix du compte) : classe `reduce-motion` sur <html>. */
export function syncReducedMotion(): void {
  document.documentElement.classList.toggle('reduce-motion', prefersReducedMotion());
}

/** Au démarrage : décide du flou selon l'appareil et applique la préférence de mouvement. */
export function initGlass(): void {
  const nav = navigator as Navigator & { deviceMemory?: number };
  if (
    isWeakDevice({ deviceMemory: nav.deviceMemory, hardwareConcurrency: nav.hardwareConcurrency })
  ) {
    disableBlur();
  }
  syncReducedMotion();
}

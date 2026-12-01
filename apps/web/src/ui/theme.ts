import { readJson, writeJson } from '../persist/storage';

/**
 * Thème clair / sombre. Sombre par défaut ; le choix est mémorisé localement.
 * Le thème est porté par l'attribut `data-theme` de <html> (variables CSS) ; les scènes 3D
 * écoutent l'événement `themechange` pour adapter leur fond.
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
}

export function applyTheme(theme: Theme, persist = true): void {
  document.documentElement.dataset['theme'] = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  meta?.setAttribute('content', theme === 'light' ? '#f3f1ec' : '#121419');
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

/** Couleur de fond des scènes 3D, lue dans les variables CSS du thème courant. */
export function sceneBackground(): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue('--scene-bg').trim();
  return value || '#121419';
}

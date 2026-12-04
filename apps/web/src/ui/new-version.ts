import { h } from './dom';

/**
 * Avis « Nouvelle version disponible » : après un déploiement, un onglet resté ouvert (ou
 * l'application installée) garde l'ancien code. On relit index.html de temps en temps et quand
 * l'onglet revient au premier plan ; si le script principal a changé de nom (fichiers hachés du
 * build), un bandeau propose de recharger. Rien n'est rechargé sans clic : une partie en cours
 * n'est jamais interrompue.
 */

/** Script principal référencé par une page (null s'il n'y en a pas). */
export function entryScriptOf(html: string): string | null {
  return /<script[^>]+src="([^"]*\/assets\/index-[^"]+\.js)"/.exec(html)?.[1] ?? null;
}

/** Vrai quand la page publiée référence un autre script principal que celui chargé. */
export function isNewVersion(loaded: string | null, published: string | null): boolean {
  return loaded !== null && published !== null && loaded !== published;
}

const CHECK_EVERY_MS = 5 * 60_000;

export function watchNewVersion(): void {
  const loaded = entryScriptOf(document.documentElement.outerHTML);
  if (!loaded) return; // développement : pas de fichiers hachés
  let shown = false;
  let last = 0;

  const check = async (): Promise<void> => {
    if (shown || Date.now() - last < 60_000) return;
    last = Date.now();
    try {
      // Paramètre reconnu par le service worker : cette lecture ne passe jamais par son cache.
      const res = await fetch('/?version-check=1', { cache: 'no-store' });
      if (!res.ok) return;
      if (isNewVersion(loaded, entryScriptOf(await res.text()))) show();
    } catch {
      // Hors ligne : on réessaiera plus tard.
    }
  };

  const show = (): void => {
    shown = true;
    const close = h(
      'button',
      { class: 'btn btn-small', type: 'button', 'aria-label': 'Plus tard' },
      'Plus tard',
    );
    const banner = h(
      'div',
      { class: 'new-version', role: 'status' },
      h('span', {}, 'Nouvelle version disponible.'),
      h(
        'button',
        {
          class: 'btn btn-small btn-primary',
          type: 'button',
          onclick: () => window.location.reload(),
        },
        'Recharger',
      ),
      close,
    );
    close.addEventListener('click', () => banner.remove());
    document.body.append(banner);
  };

  window.setInterval(() => void check(), CHECK_EVERY_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void check();
  });
}

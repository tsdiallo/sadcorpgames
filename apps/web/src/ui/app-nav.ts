import { h } from './dom';

/**
 * Navigation principale (Lot 2bis) : barre du bas sur téléphone, barre du haut sur ordinateur.
 * Quatre entrées, toujours au même endroit : Jouer, Boutique, Profil (« Connexion » pour un
 * invité), Réglages. Masquée pendant une partie (le plateau garde tout l'écran).
 */
interface NavItem {
  href: string;
  label: string;
  icon: string;
  /** Chemins qui allument cette entrée. */
  match: (path: string) => boolean;
}

const ITEMS: NavItem[] = [
  {
    href: '/',
    label: 'Jouer',
    icon: '🎲',
    match: (p) => p === '/' || p.startsWith('/chess') || p.startsWith('/ludo'),
  },
  { href: '/boutique', label: 'Boutique', icon: '🛍', match: (p) => p.startsWith('/boutique') },
  {
    href: '/compte',
    label: 'Profil',
    icon: '👤',
    match: (p) =>
      ['/compte', '/amis', '/parties', '/succes', '/achats'].some((x) => p.startsWith(x)),
  },
  { href: '/reglages', label: 'Réglages', icon: '⚙', match: (p) => p.startsWith('/reglages') },
];

/** Entrée active pour un chemin (null : aucune, pages légales par exemple). */
export function activeNavHref(path: string): string | null {
  return ITEMS.find((i) => i.match(path))?.href ?? null;
}

export function initAppNav(): void {
  const links = ITEMS.map((item) =>
    h(
      'a',
      { class: 'app-nav-link', href: item.href, 'data-link': true },
      h('span', { class: 'app-nav-icon', 'aria-hidden': 'true' }, item.icon),
      h('span', { class: 'app-nav-label' }, item.label),
    ),
  );
  // Lentille de verre sous l'onglet actif : elle glisse d'un onglet à l'autre (refonte UI).
  const lens = h('span', { class: 'app-nav-lens lg', 'aria-hidden': 'true' });
  const nav = h(
    'nav',
    { class: 'app-nav lg', 'aria-label': 'Navigation principale' },
    lens,
    ...links,
  );
  document.body.append(nav);
  const placeLens = (): void => {
    const current = links.find((l) => l.getAttribute('aria-current') === 'page');
    lens.hidden = !current;
    if (!current) return;
    nav.style.setProperty('--lens-x', `${current.offsetLeft}px`);
    nav.style.setProperty('--lens-w', `${current.offsetWidth}px`);
  };
  window.addEventListener('resize', placeLens);

  const refresh = (): void => {
    const active = activeNavHref(location.pathname);
    ITEMS.forEach((item, i) => {
      const link = links[i];
      if (!link) return;
      if (item.href === active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    placeLens();
  };
  window.addEventListener('app:route', refresh);
  window.addEventListener('popstate', refresh);
  refresh();

  // Invité : « Se connecter » à la place de « Profil ».
  void fetch('/api/auth/get-session', { credentials: 'same-origin' })
    .then((r) => (r.ok ? (r.json() as Promise<{ user?: unknown } | null>) : null))
    .then((data) => {
      const label = links[2]?.querySelector('.app-nav-label');
      if (label && !data?.user) label.textContent = 'Connexion';
    })
    .catch(() => {});
}

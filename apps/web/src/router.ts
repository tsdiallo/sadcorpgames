import { prefersReducedMotion } from './a11y/live';
import { closeAllDialogs } from './ui/dialogs';
import { h, replace } from './ui/dom';

/**
 * Routeur minimal basé sur l'History API : /, /chess, /ludo.
 * Le repli SPA (rechargement sans 404) est assuré côté serveur par Vite (appType 'spa').
 *
 * Chaque écran est monté dans <main> et rend une fonction de démontage qui libère
 * ses ressources (scène 3D, écouteurs). La transition entre écrans est un fondu court
 * (ébauche de l'étape A ; les transitions 3D arrivent à l'étape D).
 */

export interface ScreenContext {
  navigate(path: string): void;
  params: URLSearchParams;
  /** Paramètres de chemin, par exemple { code: 'K7M2XQ' } pour /chess/room/:code. */
  route: Record<string, string>;
}

export interface Screen {
  unmount(): void;
  /** Appelé avant de quitter l'écran via la navigation interne ; false pour rester. */
  canLeave?(): Promise<boolean>;
  /** Transition de sortie (le plateau 3D s'éloigne), jouée pendant le fondu de la page. */
  leave?(): Promise<void>;
}

export type ScreenFactory = (root: HTMLElement, ctx: ScreenContext) => Screen;

export interface Route {
  path: string;
  title: string;
  load: () => Promise<ScreenFactory>;
}

/**
 * Fondu de la page entre deux écrans (240 ms, Lot 2bis-b ; plus la transition 3D de sortie,
 * section 3.3). Une navigation demandée pendant une transition est gardée et jouée ensuite.
 */
const FADE_MS = 240;

export class Router {
  private current: Screen | null = null;
  private navigating = false;
  /** Navigation demandée pendant une transition : jouée dès la fin de celle-ci. */
  private pending: { path: string | null } | null = null;
  private readonly root: HTMLElement;

  constructor(
    root: HTMLElement,
    private readonly routes: Route[],
    private readonly notFound: ScreenFactory,
  ) {
    this.root = root;
    window.addEventListener('popstate', () => {
      if (this.navigating) this.pending = { path: null };
      else void this.render();
    });
    document.addEventListener('click', (ev) => this.onLinkClick(ev));
  }

  start(): Promise<void> {
    return this.render(true);
  }

  async navigate(path: string): Promise<void> {
    if (this.navigating) {
      this.pending = { path };
      return;
    }
    if (this.current?.canLeave && !(await this.current.canLeave())) return;
    if (path !== location.pathname + location.search) history.pushState(null, '', path);
    await this.render();
  }

  private onLinkClick(ev: MouseEvent): void {
    if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
    const link = (ev.target as Element | null)?.closest('a[data-link]');
    if (!(link instanceof HTMLAnchorElement)) return;
    ev.preventDefault();
    void this.navigate(link.getAttribute('href') ?? '/');
  }

  private async render(initial = false): Promise<void> {
    this.navigating = true;
    try {
      if (!initial) {
        this.root.classList.add('is-leaving');
        await Promise.all([
          this.current?.leave?.() ?? Promise.resolve(),
          wait(reducedMotion() ? 0 : FADE_MS),
        ]);
      }
      closeAllDialogs();
      this.current?.unmount();
      this.current = null;

      const path = normalize(location.pathname);
      let routeParams: Record<string, string> = {};
      const route = this.routes.find((r) => {
        const m = matchPath(r.path, path);
        if (m) routeParams = m;
        return m !== null;
      });
      const ctx: ScreenContext = {
        navigate: (p) => void this.navigate(p),
        params: new URLSearchParams(location.search),
        route: routeParams,
      };

      if (!route) {
        document.title = 'Page introuvable — Salle de jeux 3D';
        this.current = this.notFound(this.root, ctx);
      } else {
        document.title = route.title;
        replace(
          this.root,
          h(
            'div',
            { class: 'loader', role: 'status' },
            h('div', { class: 'loader-bar' }),
            'Chargement…',
          ),
        );
        try {
          const factory = await route.load();
          this.current = factory(this.root, ctx);
        } catch (err) {
          console.error(err);
          this.current = errorScreen(
            this.root,
            'Impossible de charger cette page',
            'Vérifie ta connexion puis réessaie. Si le problème persiste, recharge la page.',
          );
        }
      }
    } finally {
      this.root.classList.remove('is-leaving');
      this.navigating = false;
      // Lot 2bis : la barre de navigation suit la page affichée.
      window.dispatchEvent(new CustomEvent('app:route'));
      if (!initial) this.root.focus({ preventScroll: true });
    }
    const next = this.pending;
    this.pending = null;
    if (next?.path) void this.navigate(next.path);
    else if (next) void this.render();
  }
}

/** Écran d'erreur générique, en français, sans trace technique. */
export function errorScreen(root: HTMLElement, title: string, message: string): Screen {
  replace(
    root,
    h(
      'div',
      { class: 'page' },
      h(
        'div',
        { class: 'panel-box error-box', role: 'alert' },
        h('h1', {}, title),
        h('p', {}, message),
        h('a', { class: 'btn btn-primary', href: '/', 'data-link': true }, "Retour à l'accueil"),
      ),
    ),
  );
  return { unmount: () => replace(root) };
}

/** Compare un motif (« /chess/room/:code ») à un chemin ; retourne ses paramètres ou null. */
export function matchPath(pattern: string, path: string): Record<string, string> | null {
  const a = pattern.split('/');
  const b = path.split('/');
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    const p = a[i] ?? '';
    const v = b[i] ?? '';
    if (p.startsWith(':')) {
      if (!v) return null;
      params[p.slice(1)] = decodeURIComponent(v);
    } else if (p !== v) return null;
  }
  return params;
}

function normalize(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

function wait(ms: number): Promise<void> {
  return new Promise((r) => window.setTimeout(r, ms));
}

function reducedMotion(): boolean {
  return prefersReducedMotion();
}

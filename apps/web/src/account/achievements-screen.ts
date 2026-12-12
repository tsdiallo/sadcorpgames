import { levelTitle, mastery } from './titles';
import { ledgerAmount, ledgerLabel, type LedgerEntry } from './ledger-label';
import type { ScreenFactory } from '../router';
import { h, replace } from '../ui/dom';
import { accountApi } from './api';

/**
 * « Succès » (/succes), phase 3 G6 : soldes (Jetons, Éclats — noms de travail), succès par jeu
 * avec progression, derniers gains. Tout est calculé par le serveur à partir de parties qu'il a
 * arbitrées : rien ici ne peut créditer quoi que ce soit. Aucune conversion entre les soldes.
 */
interface Overview {
  rankings?: Record<
    'chess' | 'ludo',
    { rank: number; total: number; games: number; score: number } | null
  >;
  balance: { jetons: number; eclats: number };
  /** Lot 5a : XP totale et niveau (absent d'un serveur plus ancien). */
  progress?: { xp: number; level: number; into: number; span: number };
  achievements: {
    id: string;
    game: 'chess' | 'ludo';
    title: string;
    description: string;
    reward: { jetons: number; eclats: number };
    unlockedAt: string | null;
    target?: number;
    progress?: number;
  }[];
  recent: (LedgerEntry & { at: string })[];
}

const dateFormat = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' });

export const achievementsScreen: ScreenFactory = (root) => {
  let disposed = false;
  const header = h(
    'header',
    { class: 'page-header' },
    h('a', { class: 'btn', href: '/', 'data-link': true }, '← Accueil'),
    h('h1', {}, 'Succès'),
  );
  replace(root, h('div', { class: 'page' }, header, h('p', { class: 'muted' }, 'Chargement…')));

  void (async () => {
    const user = await accountApi.me();
    const res = user ? await fetch('/api/rewards', { credentials: 'same-origin' }) : null;
    if (disposed) return;
    if (!user || !res?.ok) {
      replace(
        root,
        h(
          'div',
          { class: 'page' },
          header,
          h(
            'p',
            { class: 'panel-box' },
            'Les succès et les Jetons demandent un compte, et ne s’obtiennent qu’en parties arbitrées par le serveur (en ligne, ou « partie arbitrée » contre l’ordinateur).',
          ),
          h('a', { class: 'btn btn-primary', href: '/compte', 'data-link': true }, 'Se connecter'),
        ),
      );
      return;
    }
    const data = (await res.json()) as Overview;
    if (disposed) return;
    const rank = data.progress && levelTitle(data.progress.level);
    const section = (game: 'chess' | 'ludo', title: string): HTMLElement => {
      const standing = data.rankings?.[game];
      const list = data.achievements.filter((a) => a.game === game);
      const { done, title: stage, next } = mastery(data.achievements, game);
      return h(
        'section',
        { class: 'panel-box', 'aria-label': title },
        h('h2', {}, `${title} — ${done} / ${list.length}`),
        standing === undefined
          ? null
          : h(
              'p',
              {},
              standing
                ? `Rang ${standing.rank} sur ${standing.total} · ${game === 'chess' ? `Elo ${standing.score}` : `Victoires ${standing.score}`} · Parties jouées ${standing.games}`
                : 'Pas encore classé sur cette période.',
            ),
        h('span', { class: 'badge' }, stage),
        next && next.threshold <= list.length
          ? h(
              'p',
              { class: 'muted' },
              `À ${next.threshold} succès, tu passes au palier « ${next.title} ».`,
            )
          : null,
        h(
          'ul',
          { class: 'achievement-grid' },
          ...list.map((a) =>
            h(
              'li',
              { class: `achievement ${a.unlockedAt ? 'is-unlocked' : 'is-locked'}` },
              h('h3', {}, `${a.unlockedAt ? '🏆' : '🔒'} ${a.title}`),
              h('p', { class: 'muted' }, a.description),
              a.target !== undefined && !a.unlockedAt
                ? h('progress', {
                    class: 'achievement-progress',
                    max: a.target,
                    value: a.progress ?? 0,
                    'aria-label': `Progression : ${a.progress ?? 0} sur ${a.target}`,
                  })
                : null,
              h(
                'p',
                {},
                a.unlockedAt
                  ? `Débloqué le ${dateFormat.format(new Date(a.unlockedAt))}`
                  : a.reward.jetons || a.reward.eclats
                    ? `Récompense : ${a.reward.jetons} Jetons${a.reward.eclats ? ` + ${a.reward.eclats} Éclats` : ''}`
                    : 'Succès d’exploit (sans récompense)',
              ),
            ),
          ),
        ),
      );
    };
    replace(
      root,
      h(
        'div',
        { class: 'page account' },
        header,
        data.progress && rank
          ? h(
              'section',
              { class: 'panel-box level-card', 'aria-label': 'Niveau' },
              h(
                'div',
                { class: 'xp-head' },
                h('strong', { class: 'xp-level' }, `Niveau ${data.progress.level}`),
                h('span', { class: 'muted' }, `${data.progress.xp} XP au total`),
              ),
              h('p', {}, `Titre du profil · ${rank.title}`),
              rank.next
                ? h(
                    'p',
                    { class: 'muted' },
                    `Au niveau ${rank.next.threshold}, tu obtiendras le titre « ${rank.next.title} ».`,
                  )
                : null,
              data.progress.into < data.progress.span
                ? h('progress', {
                    class: 'achievement-progress',
                    max: data.progress.span,
                    value: data.progress.into,
                    'aria-label': `${data.progress.into} sur ${data.progress.span} XP vers le niveau ${data.progress.level + 1}`,
                  })
                : null,
              h(
                'p',
                { class: 'muted xp-count' },
                data.progress.into < data.progress.span
                  ? `${data.progress.into} / ${data.progress.span} XP vers le niveau ${data.progress.level + 1}. Les parties qui rapportent des Jetons font aussi progresser ton niveau.`
                  : 'Niveau maximum atteint.',
              ),
            )
          : null,
        h(
          'div',
          { class: 'balances', 'aria-label': 'Soldes' },
          h('span', { class: 'balance' }, `${data.balance.jetons} Jetons`),
          h('span', { class: 'balance' }, `${data.balance.eclats} Éclats`),
        ),
        h(
          'p',
          { class: 'muted' },
          'Les Jetons se gagnent en jouant des parties arbitrées par le serveur, assez longues ; les Éclats, rares ici, viennent de quelques succès. Les deux soldes sont distincts et ne se convertissent pas. Ils ne servent qu’aux cosmétiques et n’ont aucun effet sur le jeu.',
        ),
        data.rankings
          ? h(
              'p',
              { class: 'muted' },
              'Ton rang privé couvre les 1 000 dernières parties éligibles de chaque jeu commencées dans les 30 derniers jours, entre joueurs connectés, sans invité ni IA. L’Elo démarre à 1 200 sur cette période. Mise à jour chaque minute.',
            )
          : null,
        section('chess', 'Échecs'),
        section('ludo', 'Ludo'),
        h(
          'section',
          { class: 'panel-box', 'aria-labelledby': 'recent-title' },
          h('h2', { id: 'recent-title' }, 'Derniers mouvements'),
          h(
            'ul',
            { class: 'plain-list' },
            ...(data.recent.length
              ? data.recent.map((l) =>
                  h(
                    'li',
                    {},
                    h('strong', {}, ledgerAmount(l)),
                    ` — ${ledgerLabel(l)} · ${dateFormat.format(new Date(l.at))}`,
                  ),
                )
              : [h('li', { class: 'muted' }, 'Aucun mouvement pour le moment.')]),
          ),
        ),
      ),
    );
  })();

  return {
    unmount: () => {
      disposed = true;
      replace(root);
    },
  };
};

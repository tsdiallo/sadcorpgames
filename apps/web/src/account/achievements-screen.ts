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

function earningRules(): HTMLElement {
  const limits = h('p', { role: 'status' });
  const details = h('details', {class:'reward-rules'},
    h('summary', {}, 'Comment gagner des XP et des jetons ?'),
    h('p', {}, 'Termine des parties arbitrées par le serveur. Les parties locales ne rapportent rien. Certains succès offrent aussi des éclats. Les jetons et les éclats servent uniquement à personnaliser ton jeu.'),
    limits,
  );
  details.addEventListener('toggle', async () => {
    if (!details.open || limits.textContent) return;
    limits.textContent = 'Chargement des seuils…';
    try {
      const response = await fetch('/api/rewards/rules');
      if (!response.ok) throw new Error();
      const { eligibility: { chess, ludo }, antiFarm } = await response.json() as {
        eligibility: { chess: { minMinutes: number; minPlies: number }; ludo: { minMinutes: number; minEvents: number } };
        antiFarm: { dailyGameJetons: number; dailyGameXp: number; fullRateGamesPerDay: number };
      };
      limits.textContent = `Aux échecs, joue au moins ${chess.minMinutes} minutes et ${chess.minPlies} demi-coups. Au Ludo, atteins ${ludo.minMinutes} minutes et ${ludo.minEvents} événements. Les gains diminuent après ${antiFarm.fullRateGamesPerDay} parties éligibles dans la journée. Les gains de partie sont plafonnés à ${antiFarm.dailyGameJetons} jetons et ${antiFarm.dailyGameXp} XP par jour.`;
    } catch {
      limits.textContent = 'Les seuils sont momentanément indisponibles.';
    }
  });
  return details;
}

export const achievementsScreen: ScreenFactory = (root, ctx) => {
  let disposed = false;
  const header = h(
    'header',
    { class: 'page-header' },
    h('a', { class: 'btn', href: '/', 'data-link': true }, '← Accueil'),
    h('h1', {}, 'Ma progression'),
  );
  replace(root, h('div', { class: 'page' }, header, h('p', { class: 'muted' }, 'Chargement…')));

  void (async () => {
    const user = await accountApi.me();
    if (disposed) return;
    if (!user) {
      replace(root, h('div', {class:'page'}, header, h('section', {class:'panel-box'},
        h('h2', {}, 'Suis tes progrès aux échecs et au Ludo'),
        h('p', {class:'muted'}, 'Connecte-toi pour retrouver ton niveau, débloquer des succès et gagner des jetons en partie arbitrée.'),
        h('a', {class:'btn btn-primary', href:'/compte', 'data-link':true}, 'Se connecter'),
      )));
      return;
    }
    let data: Overview;
    try {
      const res = await fetch('/api/rewards', { credentials: 'same-origin' });
      if (!res.ok) throw new Error();
      data = await res.json() as Overview;
    } catch {
      if (!disposed) replace(root, h('div', {class:'page'}, header,
        h('p', {role:'alert'}, 'La progression est indisponible pour le moment.'),
        h('a', {class:'btn', href:location.pathname + location.search, 'data-link':true}, 'Réessayer')));
      return;
    }
    if (disposed) return;
    const rank = data.progress && levelTitle(data.progress.level);
    const section = (game: 'chess' | 'ludo', title: string): HTMLElement => {
      const standing = data.rankings?.[game];
      const ratio = (item: Overview['achievements'][number]): number =>
        item.unlockedAt ? -1 : item.target ? (item.progress ?? 0) / item.target : 0;
      const list = data.achievements.filter((a) => a.game === game).sort((a,b) => ratio(b) - ratio(a));
      const { done, title: stage, next } = mastery(data.achievements, game);
      return h(
        'section',
        { class: 'panel-box', 'aria-label': title },
        h('div', {class:'progress-heading'},
          h('h2', {}, `${title} · ${done} / ${list.length} succès`),
          h('a', {class:'btn btn-primary', href:'/' + game, 'data-link':true}, 'Jouer'),
        ),
        standing === undefined
          ? null
          : h(
              'p',
              {},
              standing
                ? `Rang sur 30 jours · ${standing.rank} sur ${standing.total} · ${game === 'chess' ? `Elo ${standing.score}` : `Victoires ${standing.score}`} · Parties jouées ${standing.games}`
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
              h('h3', {}, a.title, a.unlockedAt ? h('span', {class:'badge'}, 'Obtenu') : a.target ? h('span',{class:'badge'}, `${a.progress ?? 0} / ${a.target}`) : null),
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
                    ? `+${a.reward.jetons} jetons${a.reward.eclats ? ` + ${a.reward.eclats} éclats` : ''}`
                    : 'Succès d’exploit (sans récompense)',
              ),
            ),
          ),
        ),
      );
    };
    const games = {chess:section('chess', 'Échecs'), ludo:section('ludo', 'Ludo')};
    const filter = h('div', {class:'btn-row', role:'group', 'aria-label':'Succès par jeu'});
    for (const game of ['chess','ludo'] as const) {
      const active = game === (ctx.params.get('jeu') === 'ludo' ? 'ludo' : 'chess');
      games[game].hidden = !active;
      const button = h('button', {class:'btn', type:'button', 'aria-pressed':String(active)}, game==='chess'?'Échecs':'Ludo');
      button.addEventListener('click', () => {
        for (const item of filter.children) item.setAttribute('aria-pressed',String(item===button));
        games.ludo.hidden = game !== 'ludo';
        games.chess.hidden = game !== 'chess';
        history.replaceState(history.state,'','/succes?jeu=' + game);
      });
      filter.append(button);
    }
    replace(
      root,
      h(
        'div',
        { class: 'page account progression' },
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
                  ? `Encore ${data.progress.span - data.progress.into} XP avant le niveau ${data.progress.level + 1}.`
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
        earningRules(),
        filter,
        games.chess,
        games.ludo,
        data.rankings ? h('details', {class:'reward-rules'}, h('summary', {}, 'Comment fonctionne le classement ?'),
          h('p', {}, 'Ton rang privé couvre les 1 000 dernières parties éligibles de chaque jeu commencées dans les 30 derniers jours, entre joueurs connectés, sans invité ni IA. L’Elo démarre à 1 200 sur cette période. Mise à jour chaque minute.')) : null,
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

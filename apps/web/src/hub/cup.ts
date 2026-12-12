import { h, replace } from '../ui/dom';

interface Cup {
  points: number;
  played: number;
  rank: number;
  total: number;
}

export function cupPanel(game: 'chess' | 'ludo') {
  const status = h('p', { role: 'status' }, 'Chargement du classement…');
  const panel = h(
    'section',
    { class: 'panel-box' },
    h('h2', {}, 'Coupe de la semaine · En ligne'),
    h('p', {}, 'Chaque lundi à 0 h UTC, les compteurs repartent à zéro. Seul le premier duel ' +
      'éligible contre chacun de tes cinq premiers adversaires avec compte est retenu. ' +
      (game === 'chess' ? 'Victoire 3 points, nulle 1 point.' : 'Victoire 3 points.')),
    status,
    h('a', { class: 'btn', href: '/' + game + '?jouer=ami', 'data-link': true }, 'Inviter un ami'),
  );
  void (async () => {
    try {
      const res = await fetch('/api/games/cup?kind=' + game, { cache: 'no-store' });
      if (res.status === 401) {
        replace(status, h('a', { href: '/compte', 'data-link': true }, 'Se connecter pour participer'));
        return;
      }
      if (!res.ok) throw new Error();
      const { cup } = (await res.json()) as { cup: Cup | null };
      status.textContent = cup
        ? `Rang ${cup.rank}/${cup.total} · ${cup.points} pts · ${cup.played}/5 duels`
        : 'Aucun duel comptabilisé cette semaine.';
    } catch {
      status.textContent = 'Classement momentanément indisponible.';
    }
  })();
  return panel;
}

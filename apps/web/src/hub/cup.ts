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

/** Le serveur ne donne que le rang du joueur. Aucun classement nominatif. */
export function cupSummary() {
  const panel = h('div');
  const now=new Date();
  const next=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()+7-(now.getUTCDay()+6)%7);
  const remaining=Math.ceil((next-now.getTime())/3600000);
  const when=remaining>24? Math.ceil(remaining/24)+' jours':remaining+' h';
  const trophy=document.createElementNS('http://www.w3.org/2000/svg','svg');
  trophy.setAttribute('viewBox','0 0 24 24');
  trophy.setAttribute('aria-hidden','true');
  trophy.classList.add('club-svg');
  const path=document.createElementNS('http://www.w3.org/2000/svg','path');
  path.setAttribute('d','M6 3H18V9C18 18 6 18 6 9ZM6 5H2Q2 12 7 12M18 5H22Q22 12 17 12M12 16V21M7 21H17');
  trophy.append(path);
  const banner=h('div',{class:'club-banner'}, trophy,
    h('small',{},'En ligne · Encore '+when),
    h('strong',{},'5 adversaires différents'),
    h('small',{},'3 points par victoire'));
  const details=h('div',{class:'club-standing'},
    h('p',{},'Joue des duels contre d’autres membres et découvre ton rang chaque semaine.'),
    h('a',{href:'/compte','data-link':true,class:'btn'},'Se connecter pour participer'));
  panel.append(banner,details);
  function refresh(){
    replace(details,...(['chess','ludo'] as const).map(game=>{
      const stats=h('small',{},'Chargement…');
      const row=h('a',{href:'/tournoi?jeu='+game,'data-link':true},
        h('strong',{},game==='chess'?'Échecs':'Ludo'),stats);
      void fetch('/api/games/cup?kind='+game,{cache:'no-store'}).then(async r=>{
        if(!r.ok)throw new Error();
        const {cup}=await r.json() as {cup:Cup|null};
        stats.textContent=cup?'Rang '+cup.rank+'/'+cup.total+' · '+cup.points+' pts · '+cup.played+'/5 duels':'Pas encore classé';
      }).catch(()=>{stats.textContent='Classement indisponible';});
      return row;
    }));
  }
  return {panel,refresh};
}

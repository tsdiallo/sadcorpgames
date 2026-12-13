import { hasChessSave, hasLudoSave } from '../persist/chess-save-peek';
import { readJson, writeJson } from '../persist/storage';
import { countUp } from '../ui/count-up';
import { AI_LEVELS } from '../chess/engine/levels';
import type { ScreenFactory } from '../router';
import { h, replace } from '../ui/dom';
import { invitesApi, renderInvitationList } from '../net/invitations';
import { presence } from '../net/presence';

import { chess } from './hero-chess';
import { ludo } from './hero-ludo';
import { cupSummary } from './cup';
import './club.css';

interface Goal {
  game: 'chess' | 'ludo';
  description: string;
  unlockedAt: string | null;
  reward: { jetons: number; eclats: number };
  target?: number;
  progress?: number;
}

export const hubScreen: ScreenFactory = (root) => {
  const heading = h('h1', {}, 'Bienvenue au club !');
  const cup = cupSummary();
  const goals = h('div', {}, ...firstSteps());
  const goalHeading = h('h2', {}, 'Premiers pas');
  const goalLink = more('/compte', 'Connexion');
  let disposed = false;
  // Amis (G3) : visible une fois connecté, avec le nombre de demandes reçues.
  const friendsBadge = h('span', { class: 'count-badge', hidden: true });
  const friendsLink = h(
    'a',
    { class: 'btn', href: '/amis', 'data-link': true, hidden: true },
    '👥 Amis',
    friendsBadge,
  );
  // Mes parties (G5) : historique, et partie en ligne en cours à reprendre.
  const gamesLink = h(
    'a',
    { class: 'btn', href: '/parties', 'data-link': true, hidden: true },
    '📜 Mes parties',
  );
  const onlineResume = h('div', { class: 'resume-list' });
  // Soldes (G6) : deux monnaies distinctes, jamais converties ; noms de travail.
  const walletLink = h('a', {
    class: 'btn wallet',
    href: '/succes',
    'data-link': true,
    hidden: true,
  });
  // Administration : lien visible seulement pour un compte administrateur.
  const adminLink = h(
    'a',
    { class: 'btn', href: '/admin', 'data-link': true, hidden: true },
    '🛡 Admin',
  );
  const refreshAdmin = (): void => {
    void fetch('/api/admin/me', { credentials: 'same-origin' })
      .then((r) => (r.ok ? (r.json() as Promise<{ admin: boolean }>) : null))
      .then((d) => (adminLink.hidden = !d?.admin))
      .catch(() => undefined);
  };
  const refreshWallet = (): void => {
    void fetch('/api/rewards', { credentials: 'same-origin' })
      .then((r) =>
        r.ok ? (r.json() as Promise<{ balance: { jetons: number; eclats: number }; achievements: Goal[] }>) : null,
      )
      .then((data) => {
        if (disposed) return;
        if (!data) throw new Error();
        replace(goals, ...nextGoals(data.achievements));

        walletLink.hidden = false;
        // Lot 2bis-b : les soldes défilent depuis la dernière valeur vue sur cet appareil.
        const last = readJson('wallet:last') as { jetons?: number; eclats?: number } | null;
        const jetons = h('span', {});
        const eclats = h('span', {});
        replace(walletLink, '🏆 Succès · ', jetons, ' Jetons · ', eclats, ' Éclats');
        countUp(jetons, last?.jetons ?? data.balance.jetons, data.balance.jetons);
        countUp(eclats, last?.eclats ?? data.balance.eclats, data.balance.eclats);
        writeJson('wallet:last', data.balance);
        walletLink.setAttribute(
          'aria-label',
          `Succès et soldes : ${data.balance.jetons} Jetons, ${data.balance.eclats} Éclats`,
        );
      })
      .catch(() => {
        replace(goals, h('p', {class:'muted'}, 'Progression indisponible pour le moment.'));
      });
  };
  const refreshActive = (): void => {
    void fetch('/api/games/active', { credentials: 'same-origin' })
      .then((r) =>
        r.ok
          ? (r.json() as Promise<{ active: { code: string; game: 'chess' | 'ludo' } | null }>)
          : null,
      )
      .then((data) => {
        const a = data?.active;
        replace(
          onlineResume,
          a
            ? h(
                'section',
                { class: 'resume', 'aria-label': 'Partie en ligne en cours' },
                h(
                  'div',
                  {},
                  h(
                    'strong',
                    {},
                    `Une partie ${a.game === 'chess' ? 'd’échecs' : 'de Ludo'} en ligne t’attend.`,
                  ),
                  h(
                    'div',
                    { class: 'muted' },
                    'Ta place est gardée 24 heures : reprends-la sur cet appareil ou un autre.',
                  ),
                ),
                h(
                  'a',
                  {
                    class: 'btn btn-primary',
                    href: `/${a.game}/room/${a.code}`,
                    'data-link': true,
                  },
                  'Reprendre',
                ),
              )
            : null,
        );
      })
      .catch(() => {});
  };
  const refreshFriends = (): void => {
    void fetch('/api/friends', { credentials: 'same-origin' })
      .then((r) => (r.ok ? (r.json() as Promise<{ incoming: unknown[] }>) : null))
      .then((lists) => {
        const n = lists?.incoming.length ?? 0;
        friendsBadge.hidden = n === 0;
        friendsBadge.textContent = String(n);
        friendsLink.setAttribute(
          'aria-label',
          n ? `Amis : ${n} demande${n > 1 ? 's' : ''} reçue${n > 1 ? 's' : ''}` : 'Amis',
        );
      })
      .catch(() => {});
  };
  // Invitations reçues (G4) : la « cloche ». Un ami hors ligne retrouve ici les invitations
  // reçues pendant son absence, avec la raison si elles ne sont plus valables.
  const inviteList = h('ul', { class: 'plain-list' });
  const inviteBox = h(
    'section',
    { class: 'panel-box invite-box', 'aria-labelledby': 'invites-title', hidden: true },
    h('h2', { id: 'invites-title' }, '🔔 Invitations à jouer'),
    inviteList,
  );
  const refreshInvites = (): void => {
    void invitesApi.received().then((list) => {
      renderInvitationList(inviteList, list, refreshInvites);
      inviteBox.hidden = inviteList.childElementCount === 0;
    });
  };
  const offPresence = presence.on((m) => {
    if (m.type === 'friends_changed') refreshFriends();
    if (m.type === 'invitation' || m.type === 'invitations_changed') refreshInvites();
    if (m.type === 'rewards') refreshWallet();
  });
  void fetch('/api/auth/get-session', { credentials: 'same-origin' })
    .then((r) =>
      r.ok ? (r.json() as Promise<{ user?: { displayUsername?: string } } | null>) : null,
    )
    .then((data) => {
      if (disposed) return;
      const pseudo = data?.user?.displayUsername;
      friendsLink.hidden = !pseudo;
      gamesLink.hidden = !pseudo;
      menuButton.hidden = !pseudo;
      if (pseudo) {
        heading.textContent = 'Bonjour, ' + pseudo + ' !';
        goalHeading.textContent = 'Prochains succès';
        goalLink.href = '/succes';
        replace(goalLink, 'Tout voir', icon('right'));
        replace(goals, 'Chargement des succès…');
        cup.refresh();
        refreshFriends();
        refreshInvites();
        refreshActive();
        refreshWallet();
        refreshAdmin();
      }
      void presence.sync(Boolean(pseudo));
    })
    .catch(() => {
      /* serveur de comptes absent : le lien mène à un écran explicatif */
    });

  const resumeBox = (text: string, href: string): HTMLElement =>
    h(
      'section',
      { class: 'resume', 'aria-label': 'Partie en cours' },
      h(
        'div',
        {},
        h('strong', {}, text),
        h('div', { class: 'muted' }, 'Elle a été sauvegardée sur cet appareil.'),
      ),
      h('a', { class: 'btn btn-primary', href, 'data-link': true }, 'Reprendre la partie'),
    );
  const resume = h(
    'div',
    { class: 'resume-list' },
    hasChessSave() ? resumeBox('Une partie d’échecs est en cours.', '/chess?resume=1') : null,
    hasLudoSave() ? resumeBox('Une partie de Ludo est en cours.', '/ludo?resume=1') : null,
  );

  // Menu de l'accueil : liste verticale sous l'icône, fermée par Échap ou un clic à côté.
  const menuPanel = h(
    'nav',
    { class: 'hub-menu', id: 'hub-menu', 'aria-label': 'Menu', hidden: true },
    friendsLink,
    gamesLink,
    walletLink,
    adminLink,
  );
  const menuButton = h(
    'button',
    {
      class: 'btn btn-icon hub-menu-button',
      type: 'button',
      'aria-label': 'Menu',
      'aria-expanded': 'false',
      'aria-controls': 'hub-menu',
    },
    h('span', { 'aria-hidden': 'true' }, '☰'),
  );
  // Invité : rien dans ce menu (Profil, Boutique et Réglages sont dans la barre de navigation).
  menuButton.hidden = true;
  const setMenu = (open: boolean): void => {
    menuPanel.hidden = !open;
    menuButton.setAttribute('aria-expanded', String(open));
  };
  menuButton.addEventListener('click', () => setMenu(Boolean(menuPanel.hidden)));
  const onDocClick = (ev: MouseEvent): void => {
    const t = ev.target as Node;
    if (!menuPanel.hidden && !menuPanel.contains(t) && !menuButton.contains(t)) setMenu(false);
  };
  const onKey = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape' && !menuPanel.hidden) {
      setMenu(false);
      menuButton.focus();
    }
  };
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onKey);

  replace(
    root,
    h(
      'div',
      { class: 'club-home' },
      h(
        'header',
        { class: 'club-heading' },
        h('div', {}, heading,h('p',{},'À quoi veux-tu jouer aujourd’hui ?')),
        h('button', {class:'btn club-invite',type:'button','aria-label':'Inviter un ami',onclick: invite},icon('add'),h('span',{},'Inviter un ami')),
        h('div', { class: 'hub-menu-wrap' }, menuButton, menuPanel),
      ),
      inviteBox,
      onlineResume,
      resume,
      h(
        'div',
        { class: 'club-cards' },
        gameCard({
          game: 'chess',
          title: 'Échecs',
          image: chess,

          play: 'Jouer aux échecs',
          last: lastChessSettings(),
        }),
        gameCard({
          game: 'ludo',
          title: 'Ludo',
          image: ludo,

          play: 'Jouer au Ludo',
          last: lastLudoSettings(),
        }),
      ),
      h('div',{class:'club-grid'},
        h('section',{class:'club-panel'},h('div',{class:'club-row'},goalHeading,goalLink),goals),
        h('section',{class:'club-panel'},h('div',{class:'club-row'},h('h2',{},'Coupe de la semaine'),more('/tournoi','Détails')),cup.panel),
      ),
      h(
        'footer',
        { class: 'hub-footer' },
        h('a', {href: '/tournoi', 'data-link': true }, 'Tournoi local à quatre'),
        h(
          'p',
          {},
          'Logiciel libre sous licence GNU GPL-3.0. Règles d’échecs : chess.js (licence BSD-2-Clause). Rendu 3D : Three.js (licence MIT). Le détail figure dans le fichier README du code source.',
        ),
        h(
          'p',
          {},
          h('a', { href: '/mentions-legales', 'data-link': true }, 'Mentions légales'),
          ' · ',
          h('a', { href: '/cgv', 'data-link': true }, 'CGV / CGU'),
          ' · ',
          h('a', { href: '/confidentialite', 'data-link': true }, 'Confidentialité'),
        ),
      ),
    ),
  );
  return {
    unmount: () => {
      disposed = true;
      offPresence();
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onKey);
      replace(root);
    },
  };
};

/** Derniers réglages des échecs, en clair (lus sans charger le jeu). */
function lastChessSettings(): string {
  const raw = readJson('settings:chess') as { mode?: string; aiLevel?: string } | null;
  if (raw?.mode === 'ai') {
    const level = AI_LEVELS.find((l) => l.id === raw.aiLevel) ?? AI_LEVELS[0];
    return `Contre l’ordinateur · ${level?.label ?? ''}`;
  }
  if (raw?.mode === 'online') return 'En ligne avec un ami';
  return 'À deux sur cet appareil';
}

/** Derniers réglages du Ludo, en clair. */
function lastLudoSettings(): string {
  const raw = readJson('settings:ludo') as { playerCount?: number; online?: boolean } | null;
  if (raw?.online) return 'En ligne avec des amis';
  const n = raw?.playerCount === 3 || raw?.playerCount === 4 ? raw.playerCount : 2;
  return `${n} joueurs sur cet appareil`;
}

const paths = {
  friends:'M15 21V19Q15 15 9 15T3 19V21M13 7A4 4 0 1 1 5 7A4 4 0 1 1 13 7M17 4Q22 7 17 11M18 15Q22 16 22 21',
  settings:'M4 5H20M4 12H20M4 19H20M8 3V7M16 10V14M10 17V21',
  arrow:'M4 12H20M13 5 20 12 13 19',right:'M9 5 16 12 9 19',add:'M12 5V19M5 12H19',
  flag:'M5 22V4Q9 1 13 4T21 4V14Q17 17 13 14T5 14',
  cube:'M12 2 22 7 22 17 12 22 2 17 2 7ZM2 7 12 12 22 7M12 12V22M7 4.5 17 9.5',
  bolt:'M14 2 4 14H11L10 22 20 9H13Z',
  ai:'M2 4H22V17H2ZM12 17V21M7 21H17M8 9V11M16 9V11',
};
function icon(name:keyof typeof paths){
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  svg.classList.add('club-svg');
  const path=document.createElementNS(ns,'path');
  path.setAttribute('d',paths[name]);
  svg.append(path);
  return svg;
}

function more(href:string, label:string){
  return h('a',{href,'data-link':true,class:'club-more'},label,icon('right'));
}

function invite(){
  const dialog=h('dialog',{'aria-labelledby':'club-invite-title'},
    h('h2',{id:'club-invite-title'},'Inviter un ami'),
    h('p',{},'Choisis ton jeu, puis partage ton lien pour ouvrir la salle.'),
    h('div',{class:'btn-row'},
      h('a',{class:'btn btn-primary',href:'/chess?jouer=ami','data-link':true},'Échecs'),
      h('a',{class:'btn btn-primary',href:'/ludo?jouer=ami','data-link':true},'Ludo'),
      h('button',{class:'btn',type:'button',onclick:()=>dialog.close()},'Annuler'))
  );
  document.querySelector('.club-home')?.append(dialog);
  dialog.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('a[data-link]')) dialog.close();
  });
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  dialog.showModal();
}

/** Les raccourcis lancent toujours une partie en une seule action. */
function gameCard(o:{game:'chess'|'ludo';title:string;image:string;play:string;last:string}){
  const base='/'+o.game;
  const shortcut=(query:string,label:string,name:keyof typeof paths)=>
    h('a',{href:base+query,'data-link':true,'aria-label':label,title:label},icon(name));
  return h('section',{class:'game-card club-card club-'+o.game,'aria-labelledby':'card-'+o.game},
    h('img',{src:o.image,alt:'',width:640,height:640,decoding:'async'}),
    h('span',{class:'club-chip'},icon('friends'),o.game==='chess'?'2 joueurs':'2 à 4 joueurs'),
    h('h2',{id:'card-'+o.game},o.title),
    h('p',{id:'last-'+o.game},o.last),
    h('a',{class:'club-play',href:base+'?jouer=dernier','data-link':true,'aria-label':o.play,'aria-describedby':'last-'+o.game},'Jouer',icon('arrow')),
    h('div',{class:'club-shortcuts'},shortcut('?jouer=ordi','Contre l’ordinateur','ai'),shortcut('?jouer=ami','Inviter un ami','friends'),shortcut('','Plus d’options','settings')),
  );
}

function medal(index:number){
  return h('span',{class:'club-medal'},icon(index===0?'flag':index===1?'cube':'bolt'));
}

function firstSteps(){
  return [
    {href:'/chess?jouer=ordi',label:'Défier l’ordinateur',note:'Échecs · Entraînement en solo'},
    {href:'/ludo',label:'Réunir tes amis',note:'Ludo · À plusieurs sur le même écran'},
    {href:'/compte',label:'Débloquer des succès',note:'Crée ton compte pour suivre tes progrès'},
  ].map(({href,label,note},i)=>h('a',{class:'club-goal',href,'data-link':true},medal(i),h('div',{},h('strong',{},label),h('small',{},note)),icon('right')));
}

function nextGoals(all:Goal[]):HTMLElement[]{
  const ratio=(g:Goal)=>g.target?(g.progress??0)/g.target:-1;
  const goals=all.filter(g=>!g.unlockedAt).sort((a,b)=>ratio(b)-ratio(a));
  if(!goals.length)return [h('p',{},'Bravo, tous les succès sont débloqués !')];
  // Proposer les deux jeux quand il reste au moins un objectif dans chacun.
  const second=goals.findIndex(g=>g.game!==goals[0]?.game);
  if(second>1)goals.splice(1,0,...goals.splice(second,1));
  return goals.slice(0,3).map((g,i)=>{
    const label=g.game==='chess'?'Échecs':'Ludo';
    return h('a',{class:'club-goal',href:'/'+g.game,'data-link':true},medal(i),
      h('div',{},h('strong',{},g.description),
        g.target?h('div',{class:'club-progress'},h('progress',{value:g.progress??0,max:g.target,'aria-label':label+' · '+g.description}),h('small',{},(g.progress??0)+' / '+g.target)):h('small',{},label)),
      h('span',{class:'club-prize'},h('span',{},h('i',{'aria-hidden':'true'}),String(g.reward.jetons),h('span',{class:'visually-hidden'},' jetons')),
      g.reward.eclats>0?h('span',{},h('i',{'aria-hidden':'true',class:'club-gem'}),String(g.reward.eclats),h('span',{class:'visually-hidden'},' éclats')):null));
  });
}

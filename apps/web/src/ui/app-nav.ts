import { h, replace } from './dom';
import { accountApi } from '../account/api';
import { friendsApi } from '../account/friends-api';
import { toggleTheme } from './theme';

const paths={
home:'M3 11 12 3 21 11V21H15V14H9V21H3Z',cup:'M6 3H18V9C18 18 6 18 6 9ZM6 5H2Q2 12 7 12M18 5H22Q22 12 17 12M12 16V21M7 21H17',target:'M21 12A9 9 0 1 1 12 3M17 12A5 5 0 1 1 12 7M12 12 21 3M17 3V7H21',friends:'M15 21V19Q15 15 9 15T3 19V21M13 7A4 4 0 1 1 5 7A4 4 0 1 1 13 7M17 4Q22 7 17 11M18 15Q22 16 22 21',bag:'M4 7H20L21 21H3ZM8 10V6A4 4 0 0 1 16 6V10',cube:'M12 2 22 7 22 17 12 22 2 17 2 7ZM2 7 12 12 22 7M12 12V22M7 4.5 17 9.5',history:'M3 11A9 9 0 1 1 6 19M3 4V11H10M12 7V12L16 15',settings:'M4 5H20M4 12H20M4 19H20M8 3V7M16 10V14M10 17V21',moon:'M20 15A9 9 0 0 1 9 3A9 9 0 1 0 20 15Z',bell:'M4 17H20L18 14V9A6 6 0 0 0 6 9V14ZM10 21H14M12 3V2',arrow:'M4 12H20M13 5 20 12 13 19',right:'M9 5 16 12 9 19',add:'M12 5V19M5 12H19',clock:'M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12M12 7V12L15 14',flag:'M5 22V4Q9 1 13 4T21 4V14Q17 17 13 14T5 14',check:'M4 12 9 17 20 6',close:'M5 5 19 19M5 19 19 5',menu:'M4 6H20M4 12H20M4 18H20',play:'M6 3 21 12 6 21Z',user:'M16 7A4 4 0 1 1 8 7A4 4 0 1 1 16 7M4 21Q4 14 12 14T20 21',bolt:'M14 2 4 14H11L10 22 20 9H13Z'};
function icon(name: keyof typeof paths) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  const path = document.createElementNS(ns,'path');
  path.setAttribute('d',paths[name]);
  svg.append(path);
  return svg;
}

const items = [
  ['/','Jouer','home'],
  ['/succes','Progression','target'],
  ['/tournoi','Compétitions','cup'],
  ['/amis','Amis','friends'],
  ['/parties','Historique','history'],
  ['/boutique','Boutique','bag'],
  ['/reglages?studio=1','Studio 3D','cube'],
  ['/compte','Profil','user'],
  ['/reglages','Réglages','settings'],
] as const;

export function activeNavHref(path:string): string | null {
  if (/^\/(chess|ludo)(\/|$)/.test(path)) return '/';
  if (path.startsWith('/achats')) return '/compte';
  return items.find(([url]) => path===url || (url!=='/' && path.startsWith(url+'/')))?.[0] ?? null;
}

function route(href:string,cls:string,...nodes:(Node|string)[]) {
  return h('a',{class:cls,href,'data-link':true},...nodes);
}

interface Rewards {
  balance:{jetons:number;eclats:number};
  progress?:{level:number;into:number;span:number};
}

export function initAppNav(): void {
  const brand = () => route('/','sc-brand', h('i',{'aria-hidden':'true'},'✦'),
    h('span',{},'SadCorp',h('small',{},'GAMES')));
  const links = items.map(([url,label,key])=>route(url,'sc-link sc-'+key,icon(key),label));
  const level = route('/succes','sc-level');
  const nav = h('nav',{class:'sc-nav','aria-label':'Navigation principale'},brand(),
    ...links.slice(0,3),h('small',{},'Communauté'),...links.slice(3,5),
    h('small',{},'Collection'),...links.slice(5,8),level,...links.slice(8));
  const title = h('strong',{class:'sc-title'});
  const profile = route('/compte','sc-profile','Connexion');
  const wallet = route('/boutique','sc-wallet');
  const alerts = route('/amis','sc-action',icon('bell'));
  alerts.setAttribute('aria-label','Demandes d’amitié');
  const theme = h('button',{class:'sc-action',type:'button','aria-label':'Changer de thème',onclick:()=>toggleTheme()},icon('moon'));
  const header = h('header',{class:'sc-header'},brand(),title,wallet,theme,alerts,profile);
  document.getElementById('main')?.before(nav,header);
  let generation = 0;
  async function updateAccount() {
    const id = ++generation;
    const user = await accountApi.me();
    if (generation!==id) return;
    const name = user?.displayUsername || user?.name || 'Profil';
    replace(profile,...(user ? [h('b',{},name.slice(0,2).toUpperCase()),h('span',{},name)] : ['Connexion']));
    profile.setAttribute('aria-label',user?'Profil de '+name:'Connexion');
    level.hidden = !user;
    replace(level,'Se connecter');
    replace(wallet);
    alerts.hidden = true;
    if(!user) return;
    replace(level,'Ma progression');
    void friendsApi.lists().then(({incoming})=>{
      if(id!==generation) return;
      alerts.hidden=false;
      alerts.classList.toggle('sc-new',incoming.length>0);
      alerts.setAttribute('aria-label','Demandes d’amitié ('+incoming.length+')');
    }).catch(()=>{});
    const response = await fetch('/api/rewards',{cache:'no-store'});
    if(!response.ok) return;
    const data = await response.json() as Rewards;
    if(id!==generation) return;
    const {balance,progress:p} = data;
    for(const key of ['jetons','eclats'] as const) {
      const amount = balance[key].toLocaleString('fr');
      wallet.append(h('span',{'aria-label':amount+(key==='jetons'?' jetons':' éclats')},amount));
    }
    if(p) replace(level,h('strong',{},'Niveau '+p.level),
      h('progress',{value:p.span>0?p.into:1,max:p.span||1,'aria-label':'Progression du niveau'}),
      h('small',{},p.span>0?p.into+' / '+p.span+' XP':'Niveau maximum'));
  }
  function refresh(){
    const active = location.pathname==='/reglages' && new URLSearchParams(location.search).get('studio')==='1'
      ? '/reglages?studio=1' : activeNavHref(location.pathname);
    title.textContent='';
    links.forEach((a,i)=>{
      if(items[i]?.[0]===active) {
        a.setAttribute('aria-current','page');
        title.textContent=a.textContent;
      } else a.removeAttribute('aria-current');
    });
    if(!document.documentElement.classList.contains('in-game')) void updateAccount().catch(()=>{});
  }
  level.hidden = alerts.hidden = true;
  window.addEventListener('app:route',refresh);
  window.addEventListener('account:changed',refresh);
}

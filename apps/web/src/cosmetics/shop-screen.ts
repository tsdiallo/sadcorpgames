import { countUp } from '../ui/count-up';
import { readJson, writeJson } from '../persist/storage';
import type { ScreenFactory } from '../router';
import { h, replace } from '../ui/dom';
import { play, playMotif, setSoundPack, unlock } from '../ui/sound';
import { toast } from '../ui/toast';
import { packsSection } from '../payments/packs';
import { openItemPreview, previewLook } from './item-preview';
import type * as ThumbnailsModule from './thumbnails';
import { applyMySounds } from './looks';
import { groupCollections } from './collections';
import { ownershipLine } from './ownership';
import {
  RARITY_LABEL,
  SLOT_LABEL,
  applyEquip,
  loadCosmetics,
  trialGame,
  type CatalogItem,
  type CosmeticsState,
  type Slot,
  type Style,
} from './store';

/**
 * Boutique (/boutique), phase 3 G7 : catalogue versionné de toutes les saisons (les saisons
 * passées restent visibles, leurs objets limités ne sont plus en vente), achat en Jetons ou en
 * Éclats gagnés (aucun argent réel ici), équipement par emplacement.
 *
 * Le client n'a aucune autorité : il affiche ce que le serveur renvoie et lui soumet chaque achat
 * ou équipement ; le serveur refuse un objet non possédé, une monnaie non acceptée, un solde
 * insuffisant. Purement cosmétique : aucun objet ne change les règles ni les chances.
 */
const SLOT_ORDER: Slot[] = [
  'chess-board',
  'chess-set',
  'ludo-board',
  'ludo-tokens',
  'dice',
  'aura',
  'trail',
  'finisher',
  'sounds',
  'voice',
  'frame',
];

export const shopScreen: ScreenFactory = (root, ctx) => {
  let disposed = false;
  let slot: Slot = 'chess-board';
  let season = 'all';
  let collection = '';
  let busy = false;
  // Lots d'Éclats (G8) : construits une fois, gardés d'un rendu à l'autre.
  let packs: HTMLElement | null = null;
  // « Vue joueur » (Lot 0) : administrateur seulement, compte neuf simulé, lecture seule.
  let isAdmin = false;
  let playerView: CosmeticsState | null = null;
  let ownState: CosmeticsState | null = null;

  const header = h(
    'header',
    { class: 'page-header' },
    h('a', { class: 'btn', href: '/', 'data-link': true }, '← Accueil'),
    h('h1', {}, 'Boutique'),
  );
  replace(root, h('div', { class: 'page' }, header, h('p', { class: 'muted' }, 'Chargement…')));

  const render = (shown: CosmeticsState): void => {
    if (disposed) return;
    if (!playerView) ownState = shown;
    const state = playerView ?? shown;
    const readOnly = playerView !== null;
    const banner = readOnly
      ? h(
          'div',
          { class: 'player-view-banner', role: 'status' },
          h('strong', {}, 'Vue joueur — lecture seule.'),
          ' Compte neuf simulé : objets de base, solde de départ. Rien n’est enregistré.',
          h(
            'button',
            {
              class: 'btn btn-small',
              type: 'button',
              onclick: () => {
                playerView = null;
                if (ownState) render(ownState);
              },
            },
            'Quitter',
          ),
        )
      : isAdmin && state.signedIn
        ? h(
            'button',
            {
              class: 'btn btn-small',
              type: 'button',
              onclick: () => void openPlayerView(),
            },
            'Voir comme un compte neuf',
          )
        : null;
    const balances = state.balance
      ? balanceRow(state.balance)
      : h(
          'p',
          { class: 'panel-box' },
          'Le catalogue est visible par tous. Pour acheter et équiper, ',
          h('a', { href: '/compte', 'data-link': true }, 'connecte-toi'),
          '.',
        );

    const tabs = h(
      'div',
      { class: 'shop-tabs', role: 'tablist', 'aria-label': 'Emplacements' },
      ...SLOT_ORDER.map((s) =>
        h(
          'button',
          {
            class: `btn btn-small${s === slot ? ' btn-primary' : ''}`,
            type: 'button',
            role: 'tab',
            'aria-selected': String(s === slot),
            onclick: () => {
              slot = s;
              render(state);
            },
          },
          SLOT_LABEL[s],
        ),
      ),
    );

    const seasonSelect = h(
      'select',
      { class: 'select', 'aria-label': 'Saison' },
      h('option', { value: 'all' }, 'Toutes les saisons'),
      ...state.seasons.map((s) =>
        h('option', { value: s.id, selected: s.id === season }, seasonLabel(s, state)),
      ),
    );
    seasonSelect.value = season;
    seasonSelect.addEventListener('change', () => {
      season = seasonSelect.value;
      render(state);
    });

    const groups = groupCollections(state.items);
    const group = groups.find((g) => g.id === collection);
    const selector = h(
      'select',
      { class: 'select', 'aria-label': 'Collection' },
      h('option', { value: '' }, 'Par emplacement'),
      ...groups.map((g) =>
        h(
          'option',
          { value: g.id, selected: g === group },
          state.signedIn ? `${g.name} · ${g.owned}/${g.items.length}` : g.name,
        ),
      ),
    );
    selector.addEventListener('change', () => {
      collection = selector.value;
      render(state);
      root.querySelector<HTMLSelectElement>('select[aria-label="Collection"]')?.focus();
    });
    const items =
      group?.items ??
      state.items.filter((i) => i.slot === slot && (season === 'all' || i.season === season));
    const card = (item: CatalogItem): HTMLElement => {
      const equipped = state.loadout[item.slot];
      const isEquipped = equipped ? item.id === equipped : item.isDefault === true;
      const owned = item.owned || item.isDefault === true;
      const actions: HTMLElement[] = [];
      if (state.signedIn && owned) {
        actions.push(
          h(
            'button',
            {
              class: `btn btn-small${isEquipped ? '' : ' btn-primary'}`,
              type: 'button',
              disabled: isEquipped || readOnly,
              onclick: () => void equip(item),
            },
            isEquipped ? 'Équipé' : 'Équiper',
          ),
        );
      } else if (state.signedIn && item.availability === 'available') {
        if (item.priceJetons !== null) {
          actions.push(
            h(
              'button',
              {
                class: 'btn btn-small btn-primary',
                type: 'button',
                disabled: readOnly,
                onclick: () => void buy(item, 'jetons'),
              },
              `Acheter — ${item.priceJetons} Jetons`,
            ),
          );
        }
        if (item.priceEclats !== null) {
          actions.push(
            h(
              'button',
              {
                class: 'btn btn-small',
                type: 'button',
                disabled: readOnly,
                onclick: () => void buy(item, 'eclats'),
              },
              `Acheter — ${item.priceEclats} Éclats`,
            ),
          );
        }
      }
      if (item.style.slot === 'sounds') {
        const st = item.style;
        actions.push(
          h(
            'button',
            {
              class: 'btn btn-small',
              type: 'button',
              onclick: () => {
                unlock();
                setSoundPack({ pitch: st.pitch, wave: st.wave });
                play('capture');
                play('finish', 0.25);
                // Remet mon propre pack une fois l'aperçu joué (sons planifiés à l'avance).
                setTimeout(applyMySounds, 50);
              },
            },
            '▶ Écouter',
          ),
        );
      }
      if (item.leitmotiv) {
        // Lot 5 : le motif de 3 notes du Légendaire, dans sa variante « victoire ».
        const motif = item.leitmotiv;
        actions.push(
          h(
            'button',
            {
              class: 'btn btn-small',
              type: 'button',
              'aria-label': `Écouter le leitmotiv de ${item.name}`,
              onclick: () => {
                unlock();
                void import('./leitmotiv').then((l) =>
                  playMotif(l.motifNotes(motif, 'win'), motif.wave),
                );
              },
            },
            '♫ Leitmotiv',
          ),
        );
      }
      if (item.style.slot === 'voice') {
        const pack = item.style.pack;
        actions.push(
          h(
            'button',
            {
              class: 'btn btn-small',
              type: 'button',
              onclick: () => {
                unlock();
                void import('../voice/runtime').then((v) => v.previewVoice(pack, 'capture'));
              },
            },
            '▶ Écouter',
          ),
        );
        if (pack === 'ma-voix') {
          actions.push(
            h(
              'button',
              {
                class: 'btn btn-small',
                type: 'button',
                onclick: () => void import('../voice/my-voice-dialog').then((d) => d.openMyVoice()),
              },
              '🎙 Enregistrer mes répliques',
            ),
          );
        }
      }
      if (previewLook(item)) {
        const game = trialGame(item);
        const tryIt = game
          ? (): void => ctx.navigate(`/${game}?essai=${encodeURIComponent(item.id)}`)
          : undefined;
        actions.push(
          h(
            'button',
            {
              class: 'btn btn-small',
              type: 'button',
              onclick: () => void openItemPreview(item, tryIt),
            },
            'Aperçu 3D',
          ),
        );
        if (tryIt) {
          actions.push(
            h(
              'button',
              { class: 'btn btn-small', type: 'button', onclick: tryIt },
              'Essayer en partie',
            ),
          );
        }
      }
      const line = ownershipLine(item);
      return h(
        'li',
        { class: `shop-item rarity-${item.rarity}${isEquipped ? ' is-equipped' : ''}` },
        thumbnail(item),
        h('h3', {}, item.name),
        h(
          'p',
          { class: 'shop-badges' },
          h('span', { class: `badge rarity-${item.rarity}` }, RARITY_LABEL[item.rarity]),
          group ? h('span', { class: 'badge' }, SLOT_LABEL[item.slot]) : null,
          h('span', { class: 'badge' }, seasonName(item.season, state)),
          item.payingOnly ? h('span', { class: 'badge' }, 'Éclats uniquement') : null,
          item.limited ? h('span', { class: 'badge' }, 'Édition limitée') : null,
        ),
        h('p', { class: 'muted' }, item.description),
        h(
          'p',
          { class: 'shop-status' },
          h('span', {}, line.status),
          line.price
            ? h(
                'span',
                { class: line.priceMuted ? 'shop-price is-owned' : 'shop-price' },
                ` · ${line.price}`,
              )
            : null,
        ),
        actions.length ? h('div', { class: 'btn-row' }, ...actions) : null,
      );
    };

    replace(
      root,
      h(
        'div',
        { class: `page account shop${readOnly ? ' player-view' : ''}` },
        header,
        banner,
        balances,
        h(
          'p',
          { class: 'muted' },
          'Purement cosmétique : rien ici ne change les règles, les dés ou l’ordinateur. Pas de tirage au sort : chaque objet a un prix affiché. Jetons et Éclats ne se convertissent pas.',
        ),
        state.signedIn && !readOnly ? (packs ??= packsSection()) : null,
        groups.length ? h('label', { class: 'field' }, 'Collection', selector) : null,
        group && state.signedIn
          ? h(
              'div',
              { role: 'status' },
              group.owned === items.length
                ? 'Collection complète'
                : `${group.owned} sur ${items.length} en ta possession`,
              h('progress', {
                class: 'achievement-progress',
                'aria-label': group.name,
                max: items.length,
                value: group.owned,
              }),
            )
          : null,
        group ? null : tabs,
        group ? null : h('label', { class: 'check' }, 'Saison : ', seasonSelect),
        items.length
          ? h(
              'ul',
              { class: 'shop-grid', 'aria-label': group?.name ?? SLOT_LABEL[slot] },
              ...items.map(card),
            )
          : h('p', { class: 'muted' }, 'Aucun objet de cette saison dans cet emplacement.'),
        h(
          'p',
          { class: 'muted' },
          'Ce que voient les autres : ton set d’échecs et tes pions de Ludo. Tes effets (aura, traînée, finisher) et tes sons ne sont visibles et audibles que pour toi. Ton pack de voix n’est entendu que par les joueurs qui ont activé les voix des autres ; « Ma voix » ne quitte jamais cet appareil.',
        ),
      ),
    );
  };

  const post = async (path: string, body: object) => {
    const res = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as { message?: string };
    return { ok: res.ok, data };
  };

  const openPlayerView = async (): Promise<void> => {
    try {
      const res = await fetch('/api/admin/shop-preview', { credentials: 'same-origin' });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as Omit<CosmeticsState, 'signedIn'>;
      playerView = { ...data, signedIn: true };
      if (ownState) render(ownState);
    } catch {
      toast('Vue joueur indisponible.');
    }
  };

  const refresh = async (): Promise<void> => {
    const state = await loadCosmetics(true);
    if (state) render(state);
  };

  const buy = async (item: CatalogItem, currency: 'jetons' | 'eclats'): Promise<void> => {
    if (busy || playerView) return; // vue joueur : lecture seule
    busy = true;
    try {
      const { ok, data } = await post('/api/cosmetics/buy', { itemId: item.id, currency });
      toast(ok ? `${item.name} : acheté.` : (data.message ?? 'Achat refusé.'));
      await refresh();
    } finally {
      busy = false;
    }
  };

  const equip = async (item: CatalogItem): Promise<void> => {
    if (busy || playerView) return; // vue joueur : lecture seule
    busy = true;
    try {
      const { ok, data } = await post('/api/cosmetics/equip', { slot: item.slot, itemId: item.id });
      if (ok) {
        applyEquip((data as { loadout: Partial<Record<Slot, string>> }).loadout);
        applyMySounds();
        toast(`${item.name} : équipé.`);
      } else {
        toast(data.message ?? 'Impossible d’équiper cet objet.');
      }
      await refresh();
    } finally {
      busy = false;
    }
  };

  void (async () => {
    const state = await loadCosmetics(true);
    if (disposed) return;
    if (!state) {
      replace(
        root,
        h(
          'div',
          { class: 'page' },
          header,
          h('p', { class: 'panel-box' }, 'Boutique indisponible : serveur injoignable.'),
        ),
      );
      return;
    }
    render(state);
    if (state.signedIn) {
      isAdmin = await fetch('/api/admin/me', { credentials: 'same-origin' })
        .then((r) => (r.ok ? (r.json() as Promise<{ admin?: boolean }>) : { admin: false }))
        .then((d) => d.admin === true)
        .catch(() => false);
      if (isAdmin && !disposed) render(state);
    }
  })();

  return {
    unmount() {
      disposed = true;
    },
  };
};

function seasonName(id: string, state: CosmeticsState): string {
  return state.seasons.find((s) => s.id === id)?.name ?? id;
}

function seasonLabel(s: CosmeticsState['seasons'][number], state: CosmeticsState): string {
  const now = Date.now();
  const past = s.until && Date.parse(s.until) < now;
  const upcoming = s.from && Date.parse(s.from) > now;
  void state;
  return `${s.name}${past ? ' (passée)' : upcoming ? ' (à venir)' : ''}`;
}

type ThumbsModule = typeof ThumbnailsModule;
let thumbs: Promise<ThumbsModule> | null = null;

/**
 * Vignette générée depuis le modèle 3D (Lot 1.4), chargée à part : l'aperçu CSS s'affiche tout de
 * suite et reste en place si WebGL est indisponible.
 */
function thumbnail(item: CatalogItem): HTMLElement {
  const box = preview(item.style);
  if (item.slot === 'sounds' || item.slot === 'frame' || item.slot === 'voice') return box;
  thumbs ??= import('./thumbnails');
  void thumbs
    .then((m) => m.cachedThumbnail(item) ?? m.thumbnailFor(item))
    .then((url) => {
      if (!url || !box.isConnected) return;
      box.removeAttribute('style');
      box.classList.add('has-thumb');
      box.replaceChildren(h('img', { class: 'shop-thumb', src: url, alt: '', decoding: 'async' }));
    })
    .catch(() => {
      // pas de vignette : l'aperçu CSS reste
    });
  return box;
}

/** Aperçu dessiné en CSS (aucune image) : on voit ce qu'on achète. */
function preview(style: Style): HTMLElement {
  const box = h('div', { class: 'shop-preview', 'aria-hidden': 'true' });
  switch (style.slot) {
    case 'chess-board':
      box.style.background = `repeating-conic-gradient(${style.light} 0 25%, ${style.dark} 0 50%) 0 0 / 24px 24px`;
      box.style.border = `6px solid ${style.frame}`;
      break;
    case 'chess-set':
      box.append(
        dot(style.white.color ?? '#efe6d2', style.white.metalness, style.white.emissive),
        dot(style.black.color ?? '#2b2622', style.black.metalness, style.black.emissive),
      );
      break;
    case 'ludo-board':
      box.style.background = style.paper;
      box.style.border = `6px solid ${style.base}`;
      break;
    case 'ludo-tokens':
      for (const c of ['#d64541', '#2f9e5b', '#e2b43a', '#2f6fd6']) {
        box.append(dot(c, style.mat.metalness, style.mat.emissive));
      }
      break;
    case 'dice': {
      const die = h('span', { class: 'shop-die' }, '⚅');
      die.style.background = style.body;
      die.style.color = style.pip;
      if (style.edge) die.style.border = `3px solid ${style.edge}`;
      box.append(die);
      break;
    }
    case 'aura':
    case 'trail':
    case 'finisher': {
      const p = style.particles;
      box.style.background = `radial-gradient(circle, ${p.color} 0 2px, transparent 3px) 0 0 / ${Math.max(8, 40 - p.count / 6)}px ${Math.max(8, 40 - p.count / 6)}px, #1d1f25`;
      break;
    }
    case 'sounds':
      box.textContent = style.wave === 'square' ? '♪ ⊓⊔' : style.wave === 'sine' ? '♪ ∿' : '♪ ⋀⋁';
      break;
    case 'voice':
      box.textContent =
        style.pack === 'robot'
          ? '🤖 « Échec ! »'
          : style.pack === 'griot'
            ? '🪘 « Échec ! »'
            : style.pack === 'ma-voix'
              ? '🎙 « … »'
              : '🎤 « Échec ! »';
      break;
    case 'frame':
      box.append(h('span', { class: 'shop-frame' }, '♟'));
      (box.lastElementChild as HTMLElement).style.boxShadow =
        `0 0 0 ${style.width}px ${style.color}`;
      break;
  }
  return box;
}

function dot(color: string, metalness: number, emissive?: string): HTMLElement {
  const d = h('span', { class: 'shop-dot' });
  const shine = metalness > 0.4 ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.35)';
  d.style.background = `radial-gradient(circle at 35% 30%, ${shine}, ${color} 55%)`;
  if (emissive) d.style.boxShadow = `0 0 10px ${emissive}`;
  return d;
}

/**
 * Soldes de la boutique (Lot 2bis-b) : après un achat ou un gain, les nombres défilent depuis la
 * dernière valeur vue sur cet appareil (même mémoire que l'accueil).
 */
function balanceRow(balance: { jetons: number; eclats: number }): HTMLElement {
  const last = readJson('wallet:last') as { jetons?: number; eclats?: number } | null;
  const jetons = h('span', {});
  const eclats = h('span', {});
  const row = h(
    'div',
    {
      class: 'balances',
      'aria-label': `Soldes : ${balance.jetons} Jetons, ${balance.eclats} Éclats`,
    },
    h('span', { class: 'balance' }, jetons, ' Jetons'),
    h('span', { class: 'balance' }, eclats, ' Éclats'),
  );
  countUp(jetons, last?.jetons ?? balance.jetons, balance.jetons, String);
  countUp(eclats, last?.eclats ?? balance.eclats, balance.eclats, String);
  writeJson('wallet:last', balance);
  return row;
}

import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Lot 1.3 : aperçu 3D et essai en partie. L'aperçu montre l'objet seul sur l'apparence de base ;
 * l'essai remplace l'objet de SON emplacement, ici seulement, sans rien équiper.
 */
const ITEMS = [
  {
    id: 'aura-couronne',
    slot: 'aura',
    rarity: 'legendaire',
    style: {
      slot: 'aura',
      particles: { color: '#f5c542', count: 120, size: 0.05, spread: 1, durationMs: 800 },
    },
  },
  {
    id: 'aura-equipee',
    slot: 'aura',
    rarity: 'rare',
    style: {
      slot: 'aura',
      particles: { color: '#ffffff', count: 40, size: 0.05, spread: 1, durationMs: 500 },
    },
  },
  {
    id: 'set-atelier',
    slot: 'chess-set',
    rarity: 'rare',
    style: {
      slot: 'chess-set',
      white: { color: '#d9d6cc', roughness: 0.9, metalness: 0 },
      black: { color: '#a5532e', roughness: 0.8, metalness: 0 },
    },
  },
  {
    id: 'dice-givre',
    slot: 'dice',
    rarity: 'epique',
    style: { slot: 'dice', body: '#e8f1f8', pip: '#3b5778', glow: '#9fd3ff' },
  },
  {
    id: 'tokens-verre',
    slot: 'ludo-tokens',
    rarity: 'rare',
    style: { slot: 'ludo-tokens', mat: { roughness: 0.1, metalness: 0, clearcoat: 1 } },
  },
  {
    id: 'board-sable',
    slot: 'chess-board',
    rarity: 'commun',
    style: {
      slot: 'chess-board',
      light: '#f0e0c0',
      dark: '#8a6a40',
      frame: '#5a4020',
      base: '#3a2a10',
    },
  },
  {
    id: 'frame-or',
    slot: 'frame',
    rarity: 'rare',
    style: { slot: 'frame', color: '#d4af37', width: 4 },
  },
  {
    id: 'sons-doux',
    slot: 'sounds',
    rarity: 'rare',
    style: { slot: 'sounds', pitch: 1.2, wave: 'sine' },
  },
].map((i) => ({ ...i, owned: false, availability: 'available', name: i.id }));

vi.mock('../account/api', () => ({ accountApi: { me: async () => ({ id: 'compte-test' }) } }));
vi.stubGlobal(
  'fetch',
  vi.fn(async () => ({
    ok: true,
    json: async () => ({
      catalogVersion: 1,
      seasons: [],
      items: ITEMS,
      loadout: { aura: 'aura-equipee' },
      balance: { jetons: 0, eclats: 0 },
    }),
  })),
);

const store = await import('./store');
const { previewLook } = await import('./item-preview');
await store.loadCosmetics();

const item = (id: string) => {
  const found = store.cosmeticsState()?.items.find((i) => i.id === id);
  if (!found) throw new Error(id);
  return found;
};

describe('aperçu 3D (previewLook)', () => {
  it('aura : scène d’échecs, l’aura seule, effet rejoué', () => {
    const p = previewLook(item('aura-couronne'));
    expect(p?.game).toBe('chess');
    expect(p?.effect).toBe(true);
    if (p?.game !== 'chess') throw new Error();
    expect(p.look.aura).toMatchObject({ color: '#f5c542', count: 120 });
    expect(p.look.board).toBeUndefined();
    expect(p.look.sets).toBeUndefined();
    expect(p.look.ownColors).toEqual(['w', 'b']);
  });

  it('set : les deux camps, sans effet', () => {
    const p = previewLook(item('set-atelier'));
    if (p?.game !== 'chess') throw new Error();
    expect(p.effect).toBe(false);
    expect(Object.keys(p.look.sets ?? {})).toEqual(['w', 'b']);
  });

  it('échiquier : les quatre teintes', () => {
    const p = previewLook(item('board-sable'));
    if (p?.game !== 'chess') throw new Error();
    expect(p.look.board).toEqual({
      light: '#f0e0c0',
      dark: '#8a6a40',
      frame: '#5a4020',
      base: '#3a2a10',
    });
  });

  it('dé et pions : scène de Ludo, toutes les couleurs', () => {
    const dice = previewLook(item('dice-givre'));
    if (dice?.game !== 'ludo') throw new Error();
    expect(dice.look.dice).toEqual({ body: '#e8f1f8', pip: '#3b5778', glow: '#9fd3ff' });
    const tokens = previewLook(item('tokens-verre'));
    if (tokens?.game !== 'ludo') throw new Error();
    expect(Object.keys(tokens.look.tokens ?? {})).toEqual(['red', 'green', 'yellow', 'blue']);
  });

  it('cadre et sons : pas d’aperçu 3D', () => {
    expect(previewLook(item('frame-or'))).toBeNull();
    expect(previewLook(item('sons-doux'))).toBeNull();
  });
});

describe('essai en partie', () => {
  afterEach(() => store.endTrial());

  it('l’objet essayé remplace l’équipement de son emplacement, et lui seul', () => {
    expect(store.myStyle('aura')).toEqual(item('aura-equipee').style);
    expect(store.startTrial('aura-couronne')?.id).toBe('aura-couronne');
    expect(store.myStyle('aura')).toEqual(item('aura-couronne').style);
    expect(store.myStyle('chess-set')).toBeNull(); // autres emplacements inchangés
    expect(store.trialItem()?.id).toBe('aura-couronne');
  });

  it('fin d’essai : l’équipement revient, rien n’a été équipé', () => {
    store.startTrial('aura-couronne');
    store.endTrial();
    expect(store.trialItem()).toBeNull();
    expect(store.myStyle('aura')).toEqual(item('aura-equipee').style);
    expect(store.cosmeticsState()?.loadout).toEqual({ aura: 'aura-equipee' });
  });

  it('aucun appel serveur pendant un essai (rien n’est équipé ni acheté)', () => {
    const calls = vi.mocked(fetch).mock.calls.length;
    store.startTrial('dice-givre');
    store.myStyle('dice');
    expect(vi.mocked(fetch).mock.calls.length).toBe(calls);
  });

  it('objet inconnu ou sans partie (cadre) : pas d’essai', () => {
    expect(store.startTrial('inconnu')).toBeNull();
    expect(store.startTrial('frame-or')).toBeNull();
    expect(store.trialItem()).toBeNull();
  });

  it('chaque objet s’essaie dans le bon jeu', () => {
    expect(store.trialGame(item('dice-givre'))).toBe('ludo');
    expect(store.trialGame(item('tokens-verre'))).toBe('ludo');
    expect(store.trialGame(item('aura-couronne'))).toBe('chess');
    expect(store.trialGame(item('frame-or'))).toBeNull();
  });
});

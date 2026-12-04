/**
 * Catalogue cosmétique (phase 3, G7), versionné (`CATALOG_VERSION`) et servi par le serveur. Le
 * client ne fait qu'afficher ce catalogue et équiper ce que le serveur l'autorise à équiper.
 *
 * Tout est PROCÉDURAL : couleurs, matériaux, paramètres de particules et de sons. Aucun modèle,
 * aucune texture ni aucun son tiers, donc aucune question de licence (le dépôt reste GPL-3.0).
 *
 * Aucun objet n'a d'effet sur le jeu : règles, coups légaux, IA, gains et succès sont identiques
 * quel que soit l'équipement (testé). Prix : paramètres à calibrer, jamais de boîte opaque — le
 * contenu exact de chaque objet est affiché.
 */
export const CATALOG_VERSION = 1;

export type Slot =
  | 'chess-board'
  | 'chess-set'
  | 'ludo-board'
  | 'ludo-tokens'
  | 'dice'
  | 'aura'
  | 'trail'
  | 'finisher'
  | 'sounds'
  | 'frame';

export const SLOTS: readonly Slot[] = [
  'chess-board',
  'chess-set',
  'ludo-board',
  'ludo-tokens',
  'dice',
  'aura',
  'trail',
  'finisher',
  'sounds',
  'frame',
];

export type Rarity = 'commun' | 'rare' | 'epique' | 'legendaire';

export interface Season {
  id: string;
  name: string;
  year: number;
  /** Fenêtre d'obtention des objets « limités » de la saison (ISO) ; absente = permanente. */
  from?: string;
  until?: string;
}

export const SEASONS: readonly Season[] = [
  { id: 'fondation', name: 'Fondation', year: 2026 },
  { id: 'ete-2026', name: 'Été 2026', year: 2026, from: '2026-06-21', until: '2026-09-22' },
  { id: 'hiver-2027', name: 'Hiver 2027', year: 2027, from: '2026-12-21', until: '2027-03-20' },
];

/** Matériau d'une pièce ou d'un pion (MeshStandardMaterial). */
export interface MatStyle {
  color?: string;
  roughness: number;
  metalness: number;
  emissive?: string;
  emissiveIntensity?: number;
  /** Vernis (0–1) : couche brillante par-dessus la matière (laque, porcelaine, galet poli). */
  clearcoat?: number;
  /** Irisation (0–1) : reflets changeants de la nacre ou d'une bulle de savon. */
  iridescence?: number;
  /** Reflet satiné (0–1), couleur facultative : tissu, velours. */
  sheen?: number;
  sheenColor?: string;
  /** Force des reflets de l'environnement (défaut 1 dès qu'une finition en a besoin). */
  envIntensity?: number;
  /**
   * Pions sans couleur propre : mélange la couleur de l'équipe vers `color` (0–1), par exemple vers
   * un blanc nacré, sans perdre la couleur qui identifie le joueur.
   */
  tint?: { color: string; amount: number };
}

export interface ParticleStyle {
  color: string;
  /** Nombre de particules (bureau) ; réduit sur mobile (LOD par rareté). */
  count: number;
  size: number;
  /** Rayon d'expansion (aura, finisher) ou longueur de traînée. */
  spread: number;
  /** Durée, plafonnée côté client à la durée d'animation maximale de la v2 (700 ms). */
  durationMs: number;
}

export type Style =
  | { slot: 'chess-board'; light: string; dark: string; frame: string; base: string }
  | { slot: 'chess-set'; white: MatStyle; black: MatStyle }
  | { slot: 'ludo-board'; paper: string; base: string }
  | { slot: 'ludo-tokens'; mat: MatStyle }
  | { slot: 'dice'; body: string; pip: string; edge?: string; glow?: string }
  | { slot: 'aura' | 'trail' | 'finisher'; particles: ParticleStyle }
  | { slot: 'sounds'; pitch: number; wave: 'sine' | 'triangle' | 'square' }
  | { slot: 'frame'; color: string; width: number };

export interface CatalogItem {
  id: string;
  slot: Slot;
  name: string;
  description: string;
  rarity: Rarity;
  season: string;
  /** Limité dans le temps à l'obtention (fenêtre de la saison) ; reste visible ensuite. */
  limited: boolean;
  /** Payant uniquement : seulement contre des Éclats, jamais des Jetons. */
  payingOnly: boolean;
  /** Prix (null = non vendu dans cette monnaie). Les objets par défaut sont gratuits. */
  priceJetons: number | null;
  priceEclats: number | null;
  /** Objet de base, possédé par tous. */
  isDefault?: boolean;
  style: Style;
}

/** Prix de départ par rareté (à calibrer ; voir README). */
export const PRICES = {
  commun: { jetons: 100, eclats: null },
  rare: { jetons: 250, eclats: null },
  epique: { jetons: 1200, eclats: 300 },
  legendaire: { jetons: 3000, eclats: 700 },
  payingOnly: { rare: 150, epique: 400, legendaire: 900 },
} as const;

const mat = (
  color: string | undefined,
  roughness: number,
  metalness: number,
  emissive?: string,
  emissiveIntensity?: number,
): MatStyle => ({
  ...(color ? { color } : {}),
  roughness,
  metalness,
  ...(emissive ? { emissive, emissiveIntensity: emissiveIntensity ?? 0.3 } : {}),
});
/** Ajoute une finition (vernis, irisation…) à un matériau. */
const fin = (m: MatStyle, extra: Partial<MatStyle>): MatStyle => ({ ...m, ...extra });
const particles = (
  color: string,
  count: number,
  size: number,
  spread: number,
  durationMs: number,
): ParticleStyle => ({ color, count, size, spread, durationMs });

type Def = Omit<CatalogItem, 'priceJetons' | 'priceEclats' | 'limited' | 'payingOnly'> & {
  limited?: boolean;
  payingOnly?: boolean;
};

function priced(def: Def): CatalogItem {
  const payingOnly = def.payingOnly ?? false;
  if (def.isDefault) {
    return { ...def, limited: false, payingOnly: false, priceJetons: 0, priceEclats: null };
  }
  if (payingOnly) {
    const eclats = def.rarity === 'commun' ? PRICES.payingOnly.rare : PRICES.payingOnly[def.rarity];
    return {
      ...def,
      limited: def.limited ?? false,
      payingOnly,
      priceJetons: null,
      priceEclats: eclats,
    };
  }
  const p = PRICES[def.rarity];
  return {
    ...def,
    limited: def.limited ?? false,
    payingOnly,
    priceJetons: p.jetons,
    priceEclats: p.eclats,
  };
}

const F = 'fondation';

const DEFS: Def[] = [
  // --- Objets de base (gratuits, possédés par tous) ----------------------------------------
  {
    id: 'default-chess-board',
    slot: 'chess-board',
    name: 'Échiquier classique',
    description: 'Bois clair et foncé, cadre brun.',
    rarity: 'commun',
    season: F,
    isDefault: true,
    style: {
      slot: 'chess-board',
      light: '#d9c196',
      dark: '#8b6544',
      frame: '#3a2a1f',
      base: '#2e2119',
    },
  },
  {
    id: 'default-chess-set',
    slot: 'chess-set',
    name: 'Pièces classiques',
    description: 'Ivoire et ébène satinés.',
    rarity: 'commun',
    season: F,
    isDefault: true,
    style: {
      slot: 'chess-set',
      white: mat('#efe6d2', 0.45, 0.05),
      black: mat('#2b2622', 0.35, 0.1),
    },
  },
  {
    id: 'default-ludo-board',
    slot: 'ludo-board',
    name: 'Plateau classique',
    description: 'Papier crème, socle brun.',
    rarity: 'commun',
    season: F,
    isDefault: true,
    style: { slot: 'ludo-board', paper: '#f4efe3', base: '#3a2a1f' },
  },
  {
    id: 'default-ludo-tokens',
    slot: 'ludo-tokens',
    name: 'Pions classiques',
    description: 'Pions mats aux couleurs du joueur.',
    rarity: 'commun',
    season: F,
    isDefault: true,
    style: { slot: 'ludo-tokens', mat: mat(undefined, 0.45, 0) },
  },
  {
    id: 'default-dice',
    slot: 'dice',
    name: 'Dé blanc',
    description: 'Dé blanc, points noirs.',
    rarity: 'commun',
    season: F,
    isDefault: true,
    style: { slot: 'dice', body: '#fbf8f1', pip: '#1d1b18' },
  },
  {
    id: 'default-sounds',
    slot: 'sounds',
    name: 'Sons de base',
    description: 'Bruitages discrets.',
    rarity: 'commun',
    season: F,
    isDefault: true,
    style: { slot: 'sounds', pitch: 1, wave: 'triangle' },
  },

  // --- Commun ---------------------------------------------------------------------------------
  {
    id: 'board-bois-clair',
    slot: 'chess-board',
    name: 'Bois clair',
    description: 'Érable et noyer clair.',
    rarity: 'commun',
    season: F,
    style: {
      slot: 'chess-board',
      light: '#ecd9b4',
      dark: '#b08455',
      frame: '#6d4b2c',
      base: '#4a3220',
    },
  },
  {
    id: 'board-bois-sombre',
    slot: 'chess-board',
    name: 'Bois sombre',
    description: 'Noyer et wengé.',
    rarity: 'commun',
    season: F,
    style: {
      slot: 'chess-board',
      light: '#b99a75',
      dark: '#5a3f2a',
      frame: '#2a1c13',
      base: '#1e140d',
    },
  },
  {
    id: 'set-ecole',
    slot: 'chess-set',
    name: 'École',
    description: 'Bois mat, comme au club.',
    rarity: 'commun',
    season: F,
    style: { slot: 'chess-set', white: mat('#e6d3ad', 0.85, 0), black: mat('#5b3a22', 0.85, 0) },
  },
  {
    id: 'tokens-galets',
    slot: 'ludo-tokens',
    name: 'Galets',
    description: 'Pions polis comme des galets.',
    rarity: 'commun',
    season: F,
    style: { slot: 'ludo-tokens', mat: fin(mat(undefined, 0.35, 0.05), { clearcoat: 0.6 }) },
  },
  {
    id: 'sounds-salon',
    slot: 'sounds',
    name: 'Salon calme',
    description: 'Sons plus graves et feutrés.',
    rarity: 'commun',
    season: F,
    style: { slot: 'sounds', pitch: 0.8, wave: 'sine' },
  },
  {
    id: 'aura-lueur-blanche',
    slot: 'aura',
    name: 'Lueur blanche',
    description: 'Brève lueur blanche à chaque prise.',
    rarity: 'commun',
    season: F,
    style: { slot: 'aura', particles: particles('#ffffff', 24, 0.08, 0.5, 350) },
  },

  // --- Rare -----------------------------------------------------------------------------------
  {
    id: 'board-marbre',
    slot: 'chess-board',
    name: 'Marbre',
    description: 'Marbre blanc et vert de mer.',
    rarity: 'rare',
    season: F,
    style: {
      slot: 'chess-board',
      light: '#e9e7e1',
      dark: '#4c6b63',
      frame: '#c8c3b6',
      base: '#8f8a80',
    },
  },
  {
    id: 'set-staunton-laque',
    slot: 'chess-set',
    name: 'Staunton laqué',
    description: 'Laque brillante, reflets doux.',
    rarity: 'rare',
    season: F,
    style: {
      slot: 'chess-set',
      white: fin(mat('#e8d8b4', 0.35, 0.05), { clearcoat: 1, envIntensity: 0.45 }),
      black: fin(mat('#1b1716', 0.3, 0.1), { clearcoat: 1, envIntensity: 0.8 }),
    },
  },
  {
    id: 'tokens-verre',
    slot: 'ludo-tokens',
    name: 'Verre dépoli',
    description: 'Pions translucides, reflets givrés.',
    rarity: 'rare',
    season: F,
    style: {
      slot: 'ludo-tokens',
      mat: fin(mat(undefined, 0.1, 0, '#ffffff', 0.12), { clearcoat: 1 }),
    },
  },
  {
    id: 'dice-filets-dores',
    slot: 'dice',
    name: 'Filets dorés',
    description: 'Dé ivoire, bordures dorées.',
    rarity: 'rare',
    season: F,
    style: { slot: 'dice', body: '#f8efd8', pip: '#3a2a12', edge: '#c9a13b' },
  },
  {
    id: 'sounds-horloge',
    slot: 'sounds',
    name: 'Horloge d’échecs',
    description: 'Sons secs, comme une pendule.',
    rarity: 'rare',
    season: F,
    style: { slot: 'sounds', pitch: 1.35, wave: 'square' },
  },
  {
    id: 'trail-court',
    slot: 'trail',
    name: 'Traînée courte',
    description: 'Fine traînée derrière la pièce jouée.',
    rarity: 'rare',
    season: F,
    style: { slot: 'trail', particles: particles('#f0c25e', 18, 0.07, 0.3, 420) },
  },
  {
    id: 'aura-argent',
    slot: 'aura',
    name: 'Aura argentée',
    description: 'Éclat argenté à chaque prise.',
    rarity: 'rare',
    season: F,
    style: { slot: 'aura', particles: particles('#d8dde8', 40, 0.09, 0.7, 450) },
  },

  // --- Épique ---------------------------------------------------------------------------------
  {
    id: 'board-jardin-nuit',
    slot: 'chess-board',
    name: 'Jardin de nuit',
    description: 'Bleu nuit et ardoise, contraste préservé.',
    rarity: 'epique',
    season: F,
    style: {
      slot: 'chess-board',
      light: '#9fb0c8',
      dark: '#2c3a55',
      frame: '#141a28',
      base: '#0c111b',
    },
  },
  {
    id: 'set-metal-brosse',
    slot: 'chess-set',
    name: 'Métal brossé',
    description: 'Acier et bronze brossés.',
    rarity: 'epique',
    season: F,
    style: {
      slot: 'chess-set',
      white: mat('#c9ccd1', 0.35, 0.85),
      black: mat('#6b4a2a', 0.4, 0.8),
    },
  },
  {
    id: 'tokens-lanternes',
    slot: 'ludo-tokens',
    name: 'Lanternes',
    description: 'Pions qui luisent doucement de l’intérieur.',
    rarity: 'epique',
    season: F,
    style: { slot: 'ludo-tokens', mat: mat(undefined, 0.35, 0.05, '#ffcf6b', 0.35) },
  },
  {
    id: 'dice-grave',
    slot: 'dice',
    name: 'Dé gravé',
    description: 'Ardoise gravée, points dorés.',
    rarity: 'epique',
    season: F,
    style: { slot: 'dice', body: '#3b4048', pip: '#e8c46a', edge: '#e8c46a' },
  },
  {
    id: 'trail-particules',
    slot: 'trail',
    name: 'Particules légères',
    description: 'Nuée légère derrière chaque déplacement.',
    rarity: 'epique',
    season: F,
    style: { slot: 'trail', particles: particles('#9fd8ff', 36, 0.08, 0.45, 500) },
  },
  {
    id: 'aura-flamme-froide',
    slot: 'aura',
    name: 'Flamme froide',
    description: 'Flamme bleutée à chaque prise.',
    rarity: 'epique',
    season: F,
    style: { slot: 'aura', particles: particles('#6fc3ff', 70, 0.1, 0.9, 550) },
  },
  {
    id: 'finisher-arrivee',
    slot: 'finisher',
    name: 'Arrivée cinématique',
    description: 'Gerbe dorée au mat ou à l’arrivée d’un pion.',
    rarity: 'epique',
    season: F,
    style: { slot: 'finisher', particles: particles('#ffd56b', 90, 0.1, 1.4, 650) },
  },
  {
    id: 'ludo-board-nuit',
    slot: 'ludo-board',
    name: 'Plateau du soir',
    description: 'Papier gris bleu, socle sombre.',
    rarity: 'epique',
    season: F,
    style: { slot: 'ludo-board', paper: '#dfe3ea', base: '#1c2230' },
  },

  // --- Légendaire -----------------------------------------------------------------------------
  {
    id: 'board-aurore',
    slot: 'chess-board',
    name: 'Aurore',
    description: 'Rose et violet d’aube, cadre nacré.',
    rarity: 'legendaire',
    season: F,
    style: {
      slot: 'chess-board',
      light: '#f3d9d6',
      dark: '#7a4f86',
      frame: '#e8dff0',
      base: '#3a2547',
    },
  },
  {
    id: 'set-obsidienne',
    slot: 'chess-set',
    name: 'Obsidienne',
    description: 'Verre volcanique et quartz, reflets profonds.',
    rarity: 'legendaire',
    season: F,
    style: {
      slot: 'chess-set',
      white: fin(mat('#e9edf4', 0.12, 0.15, '#bcd6ff', 0.06), { clearcoat: 1, envIntensity: 0.5 }),
      black: fin(mat('#0d0d12', 0.05, 0.6, '#5a3d8a', 0.18), { clearcoat: 1 }),
    },
  },
  {
    id: 'tokens-comete',
    slot: 'ludo-tokens',
    name: 'Comète',
    description: 'Pions lumineux comme des comètes.',
    rarity: 'legendaire',
    season: F,
    style: { slot: 'ludo-tokens', mat: mat(undefined, 0.2, 0.3, '#ffffff', 0.45) },
  },
  {
    id: 'dice-anime',
    slot: 'dice',
    name: 'Dé astral',
    description: 'Dé nuit étoilée, lueur douce.',
    rarity: 'legendaire',
    season: F,
    style: { slot: 'dice', body: '#1b1f3a', pip: '#ffffff', edge: '#8fa8ff', glow: '#8fa8ff' },
  },
  {
    id: 'aura-ample',
    slot: 'aura',
    name: 'Capture ample',
    description: 'Grande aura de capture, ample mais lisible.',
    rarity: 'legendaire',
    season: F,
    style: { slot: 'aura', particles: particles('#ff9de2', 120, 0.11, 1.2, 600) },
  },
  {
    id: 'finisher-aurore',
    slot: 'finisher',
    name: 'Finale aurore',
    description: 'Couronne de lumière au mat ou à l’arrivée.',
    rarity: 'legendaire',
    season: F,
    style: { slot: 'finisher', particles: particles('#ffb8f0', 160, 0.12, 1.8, 700) },
  },

  // --- Payant uniquement (Éclats seulement) -----------------------------------------------------
  {
    id: 'board-signature-ebene',
    slot: 'chess-board',
    name: 'Signature ébène',
    description: 'Ébène et ivoire, filet doré.',
    rarity: 'rare',
    season: F,
    payingOnly: true,
    style: {
      slot: 'chess-board',
      light: '#efe4cc',
      dark: '#231b17',
      frame: '#c9a13b',
      base: '#120d0a',
    },
  },
  {
    id: 'frame-sceau',
    slot: 'frame',
    name: 'Sceau',
    description: 'Cadre de profil couleur cire.',
    rarity: 'rare',
    season: F,
    payingOnly: true,
    style: { slot: 'frame', color: '#b8322a', width: 3 },
  },
  {
    id: 'set-atelier',
    slot: 'chess-set',
    name: 'Atelier du sculpteur',
    description: 'Plâtre et terre cuite.',
    rarity: 'epique',
    season: F,
    payingOnly: true,
    style: { slot: 'chess-set', white: mat('#d9d6cc', 0.95, 0), black: mat('#a5532e', 0.8, 0) },
  },
  {
    id: 'tokens-porcelaine',
    slot: 'ludo-tokens',
    name: 'Porcelaine d’édition',
    description: 'Pions de porcelaine glacée.',
    rarity: 'epique',
    season: F,
    payingOnly: true,
    style: {
      slot: 'ludo-tokens',
      mat: fin(mat(undefined, 0.15, 0.05, '#ffffff', 0.08), { clearcoat: 1 }),
    },
  },
  {
    id: 'sounds-grande-salle',
    slot: 'sounds',
    name: 'Grande salle',
    description: 'Sons amples et résonnants.',
    rarity: 'epique',
    season: F,
    payingOnly: true,
    style: { slot: 'sounds', pitch: 0.65, wave: 'sine' },
  },
  {
    id: 'board-maitre',
    slot: 'chess-board',
    name: 'Maître',
    description: 'Acajou et érable, cadre or.',
    rarity: 'legendaire',
    season: F,
    payingOnly: true,
    style: {
      slot: 'chess-board',
      light: '#f0dcb0',
      dark: '#6a2f1c',
      frame: '#d4af37',
      base: '#2b130b',
    },
  },
  {
    id: 'aura-couronne',
    slot: 'aura',
    name: 'Couronne',
    description: 'Couronne dorée à chaque prise.',
    rarity: 'legendaire',
    season: F,
    payingOnly: true,
    style: { slot: 'aura', particles: particles('#ffd700', 110, 0.12, 1.1, 600) },
  },
  {
    id: 'dice-meteore',
    slot: 'dice',
    name: 'Météore',
    description: 'Dé de roche brûlante.',
    rarity: 'legendaire',
    season: F,
    payingOnly: true,
    style: { slot: 'dice', body: '#2a1a14', pip: '#ffb347', edge: '#ff6a2a', glow: '#ff6a2a' },
  },

  // --- Saisons limitées -------------------------------------------------------------------------
  {
    id: 'board-sable-ete',
    slot: 'chess-board',
    name: 'Sable d’été',
    description: 'Sable et lagon (saison passée).',
    rarity: 'rare',
    season: 'ete-2026',
    limited: true,
    style: {
      slot: 'chess-board',
      light: '#f2e3c2',
      dark: '#3e8a92',
      frame: '#d6bf8f',
      base: '#7a6a4d',
    },
  },
  {
    id: 'tokens-coquillages',
    slot: 'ludo-tokens',
    name: 'Coquillages',
    description: 'Nacre irisée (saison passée).',
    rarity: 'rare',
    season: 'ete-2026',
    limited: true,
    style: {
      slot: 'ludo-tokens',
      mat: fin(mat(undefined, 0.2, 0.15, '#ffe9f2', 0.1), {
        iridescence: 1,
        clearcoat: 1,
        tint: { color: '#fff1f6', amount: 0.25 },
      }),
    },
  },
  {
    id: 'board-solstice',
    slot: 'chess-board',
    name: 'Solstice',
    description: 'Givre et nuit polaire (collection Solstice).',
    rarity: 'epique',
    season: 'hiver-2027',
    limited: true,
    style: {
      slot: 'chess-board',
      light: '#e8f1f8',
      dark: '#3b5778',
      frame: '#a9c3db',
      base: '#16263a',
    },
  },
  {
    id: 'dice-givre',
    slot: 'dice',
    name: 'Givre',
    description: 'Dé de glace (collection Solstice).',
    rarity: 'epique',
    season: 'hiver-2027',
    limited: true,
    style: { slot: 'dice', body: '#e9f4fb', pip: '#2b5a85', edge: '#9cc7ea' },
  },
];

export const CATALOG: readonly CatalogItem[] = DEFS.map(priced);

export function itemById(id: string): CatalogItem | undefined {
  return CATALOG.find((i) => i.id === id);
}

export function defaultItem(slot: Slot): CatalogItem | undefined {
  return CATALOG.find((i) => i.slot === slot && i.isDefault);
}

/** Disponibilité à l'achat aujourd'hui (les objets limités hors fenêtre restent VISIBLES). */
export function availability(
  item: CatalogItem,
  now: Date = new Date(),
): 'available' | 'past' | 'upcoming' | 'default' {
  if (item.isDefault) return 'default';
  if (!item.limited) return 'available';
  const season = SEASONS.find((s) => s.id === item.season);
  if (!season?.from || !season.until) return 'available';
  if (now < new Date(season.from)) return 'upcoming';
  if (now >= new Date(season.until)) return 'past';
  return 'available';
}

import { z } from 'zod';

/**
 * Manifeste d'un cosmétique : un fichier JSON par objet (`manifests/<id>.json`), validé par ce
 * schéma au démarrage du serveur et dans les tests. Ajouter un skin = ajouter un fichier ; le
 * moteur ne change que pour un nouveau préréglage d'effet, réutilisable ensuite par tous.
 *
 * Aucun objet n'a d'effet sur le jeu : un manifeste ne décrit que l'apparence, le prix et les
 * effets visuels ou sonores (pas de pay-to-win, pas de boîte opaque).
 */

export const SLOTS = [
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
  'voice',
] as const;
export type Slot = (typeof SLOTS)[number];

export const RARITIES = ['commun', 'rare', 'epique', 'legendaire'] as const;
export type Rarity = (typeof RARITIES)[number];

const hex = z.string().regex(/^#[0-9a-f]{6}$/, 'couleur attendue au format #rrggbb (minuscules)');
const unit = z.number().min(0).max(1);
const id = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'identifiant en kebab-case minuscule');

/** Grains procéduraux des pièces et des pions (Lot 4), dessinés par le shader du matériau. */
export const GRAINS = ['veinage', 'ivoire', 'patine', 'cauris', 'perles'] as const;

/**
 * Motifs de plateau (Lot 4), dessinés par le shader du plateau : formes géométriques simples
 * recréées et paramétrées (points, chevrons, losanges, cercles), jamais la copie d'un tissu existant.
 */
export const BOARD_MOTIFS = ['bogolan', 'wax'] as const;
export const boardMotifSchema = z.strictObject({
  kind: z.enum(BOARD_MOTIFS),
  /** Encre principale du motif. */
  ink: hex,
  /** Seconde couleur (points, centres). */
  accent: hex,
});

/** Matériau d'une pièce ou d'un pion (MeshStandardMaterial, ou physique pour les finitions). */
export const matStyleSchema = z.strictObject({
  color: hex.optional(),
  roughness: unit,
  metalness: unit,
  emissive: hex.optional(),
  emissiveIntensity: z.number().min(0).max(2).optional(),
  /** Vernis (0–1) : couche brillante par-dessus la matière (laque, porcelaine, galet poli). */
  clearcoat: unit.optional(),
  /** Irisation (0–1) : reflets changeants de la nacre ou d'une bulle de savon. */
  iridescence: unit.optional(),
  /** Reflet satiné (0–1), couleur facultative : tissu, velours. */
  sheen: unit.optional(),
  sheenColor: hex.optional(),
  /** Force des reflets de l'environnement (défaut 1 dès qu'une finition en a besoin). */
  envIntensity: z.number().min(0).max(2).optional(),
  /**
   * Pions sans couleur propre : mélange la couleur de l'équipe vers `color` (0–1), par exemple vers
   * un blanc nacré, sans perdre la couleur qui identifie le joueur.
   */
  tint: z.strictObject({ color: hex, amount: unit }).optional(),
  /**
   * Grain procédural (Lot 4) : motif calculé dans le shader du matériau, sans texture ni fichier
   * (veinage du bois, patine du bronze, cauris, perles de verre). `color` : couleur du motif.
   */
  grain: z.strictObject({ kind: z.enum(GRAINS), color: hex }).optional(),
  /**
   * Kintsugi (Lot 4) : couleur des veines qui se dessinent sur la pièce prise, juste avant
   * qu'elle quitte l'échiquier (sans animation en mode réduit : les veines sont posées d'un coup).
   */
  veins: hex.optional(),
});

/**
 * Évolution d'un pion de Ludo au rang 3 (« rang de chasseur », Lot 3) : la forme posée sur le pion
 * et la couleur de son accent. Purement visuel.
 */
export const HUNTER_FORMS = ['couronne', 'etoile', 'flamme', 'ailes'] as const;
export const hunterStyleSchema = z.strictObject({
  form: z.enum(HUNTER_FORMS),
  accent: hex,
});

export const particleStyleSchema = z.strictObject({
  color: hex,
  count: z.number().int().min(1).max(160),
  size: z.number().positive().max(1),
  spread: z.number().positive().max(5),
  durationMs: z.number().int().min(100).max(1000),
});

/** Packs de voix (Lot 5). `ma-voix` : enregistrements du joueur, jamais diffusés. */
export const VOICE_PACK_IDS = ['commentateur', 'griot', 'robot', 'ma-voix'] as const;

/** Apparence : les mêmes champs que le moteur lit aujourd'hui, par emplacement. */
export const lookSchema = z.discriminatedUnion('slot', [
  z.strictObject({
    slot: z.literal('chess-board'),
    light: hex,
    dark: hex,
    frame: hex,
    base: hex,
    motif: boardMotifSchema.optional(),
  }),
  z.strictObject({ slot: z.literal('chess-set'), white: matStyleSchema, black: matStyleSchema }),
  z.strictObject({
    slot: z.literal('ludo-board'),
    paper: hex,
    base: hex,
    motif: boardMotifSchema.optional(),
  }),
  z.strictObject({
    slot: z.literal('ludo-tokens'),
    mat: matStyleSchema,
    /** Rang de chasseur (Lot 3) : forme évoluée du pion à 3 prises. Absent : couronne. */
    hunter: hunterStyleSchema.optional(),
  }),
  z.strictObject({
    slot: z.literal('dice'),
    body: hex,
    pip: hex,
    edge: hex.optional(),
    glow: hex.optional(),
  }),
  z.strictObject({ slot: z.literal('aura'), particles: particleStyleSchema }),
  z.strictObject({ slot: z.literal('trail'), particles: particleStyleSchema }),
  z.strictObject({ slot: z.literal('finisher'), particles: particleStyleSchema }),
  z.strictObject({
    slot: z.literal('sounds'),
    pitch: z.number().min(0.5).max(2),
    wave: z.enum(['sine', 'triangle', 'square']),
  }),
  z.strictObject({ slot: z.literal('frame'), color: hex, width: z.number().min(0).max(12) }),
  /** Lot 5 : pack de voix (répliques dans le code client, voice/packs.ts). */
  z.strictObject({ slot: z.literal('voice'), pack: z.enum(VOICE_PACK_IDS) }),
]);

/**
 * Leitmotiv d'un Légendaire (Lot 5) : 3 notes (MIDI, 36 à 96) et un timbre. Le moteur le décline
 * en prise, montée de rang et victoire ; il n'est joué que pour le joueur qui l'a équipé.
 */
const midi = z.number().int().min(36).max(96);
export const leitmotivSchema = z.strictObject({
  notes: z.tuple([midi, midi, midi]),
  wave: z.enum(['sine', 'triangle', 'square']),
});
export type Leitmotiv = z.infer<typeof leitmotivSchema>;

/** Événements de jeu auxquels un effet peut répondre (bus d'événements, étape 0.c). */
export const EFFECT_EVENTS = [
  'onMove',
  'onCapture',
  'onCheck',
  'onPromote',
  'onHome',
  'onWin',
  'onRankUp',
] as const;
export type EffectEvent = (typeof EFFECT_EVENTS)[number];

/** Préréglages du moteur ; un nouveau préréglage s'ajoute ici et dans le moteur, une seule fois. */
export const EFFECT_PRESETS = [
  'burst',
  'trail',
  'ring',
  'shatter',
  'dissolve',
  'leitmotiv',
  /** Lot 4 : veines d'or sur la pièce prise (matériau `veins` du set). */
  'kintsugi',
] as const;

const effectSchema = z.strictObject({
  preset: z.enum(EFFECT_PRESETS),
  /** Paramètres propres au préréglage (couleur, nombre de notes…), lus par le moteur. */
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
});

/** Ce que devient un effet en mode réduit (`prefers-reduced-motion` ou réglage du jeu). */
const reducedSchema = z.enum(['none', 'fade', 'static']);

export const ALLOWED_LICENCES = ['CC0-1.0', 'CC-BY-4.0', 'MIT', 'OFL-1.1'] as const;

const licenceSchema = z.discriminatedUnion('type', [
  /** Généré par le code du dépôt : aucun fichier tiers. */
  z.strictObject({ type: z.literal('procedural'), note: z.string().min(1) }),
  /** Fichiers d'`assets` : chacun figure dans ASSETS_LICENCES.md avec sa licence. */
  z.strictObject({ type: z.literal('assets'), licences: z.array(z.enum(ALLOWED_LICENCES)).min(1) }),
]);

/** Coût de l'objet lui-même (le modèle de base partagé est mesuré à part, par un test). */
export const budgetSchema = z.strictObject({
  triangles: z.number().int().min(0),
  drawCalls: z.number().int().min(0),
  textureKB: z.number().min(0),
  gltfKB: z.number().min(0),
  particles: z.number().int().min(0),
});
export type Budget = z.infer<typeof budgetSchema>;

export const manifestSchema = z.strictObject({
  $schema: z.string().optional(),
  id,
  /** Emplacement d'équipement (= `look.slot`). */
  category: z.enum(SLOTS),
  rarity: z.enum(RARITIES),
  /** Collection éditoriale (bible visuelle) ; une saison peut en contenir plusieurs. */
  collection: id,
  season: id,
  /** Ordre d'affichage dans la boutique. */
  order: z.number().int().min(0),
  name: z.string().min(1).max(40),
  description: z.string().min(1).max(120),
  isDefault: z.boolean().optional(),
  /**
   * Inclus pour tous les comptes sans être l'objet de base (rien à acheter, rien au grand livre) :
   * par exemple le pack « Ma voix », qui n'est que les enregistrements du joueur.
   */
  included: z.boolean().optional(),
  /** Limité à la fenêtre de sa saison pour l'obtention ; reste visible ensuite. */
  limited: z.boolean(),
  /** Seulement contre des Éclats. */
  payingOnly: z.boolean(),
  price: z.strictObject({
    jetons: z.number().int().min(0).nullable(),
    eclats: z.number().int().min(0).nullable(),
  }),
  look: lookSchema,
  /** Obligatoire pour un Légendaire, réservé aux Légendaires. */
  leitmotiv: leitmotivSchema.optional(),
  /** Fichiers utilisés, relatifs à `packages/cosmetics/assets/` (vide : tout est procédural). */
  assets: z.array(z.string().regex(/^[a-z0-9/_.-]+$/)),
  budget: budgetSchema,
  licence: licenceSchema,
  effects: z.partialRecord(z.enum(EFFECT_EVENTS), effectSchema),
  reduced: z.partialRecord(z.enum(EFFECT_EVENTS), reducedSchema),
});

export type Manifest = z.infer<typeof manifestSchema>;
export type Look = z.infer<typeof lookSchema>;
export type MatStyle = z.infer<typeof matStyleSchema>;
export type ParticleStyle = z.infer<typeof particleStyleSchema>;
export type HunterStyle = z.infer<typeof hunterStyleSchema>;
export type BoardMotif = z.infer<typeof boardMotifSchema>;
export type Grain = NonNullable<MatStyle['grain']>;

export const seasonSchema = z.strictObject({
  id,
  name: z.string().min(1),
  year: z.number().int(),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  until: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});
export type Season = z.infer<typeof seasonSchema>;

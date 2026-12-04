import type { Budget, Rarity, Slot } from './schema';

/**
 * Budgets par catégorie (plan du Lot 0, § 3) : coût propre de l'objet. Le modèle de base partagé
 * (pièces, pions, plateaux) est mesuré à part par un test du client. Textures en Ko (une texture de
 * 512 px compressée ≈ 128 Ko).
 */
type Limits = Budget;

const NONE: Limits = { triangles: 0, drawCalls: 1, textureKB: 0, gltfKB: 0, particles: 0 };

const LIMITS: Record<Slot, Limits> = {
  'chess-set': { triangles: 3000, drawCalls: 12, textureKB: 128, gltfKB: 150, particles: 0 },
  'ludo-tokens': { triangles: 1500, drawCalls: 4, textureKB: 64, gltfKB: 60, particles: 0 },
  dice: { triangles: 1500, drawCalls: 2, textureKB: 64, gltfKB: 60, particles: 0 },
  'chess-board': { triangles: 4000, drawCalls: 4, textureKB: 200, gltfKB: 200, particles: 0 },
  'ludo-board': { triangles: 4000, drawCalls: 4, textureKB: 200, gltfKB: 200, particles: 0 },
  // Gerbe : nuage de points + anneau au sol (96 triangles).
  aura: { triangles: 128, drawCalls: 2, textureKB: 16, gltfKB: 0, particles: 160 },
  trail: { triangles: 0, drawCalls: 2, textureKB: 16, gltfKB: 0, particles: 160 },
  finisher: { triangles: 128, drawCalls: 2, textureKB: 16, gltfKB: 0, particles: 160 },
  sounds: NONE,
  frame: NONE,
  voice: NONE,
};

/** Un Légendaire peut porter un modèle unique plus détaillé. */
const LEGENDARY_TRIANGLES: Partial<Record<Slot, number>> = {
  'chess-set': 5000,
  'ludo-tokens': 3000,
};

export function budgetLimits(slot: Slot, rarity: Rarity): Limits {
  const base = LIMITS[slot];
  const legendary = rarity === 'legendaire' ? LEGENDARY_TRIANGLES[slot] : undefined;
  return legendary === undefined ? base : { ...base, triangles: legendary };
}

/** Particules affichées au plus sur mobile (moteur d'effets). */
export const MOBILE_MAX_PARTICLES = 60;

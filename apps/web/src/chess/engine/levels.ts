/**
 * Niveaux de difficulté contre Stockfish (stockfish@19.0.1, lite-single).
 * Valeurs CALIBRÉES par des parties automatiques (scripts/calibrate-levels.ts) ;
 * les résultats et la méthode sont dans le README. Aucune dépendance : ce fichier
 * est importé tel quel par le script Node de calibration (seul un import de type).
 *
 * - randomMoveRate : part des coups choisis au hasard parmi les coups légaux, sans moteur ;
 * - skill : option UCI « Skill Level » (0–20), honorée par lite-single ;
 * - movetimeMs / depth : limites de recherche (la première atteinte arrête le moteur) ;
 * - minThinkMs : délai minimal affiché « L'adversaire réfléchit… » (confort, pas de la force).
 */

// Import de type uniquement (effacé à l'exécution) : le fichier reste lisible par Node seul.
import type { AiLevelId } from '@jeux/chess-core';

export type { AiLevelId };

export interface AiLevel {
  id: AiLevelId;
  label: string;
  description: string;
  randomMoveRate: number;
  skill: number;
  movetimeMs: number;
  depth?: number;
  minThinkMs: number;
  /** Bonus : moteur multi-thread si la page le permet (Expert uniquement). */
  multiThread?: boolean;
}

export const AI_LEVELS: readonly AiLevel[] = [
  {
    id: 'very-easy',
    label: 'Très facile',
    description: 'Joue souvent au hasard. Idéal pour découvrir.',
    randomMoveRate: 0.4,
    skill: 0,
    movetimeMs: 50,
    depth: 1,
    minThinkMs: 600,
  },
  {
    id: 'beginner',
    label: 'Débutant',
    description: 'Fait encore des erreurs grossières.',
    randomMoveRate: 0.3,
    skill: 0,
    movetimeMs: 80,
    depth: 2,
    minThinkMs: 600,
  },
  {
    id: 'intermediate',
    label: 'Intermédiaire',
    description: 'Solide, mais laisse des occasions.',
    randomMoveRate: 0.12,
    skill: 2,
    movetimeMs: 100,
    depth: 3,
    minThinkMs: 500,
  },
  {
    id: 'advanced',
    label: 'Avancé',
    description: 'Un adversaire exigeant.',
    randomMoveRate: 0,
    skill: 10,
    movetimeMs: 500,
    minThinkMs: 400,
  },
  {
    id: 'expert',
    label: 'Expert',
    description: 'La force maximale du moteur, très au-dessus d’un joueur humain.',
    randomMoveRate: 0,
    skill: 20,
    movetimeMs: 1500,
    minThinkMs: 0,
    multiThread: true,
  },
];

export function levelById(id: AiLevelId): AiLevel {
  const level = AI_LEVELS.find((l) => l.id === id);
  if (!level) throw new Error(`Niveau inconnu : ${id}`);
  return level;
}

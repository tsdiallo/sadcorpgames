import type { MoveRecord } from '@jeux/chess-core';
import type { LudoEvent } from '@jeux/ludo-core';
import type { Outcome } from './rules.js';

/**
 * Catalogue des succès (phase 3, G6), versionné dans le code. Calculés UNIQUEMENT côté serveur,
 * à la fin d'une partie arbitrée et éligible (identifiée par games.id) : jamais d'auto-déclaration
 * du client. Chaque succès se débloque une fois et peut verser, une fois, une récompense plafonnée
 * (20 à 200 Jetons ; quelques-uns quelques Éclats). Aucun n'a d'effet sur le jeu.
 *
 * Écartés volontairement : « Feuille de partie » (revoir une partie jusqu'au bout) se passe dans le
 * navigateur, le serveur ne peut pas l'observer sans auto-déclaration.
 */
export const CATALOG_VERSION = 1;

export interface AchievementContext {
  kind: 'chess' | 'ludo';
  seat: string;
  outcome: Outcome;
  status: string;
  vsAi: boolean;
  aiLevel: string | null;
  playerCount: number;
  moves: MoveRecord[];
  events: LudoEvent[];
  /** Parties éligibles terminées de ce jeu, celle-ci comprise. */
  eligibleGames: number;
  /** Victoires d'affilée dans ce jeu (parties éligibles), celle-ci comprise. */
  winStreak: number;
  /** Parties éligibles contre des humains, terminées sans abandon de ma part (celle-ci comprise). */
  cleanHumanGames: number;
  /** Au moins un autre siège tenu par un ami. */
  playedWithFriend: boolean;
}

export interface Achievement {
  id: string;
  game: 'chess' | 'ludo';
  title: string;
  description: string;
  reward: { jetons: number; eclats: number };
  /** Progression affichée (n / cible), pour les succès à compteur. */
  target?: number;
  progress?: 'eligibleGames' | 'winStreak' | 'cleanHumanGames';
  check(ctx: AchievementContext): boolean;
}

const mine = (ctx: AchievementContext, m: MoveRecord): boolean => m.color === ctx.seat;
const myEvents = (ctx: AchievementContext): LudoEvent[] =>
  ctx.events.filter((e) => 'color' in e && e.color === ctx.seat);

export const ACHIEVEMENTS: readonly Achievement[] = [
  // --- Échecs
  {
    id: 'chess-first-game',
    game: 'chess',
    title: 'Premier pas',
    description: 'Terminer une partie d’échecs arbitrée.',
    reward: { jetons: 20, eclats: 0 },
    check: () => true,
  },
  {
    id: 'chess-first-win',
    game: 'chess',
    title: 'Première victoire',
    description: 'Gagner une partie d’échecs.',
    reward: { jetons: 50, eclats: 0 },
    check: (c) => c.outcome === 'win',
  },
  {
    id: 'chess-win-white',
    game: 'chess',
    title: 'Les Blancs l’emportent',
    description: 'Gagner avec les Blancs.',
    reward: { jetons: 40, eclats: 0 },
    check: (c) => c.outcome === 'win' && c.seat === 'w',
  },
  {
    id: 'chess-win-black',
    game: 'chess',
    title: 'Les Noirs l’emportent',
    description: 'Gagner avec les Noirs.',
    reward: { jetons: 40, eclats: 0 },
    check: (c) => c.outcome === 'win' && c.seat === 'b',
  },
  {
    id: 'chess-checkmate',
    game: 'chess',
    title: 'Mat du jour',
    description: 'Gagner par échec et mat (pas seulement par abandon de l’adversaire).',
    reward: { jetons: 60, eclats: 0 },
    check: (c) => c.outcome === 'win' && c.status === 'checkmate',
  },
  {
    id: 'chess-castle-win',
    game: 'chess',
    title: 'Roque utilitaire',
    description: 'Roquer, puis gagner cette partie.',
    reward: { jetons: 50, eclats: 0 },
    check: (c) => c.outcome === 'win' && c.moves.some((m) => mine(c, m) && m.castleRook),
  },
  {
    id: 'chess-promotion-win',
    game: 'chess',
    title: 'Promotion',
    description: 'Promouvoir un pion, puis gagner cette partie.',
    reward: { jetons: 60, eclats: 0 },
    check: (c) => c.outcome === 'win' && c.moves.some((m) => mine(c, m) && m.promotion),
  },
  {
    id: 'chess-draw',
    game: 'chess',
    title: 'Résistant',
    description: 'Obtenir une nulle (constatée par les règles ou d’un commun accord).',
    reward: { jetons: 40, eclats: 0 },
    check: (c) => c.outcome === 'draw',
  },
  {
    id: 'chess-marathon-10',
    game: 'chess',
    title: 'Marathon',
    description: 'Terminer 10 parties d’échecs.',
    reward: { jetons: 100, eclats: 5 },
    target: 10,
    progress: 'eligibleGames',
    check: (c) => c.eligibleGames >= 10,
  },
  {
    id: 'chess-marathon-50',
    game: 'chess',
    title: 'Grand marathon',
    description: 'Terminer 50 parties d’échecs.',
    reward: { jetons: 200, eclats: 20 },
    target: 50,
    progress: 'eligibleGames',
    check: (c) => c.eligibleGames >= 50,
  },
  {
    id: 'chess-streak-3',
    game: 'chess',
    title: 'Série',
    description: 'Gagner 3 parties d’échecs d’affilée.',
    reward: { jetons: 120, eclats: 10 },
    target: 3,
    progress: 'winStreak',
    check: (c) => c.winStreak >= 3,
  },
  {
    id: 'chess-student',
    game: 'chess',
    title: 'Élève',
    description: 'Battre Stockfish au niveau « Très facile » (succès d’exploit, sans gain).',
    reward: { jetons: 0, eclats: 0 },
    check: (c) => c.outcome === 'win' && c.vsAi && c.aiLevel === 'very-easy',
  },
  {
    id: 'chess-mentor',
    game: 'chess',
    title: 'Mentor',
    description: 'Battre Stockfish au niveau « Débutant » (succès d’exploit, sans gain).',
    reward: { jetons: 0, eclats: 0 },
    check: (c) => c.outcome === 'win' && c.vsAi && c.aiLevel === 'beginner',
  },
  {
    id: 'chess-respect-5',
    game: 'chess',
    title: 'Respect de l’adversaire',
    description: 'Terminer 5 parties contre des humains sans abandonner.',
    reward: { jetons: 80, eclats: 0 },
    target: 5,
    progress: 'cleanHumanGames',
    check: (c) => c.cleanHumanGames >= 5,
  },
  // --- Ludo
  {
    id: 'ludo-first-six',
    game: 'ludo',
    title: 'Premier 6',
    description: 'Sortir un premier pion de l’écurie.',
    reward: { jetons: 20, eclats: 0 },
    check: (c) => myEvents(c).some((e) => e.type === 'enter'),
  },
  {
    id: 'ludo-home-column',
    game: 'ludo',
    title: 'Dernière ligne droite',
    description: 'Entrer dans son couloir d’arrivée.',
    reward: { jetons: 20, eclats: 0 },
    check: (c) =>
      myEvents(c).some(
        (e) => e.type === 'move' && typeof e.to === 'object' && 'homeColumn' in e.to,
      ),
  },
  {
    id: 'ludo-first-arrival',
    game: 'ludo',
    title: 'Compte exact',
    description: 'Amener un pion à l’arrivée (au compte exact).',
    reward: { jetons: 30, eclats: 0 },
    check: (c) => myEvents(c).some((e) => e.type === 'finish'),
  },
  {
    id: 'ludo-capture',
    game: 'ludo',
    title: 'Prise nette',
    description: 'Prendre un pion adverse.',
    reward: { jetons: 30, eclats: 0 },
    check: (c) => myEvents(c).some((e) => e.type === 'capture'),
  },
  {
    id: 'ludo-capture-5',
    game: 'ludo',
    title: 'Chasseur',
    description: 'Réussir 5 prises dans une même partie.',
    reward: { jetons: 100, eclats: 5 },
    check: (c) =>
      myEvents(c)
        .filter((e) => e.type === 'capture')
        .reduce((n, e) => n + (e.type === 'capture' ? e.captured.length : 0), 0) >= 5,
  },
  {
    id: 'ludo-bonus-roll',
    game: 'ludo',
    title: 'Relance',
    description: 'Obtenir un lancer bonus grâce à une prise.',
    reward: { jetons: 30, eclats: 0 },
    check: (c) => myEvents(c).some((e) => e.type === 'extra-turn' && e.reason === 'capture'),
  },
  {
    id: 'ludo-third-six-win',
    game: 'ludo',
    title: 'Malchance maîtrisée',
    description: 'Se voir annuler un 3ᵉ six, et gagner quand même la partie.',
    reward: { jetons: 120, eclats: 10 },
    check: (c) => c.outcome === 'win' && myEvents(c).some((e) => e.type === 'third-six-cancelled'),
  },
  {
    id: 'ludo-win-2',
    game: 'ludo',
    title: 'Victoire à deux',
    description: 'Gagner une partie à 2 joueurs.',
    reward: { jetons: 60, eclats: 0 },
    check: (c) => c.outcome === 'win' && c.playerCount === 2,
  },
  {
    id: 'ludo-win-3',
    game: 'ludo',
    title: 'Victoire à trois',
    description: 'Gagner une partie à 3 joueurs.',
    reward: { jetons: 80, eclats: 0 },
    check: (c) => c.outcome === 'win' && c.playerCount === 3,
  },
  {
    id: 'ludo-win-4',
    game: 'ludo',
    title: 'Victoire à quatre',
    description: 'Gagner une partie à 4 joueurs.',
    reward: { jetons: 100, eclats: 0 },
    check: (c) => c.outcome === 'win' && c.playerCount === 4,
  },
  {
    id: 'ludo-loyal-10',
    game: 'ludo',
    title: 'Fidèle',
    description: 'Terminer 10 parties de Ludo.',
    reward: { jetons: 100, eclats: 5 },
    target: 10,
    progress: 'eligibleGames',
    check: (c) => c.eligibleGames >= 10,
  },
  {
    id: 'ludo-loyal-50',
    game: 'ludo',
    title: 'Très fidèle',
    description: 'Terminer 50 parties de Ludo.',
    reward: { jetons: 200, eclats: 20 },
    target: 50,
    progress: 'eligibleGames',
    check: (c) => c.eligibleGames >= 50,
  },
  {
    id: 'ludo-friends-table',
    game: 'ludo',
    title: 'Table d’amis',
    description: 'Gagner une partie où au moins un autre siège était tenu par un ami.',
    reward: { jetons: 80, eclats: 0 },
    check: (c) => c.outcome === 'win' && c.playedWithFriend,
  },
];

export function achievementById(id: string): Achievement | undefined {
  return ACHIEVEMENTS.find((a) => a.id === id);
}

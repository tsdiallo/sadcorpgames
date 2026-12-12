/** Titres du profil privé calculés uniquement à partir des données du serveur. */
const LEVEL_TITLES = [
  [1, 'Découverte'],
  [2, 'Premiers pas'],
  [5, 'Exploration'],
  [10, 'Esprit tactique'],
  [15, 'Sens du jeu'],
  [20, 'Science du plateau'],
  [25, 'Stratège'],
  [50, 'Virtuose'],
  [75, 'Légende'],
  [100, 'Prestige'],
] as const;

// Seuils fixes pour conserver les titres quand de nouveaux succès sont ajoutés.
const MASTERY_TITLES = [
  [0, 'Initiation'],
  [1, 'Apprentissage'],
  [3, 'Pratique'],
  [6, 'Expertise'],
  [10, 'Maîtrise'],
] as const;

function milestone(value: number, stages: readonly (readonly [number, string])[]) {
  let index = 0;
  while (index + 1 < stages.length && stages[index + 1]![0] <= value) index++;
  const next = stages[index + 1];
  return { title: stages[index]![1], next: next && { threshold: next[0], title: next[1] } };
}

export function levelTitle(level: number) {
  return milestone(level, LEVEL_TITLES);
}

export interface ProfileProgress {
  progress?: { level: number };
  achievements: { game: 'chess' | 'ludo'; unlockedAt: string | null }[];
}

export function mastery(achievements: ProfileProgress['achievements'], game: 'chess' | 'ludo') {
  const list = achievements.filter((a) => a.game === game);
  const done = list.filter((a) => a.unlockedAt).length;
  return { done, total: list.length, ...milestone(done, MASTERY_TITLES) };
}

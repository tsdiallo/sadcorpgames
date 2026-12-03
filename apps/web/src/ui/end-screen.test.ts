import { describe, expect, it } from 'vitest';
import { endSteps, outcomeTitle, summaryText, xpSegments, type GameSummary } from './end-screen';

const summary = (over: Partial<GameSummary> = {}): GameSummary => ({
  type: 'game_summary',
  gameId: '00000000-0000-4000-8000-000000000001',
  game: 'chess',
  outcome: 'win',
  xp: {
    gained: 60,
    total: 60,
    before: { level: 1, into: 0, span: 100 },
    after: { level: 1, into: 60, span: 100 },
  },
  jetons: 40,
  eclats: 0,
  quests: [],
  achievements: [],
  note: null,
  ...over,
});

describe('barre d’XP', () => {
  it('même niveau : un seul remplissage', () => {
    expect(
      xpSegments({ level: 2, into: 50, span: 200 }, { level: 2, into: 150, span: 200 }),
    ).toEqual([{ level: 2, from: 0.25, to: 0.75 }]);
  });

  it('passage de niveau : la barre se remplit, repart de zéro au niveau suivant', () => {
    expect(
      xpSegments({ level: 1, into: 80, span: 100 }, { level: 2, into: 40, span: 183 }),
    ).toEqual([
      { level: 1, from: 0.8, to: 1 },
      { level: 2, from: 0, to: 40 / 183 },
    ]);
  });

  it('gros gain : les niveaux intermédiaires sont sautés au-delà de 3 passages', () => {
    const segs = xpSegments({ level: 1, into: 0, span: 100 }, { level: 6, into: 10, span: 300 });
    expect(segs.map((s) => s.level)).toEqual([1, 5, 6]);
    expect(segs.at(-1)).toEqual({ level: 6, from: 0, to: 10 / 300 });
  });

  it('aucun gain : barre immobile', () => {
    const l = { level: 3, into: 20, span: 237 };
    expect(xpSegments(l, l)).toEqual([{ level: 3, from: 20 / 237, to: 20 / 237 }]);
  });
});

describe('étapes de l’écran de fin', () => {
  it('résultat, XP, puis quêtes et succès seulement s’il y en a', () => {
    expect(endSteps(summary())).toEqual(['result', 'xp']);
    expect(
      endSteps(
        summary({
          quests: [{ id: 'q1', title: 'Jouer 3 parties', progress: 1, target: 3, done: false }],
          achievements: [{ id: 'a', title: 'Première victoire' }],
        }),
      ),
    ).toEqual(['result', 'xp', 'quests', 'achievements']);
  });

  it('titres selon le résultat et le jeu', () => {
    expect(outcomeTitle({ outcome: 'win', game: 'chess' })).toBe('Victoire !');
    expect(outcomeTitle({ outcome: 'draw', game: 'chess' })).toBe('Partie nulle');
    expect(outcomeTitle({ outcome: 'loss', game: 'chess' })).toBe('Défaite');
    expect(outcomeTitle({ outcome: 'loss', game: 'ludo' })).toBe('Partie terminée');
  });

  it('annonce pour les lecteurs d’écran : XP, niveau atteint, succès, raison', () => {
    const text = summaryText(
      summary({
        xp: {
          gained: 60,
          total: 120,
          before: { level: 1, into: 60, span: 100 },
          after: { level: 2, into: 20, span: 183 },
        },
        achievements: [{ id: 'a', title: 'Première victoire' }],
        note: 'reduced',
      }),
    );
    expect(text).toBe(
      'Victoire. +60 XP. Niveau 2 atteint ! Succès : Première victoire. Gains réduits : beaucoup de parties aujourd’hui.',
    );
    expect(
      summaryText(summary({ xp: { ...summary().xp, gained: 0 }, note: 'too-short' })),
    ).toContain('Pas d’XP pour cette partie.');
  });
});

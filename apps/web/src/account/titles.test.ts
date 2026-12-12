import { describe, expect, it } from 'vitest';
import { levelTitle, mastery, type ProfileProgress } from './titles';

describe('titres du profil', () => {
  it('annonce le prochain titre et le débloque au niveau prévu', () => {
    const next = levelTitle(4).next;
    expect(next).toEqual({ threshold: 5, title: 'Exploration' });
    expect(levelTitle(5).title).toBe(next?.title);
    expect(levelTitle(100)).toEqual({ title: 'Prestige', next: undefined });
  });

  it('compte seulement les succès débloqués du jeu concerné', () => {
    const achievements: ProfileProgress['achievements'] = [
      { game: 'chess', unlockedAt: '2026-01-01' },
      { game: 'chess', unlockedAt: null },
      { game: 'ludo', unlockedAt: null },
    ];
    expect(mastery(achievements, 'chess')).toMatchObject({
      done: 1,
      total: 2,
      title: 'Apprentissage',
    });
    expect(mastery(achievements, 'ludo')).toMatchObject({ done: 0, title: 'Initiation' });
  });

  it('conserve le dernier titre même si le catalogue s’enrichit', () => {
    const achievements: ProfileProgress['achievements'] = Array.from({ length: 10 }, () => ({
      game: 'ludo',
      unlockedAt: '2026-01-01',
    }));
    achievements.push({ game: 'ludo', unlockedAt: null });
    expect(mastery(achievements, 'ludo')).toMatchObject({ title: 'Maîtrise', next: undefined });
  });
});

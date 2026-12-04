import { describe, expect, it } from 'vitest';
import { resultText } from './result-panel';

describe('phrase du résultat partagé (Lot 2c)', () => {
  it('victoire avec le pseudo de celui qui partage', () => {
    expect(
      resultText({
        game: 'chess',
        outcome: { kind: 'win' },
        name: 'Kim',
        detail: 'mat en 12 coups',
      }),
    ).toBe('Kim a gagné aux échecs (mat en 12 coups) ! Viens jouer :');
  });

  it('sans pseudo : à la première personne', () => {
    expect(resultText({ game: 'ludo', outcome: { kind: 'win' } })).toBe(
      'J’ai gagné au Ludo ! Viens jouer :',
    );
    expect(resultText({ game: 'chess', outcome: { kind: 'draw' } })).toBe(
      'J’ai fait match nul aux échecs ! Viens jouer :',
    );
  });

  it('place au Ludo', () => {
    expect(
      resultText({ game: 'ludo', outcome: { kind: 'place', place: 2, of: 4 }, name: 'Awa' }),
    ).toBe('Awa a fini 2e sur 4 au Ludo ! Viens jouer :');
  });

  it('partie à deux sur un appareil : le camp gagnant, sans nom', () => {
    expect(
      resultText({ game: 'chess', outcome: { kind: 'winner', winner: 'les Noirs', plural: true } }),
    ).toBe('Partie aux échecs terminée : les Noirs gagnent !');
    expect(resultText({ game: 'ludo', outcome: { kind: 'winner', winner: 'Rouge' } })).toBe(
      'Partie au Ludo terminée : Rouge gagne !',
    );
  });

  it('ne contient ni code de salle ni lien de salle', () => {
    const text = resultText({ game: 'chess', outcome: { kind: 'loss' }, name: 'Kim' });
    expect(text).not.toMatch(/[A-Z0-9]{6}/);
    expect(text).not.toMatch(/room/);
  });
});

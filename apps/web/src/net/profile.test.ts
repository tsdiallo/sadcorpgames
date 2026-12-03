import { describe, expect, it } from 'vitest';
import { avatarOf, hueOf, presenceOf, remoteTime } from './profile';

describe('bandeau joueur : profil', () => {
  it('heure chez l’autre joueur, d’après son décalage sur UTC', () => {
    const noonUtc = Date.UTC(2026, 11, 3, 12, 5);
    expect(remoteTime(0, noonUtc)).toBe('12 h 05');
    expect(remoteTime(330, noonUtc)).toBe('17 h 35'); // UTC+5:30
    expect(remoteTime(-600, noonUtc)).toBe('2 h 05'); // UTC-10
  });

  it('avatar : celui du compte, sinon l’initiale sur une couleur stable', () => {
    expect(avatarOf({ displayName: 'Kim', avatar: 'cavalier', kind: 'human' }).glyph).toBe('♞');
    const guest = avatarOf({ displayName: 'élodie', kind: 'human' });
    expect(guest.glyph).toBe('É');
    expect(guest.hue).toBe(hueOf('élodie'));
    expect(avatarOf({ displayName: 'Vert (IA)', kind: 'ai' }).glyph).toBe('⚙');
    expect(avatarOf({ displayName: 'Kim', avatar: 'photo.png', kind: 'human' }).glyph).toBe('K');
  });

  it('présence : déduite de « connected » avec un ancien serveur', () => {
    const base = { seat: 'w', displayName: 'A' } as const;
    expect(presenceOf({ ...base, kind: 'human', connected: true })).toBe('online');
    expect(presenceOf({ ...base, kind: 'human', connected: false })).toBe('reconnecting');
    expect(presenceOf({ ...base, kind: 'ai', connected: true, presence: 'gone' })).toBe('gone');
    expect(presenceOf({ ...base, kind: 'open', connected: false })).toBeNull();
  });
});

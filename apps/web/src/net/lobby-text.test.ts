import { describe, expect, it } from 'vitest';
import { agree, seatSubject } from './lobby';
import type { OnlineSession } from './session';

const session = (game: 'chess' | 'ludo', seats: { seat: string; displayName: string }[]) =>
  ({ game, seats }) as unknown as OnlineSession;

describe('noms des joueurs dans les messages', () => {
  it('échecs, invité : « Les Noirs sont de retour. »', () => {
    const p = seatSubject(session('chess', [{ seat: 'b', displayName: 'Noirs' }]), 'b');
    expect(`${p.name} ${agree(p, 'est', 'sont')} de retour.`).toBe('Les Noirs sont de retour.');
    expect(`la place ${p.of}`).toBe('la place des Noirs');
  });

  it('échecs, Blancs : pluriel aussi', () => {
    const p = seatSubject(session('chess', []), 'w');
    expect(`${p.name} ${agree(p, 'a', 'ont')} perdu la connexion`).toBe(
      'Les Blancs ont perdu la connexion',
    );
  });

  it('compte : son pseudo, au singulier', () => {
    const p = seatSubject(session('chess', [{ seat: 'b', displayName: 'Kora' }]), 'b');
    expect(`${p.name} ${agree(p, 'est', 'sont')} de retour.`).toBe('Kora est de retour.');
  });

  it('Ludo, invité : la couleur comme nom', () => {
    const p = seatSubject(session('ludo', [{ seat: 'red', displayName: 'Rouge' }]), 'red');
    expect(`${p.name} ${agree(p, 'est', 'sont')} de retour.`).toBe('Rouge est de retour.');
  });
});

describe('durées affichées', () => {
  it('formatWait : secondes, minutes, minutes et secondes', async () => {
    const { formatWait } = await import('./lobby');
    expect(formatWait(45)).toBe('45 s');
    expect(formatWait(60)).toBe('1 min');
    expect(formatWait(90.2)).toBe('1 min 31 s');
    expect(formatWait(-3)).toBe('0 s');
  });
});

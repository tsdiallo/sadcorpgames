import { describe, expect, it } from 'vitest';
import { alertTitle, isMyTurn, shouldAlert } from './turn-alert';

describe('alerte de tour', () => {
  it('alerte seulement quand le tour arrive, onglet caché', () => {
    expect(shouldAlert(false, true, true)).toBe(true);
    expect(shouldAlert(true, true, true)).toBe(false); // déjà mon tour : pas de répétition
    expect(shouldAlert(false, true, false)).toBe(false); // onglet visible
    expect(shouldAlert(true, false, true)).toBe(false);
  });

  it('titre de l’onglet', () => {
    expect(alertTitle('Échecs — Salle de jeux 3D')).toBe('● À toi — Échecs — Salle de jeux 3D');
  });

  it('mon tour d’après l’état du serveur', () => {
    expect(isMyTurn('chess', { status: 'playing', turn: 'b' }, 'b')).toBe(true);
    expect(isMyTurn('chess', { status: 'checkmate', turn: 'b' }, 'b')).toBe(false);
    expect(isMyTurn('chess', { status: 'playing', turn: 'w' }, 'b')).toBe(false);
    expect(isMyTurn('ludo', { phase: 'rolling', currentPlayer: 'red' }, 'red')).toBe(true);
    expect(isMyTurn('ludo', { phase: 'game-over', currentPlayer: 'red' }, 'red')).toBe(false);
    expect(isMyTurn('ludo', { phase: 'rolling', currentPlayer: 'red' }, null)).toBe(false);
  });
});

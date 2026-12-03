import { describe, expect, it } from 'vitest';
import { createLudoGame, resignPlayer } from './game.js';
import { restoreLudoGame } from './serialize.js';

const game = (playerCount: 2 | 3 | 4) =>
  createLudoGame({
    id: 't',
    mode: 'online',
    playerCount,
  });

describe('abandon au Ludo', () => {
  it('à deux : l’autre joueur gagne', () => {
    const g = game(2);
    const r = resignPlayer(g, g.currentPlayer);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.phase).toBe('game-over');
    expect(r.value.winner).not.toBe(g.currentPlayer);
    expect(r.value.resigned).toEqual([g.currentPlayer]);
    // Relisible (sauvegarde, revisionnage) même si le gagnant n'a pas rentré ses pions.
    expect(restoreLudoGame(JSON.parse(JSON.stringify(r.value)))).not.toBeNull();
  });

  it('à quatre : la partie continue, le tour saute le joueur parti', () => {
    const g = game(4);
    const first = g.currentPlayer;
    const r = resignPlayer(g, first);
    expect(r.ok && r.value.phase).toBe('rolling');
    if (!r.ok) return;
    expect(r.value.currentPlayer).not.toBe(first);
    const again = resignPlayer(r.value, first);
    expect(again.ok).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import {
  aiColor,
  applyMove,
  createGame,
  restoreGame,
  setEngineStatus,
  undo,
  type ChessGameState,
  type PlayerInfo,
} from './index.js';

const players: [PlayerInfo, PlayerInfo] = [
  { color: 'w', type: 'human', displayName: 'Toi' },
  { color: 'b', type: 'ai', displayName: 'Ordinateur', aiLevel: 'beginner' },
];

const aiGame = (): ChessGameState =>
  createGame({
    id: 'ai',
    mode: 'ai',
    players,
    engine: { level: 'beginner', movetimeMs: 80, depth: 2 },
  });

describe('mode contre l’IA', () => {
  it('crée l’état moteur au repos et identifie la couleur de l’IA', () => {
    const g = aiGame();
    expect(g.engine).toEqual({ level: 'beginner', movetimeMs: 80, depth: 2, status: 'idle' });
    expect(aiColor(g)).toBe('b');
    expect(aiColor(createGame({ id: 'h', mode: 'local-hotseat' }))).toBeNull();
  });

  it('conserve le moteur à travers coups et annulations', () => {
    const r = applyMove(setEngineStatus(aiGame(), 'thinking'), { from: 'e2', to: 'e4' });
    if (!r.ok) throw new Error(r.error);
    expect(r.value.state.engine?.status).toBe('thinking');
    expect(setEngineStatus(r.value.state, 'idle').engine?.status).toBe('idle');
    expect(undo(r.value.state).engine?.level).toBe('beginner');
  });

  it('setEngineStatus est sans effet hors mode IA', () => {
    const g = createGame({ id: 'h', mode: 'local-hotseat' });
    expect(setEngineStatus(g, 'thinking')).toBe(g);
  });

  it('restaure une partie IA, moteur remis au repos', () => {
    const r = applyMove(aiGame(), { from: 'd2', to: 'd4' });
    if (!r.ok) throw new Error(r.error);
    const saved = JSON.parse(JSON.stringify(setEngineStatus(r.value.state, 'thinking')));
    const restored = restoreGame(saved);
    expect(restored?.engine?.status).toBe('idle');
    expect(restored?.players[1].aiLevel).toBe('beginner');
    expect(restored?.fen).toBe(r.value.state.fen);
  });

  it('rejette une sauvegarde IA incohérente', () => {
    const g = JSON.parse(JSON.stringify(aiGame()));
    expect(restoreGame({ ...g, engine: undefined })).toBeNull();
    expect(restoreGame({ ...g, engine: { ...g.engine, level: 'grand-maître' } })).toBeNull();
    expect(
      restoreGame({ ...g, players: [g.players[0], { ...g.players[1], aiLevel: 'expert' }] }),
    ).toBeNull();
    expect(restoreGame({ ...g, mode: 'local-hotseat' })).toBeNull();
  });
});

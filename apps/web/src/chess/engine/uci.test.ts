import { describe, expect, it, vi } from 'vitest';
import { createGame, legalMoves, type ChessGameState } from '@jeux/chess-core';
import { AiPlayer } from './ai-player';
import { levelById, type AiLevel } from './levels';
import { EngineError, UciEngine, parseBestMove, parseOptionLine, type UciTransport } from './uci';

/** Faux moteur UCI : répond aux commandes comme stockfish lite-single. */
function fakeEngine(opts: { bestmove?: string; silent?: boolean; maxThreads?: number } = {}) {
  const sent: string[] = [];
  let listener: (line: string) => void = () => {};
  let errorListener: (e: Error) => void = () => {};
  let closed = false;
  const emit = (line: string) => queueMicrotask(() => listener(line));
  const transport: UciTransport = {
    send(cmd) {
      sent.push(cmd);
      if (opts.silent) return;
      if (cmd === 'uci') {
        emit('id name Stockfish 19 Lite WASM');
        emit('option name Skill Level type spin default 20 min 0 max 20');
        emit('option name UCI_LimitStrength type check default false');
        emit('option name UCI_Elo type spin default 1320 min 1320 max 3190');
        emit(`option name Threads type spin default 1 min 1 max ${opts.maxThreads ?? 1}`);
        emit('uciok');
      } else if (cmd === 'isready') emit('readyok');
      else if (cmd.startsWith('go')) emit(`bestmove ${opts.bestmove ?? 'e2e4'} ponder e7e5`);
    },
    onLine: (fn) => (listener = fn),
    onError: (fn) => (errorListener = fn),
    close: () => (closed = true),
  };
  return {
    transport,
    sent,
    isClosed: () => closed,
    crash: (m: string) => errorListener(new Error(m)),
    emit,
  };
}

describe('analyse UCI', () => {
  it('lit les options', () => {
    expect(parseOptionLine('option name Skill Level type spin default 20 min 0 max 20')).toEqual({
      name: 'Skill Level',
      type: 'spin',
      default: '20',
      min: 0,
      max: 20,
    });
    expect(parseOptionLine('uciok')).toBeNull();
  });

  it('lit bestmove, avec promotion et sans coup', () => {
    expect(parseBestMove('bestmove e2e4 ponder e7e5')).toEqual({ from: 'e2', to: 'e4' });
    expect(parseBestMove('bestmove a7a8q')).toEqual({ from: 'a7', to: 'a8', promotion: 'q' });
    expect(parseBestMove('bestmove (none)')).toBeNull();
    expect(parseBestMove('info depth 1')).toBeUndefined();
  });
});

describe('UciEngine', () => {
  it('poignée de main, réglage du niveau et coup', async () => {
    const f = fakeEngine();
    const engine = new UciEngine(f.transport);
    await engine.init();
    expect(engine.supports('Skill Level')).toBe(true);
    await engine.configure({ skill: 3 });
    expect(f.sent).toContain('setoption name Skill Level value 3');
    expect(f.sent).toContain('setoption name UCI_LimitStrength value false');
    const move = await engine.bestMove('fen-x', { movetimeMs: 100, depth: 2 });
    expect(move).toEqual({ from: 'e2', to: 'e4' });
    expect(f.sent).toContain('position fen fen-x');
    expect(f.sent).toContain('go movetime 100 depth 2');
  });

  it('Threads : envoyé seulement si le moteur est multi-thread, borné par son maximum', async () => {
    const single = fakeEngine();
    const e1 = new UciEngine(single.transport);
    await e1.init();
    await e1.configure({ skill: 20, threads: 3 });
    expect(single.sent.some((c) => c.includes('Threads'))).toBe(false);

    const multi = fakeEngine({ maxThreads: 2 });
    const e2 = new UciEngine(multi.transport);
    await e2.init();
    await e2.configure({ skill: 20, threads: 3 });
    expect(multi.sent).toContain('setoption name Threads value 2');
  });

  it('échec de chargement : délai dépassé (WASM absent)', async () => {
    const engine = new UciEngine(fakeEngine({ silent: true }).transport);
    await expect(engine.init(50)).rejects.toMatchObject({ code: 'load-failed' });
  });

  it('plantage du Worker pendant une recherche', async () => {
    const f = fakeEngine({ silent: false });
    const engine = new UciEngine(f.transport);
    await engine.init();
    f.transport.send = (cmd) => void f.sent.push(cmd); // le moteur ne répond plus
    const pending = engine.bestMove('fen', { movetimeMs: 10 });
    f.crash('wasm trap');
    await expect(pending).rejects.toBeInstanceOf(EngineError);
  });

  it('dispose : stop + quit, transport fermé, lignes ignorées ensuite', async () => {
    const f = fakeEngine();
    const engine = new UciEngine(f.transport);
    await engine.init();
    engine.dispose();
    expect(f.sent.slice(-2)).toEqual(['stop', 'quit']);
    expect(f.isClosed()).toBe(true);
    await expect(engine.bestMove('fen', { movetimeMs: 10 })).rejects.toMatchObject({
      code: 'disposed',
    });
  });

  it('les recherches sont traitées l’une après l’autre', async () => {
    const engine = new UciEngine(fakeEngine().transport);
    await engine.init();
    const [a, b] = await Promise.all([
      engine.bestMove('f1', { movetimeMs: 10 }),
      engine.bestMove('f2', { movetimeMs: 10 }),
    ]);
    expect(a).toEqual({ from: 'e2', to: 'e4' });
    expect(b).toEqual({ from: 'e2', to: 'e4' });
  });
});

describe('AiPlayer', () => {
  const game: ChessGameState = createGame({ id: 't', mode: 'local-hotseat' });
  const noDelay = (level: AiLevel): AiLevel => ({ ...level, minThinkMs: 0 });

  it('joue le coup du moteur s’il est légal', async () => {
    const level = noDelay({ ...levelById('expert'), randomMoveRate: 0 });
    const p = await AiPlayer.create(level, () => fakeEngine({ bestmove: 'g1f3' }).transport);
    expect(await p.chooseMove(game, () => 0.99)).toEqual({ from: 'g1', to: 'f3' });
    p.dispose();
  });

  it('remplace un coup moteur illégal par un coup légal', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const level = noDelay({ ...levelById('expert'), randomMoveRate: 0 });
    const p = await AiPlayer.create(level, () => fakeEngine({ bestmove: 'e2e5' }).transport);
    const move = await p.chooseMove(game, () => 0.5);
    expect(legalMoves(game)).toContainEqual(move);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    p.dispose();
  });

  it('coup au hasard selon randomMoveRate, sans interroger le moteur', async () => {
    const f = fakeEngine();
    const level = noDelay({ ...levelById('very-easy'), randomMoveRate: 1 });
    const p = await AiPlayer.create(level, () => f.transport);
    const move = await p.chooseMove(game, () => 0);
    expect(legalMoves(game)).toContainEqual(move);
    expect(f.sent.some((c) => c.startsWith('go'))).toBe(false);
    p.dispose();
  });

  it('un seul moteur à la fois : en créer un arrête le précédent', async () => {
    const a = fakeEngine();
    const b = fakeEngine();
    const level = noDelay(levelById('beginner'));
    await AiPlayer.create(level, () => a.transport);
    const second = await AiPlayer.create(level, () => b.transport);
    expect(a.isClosed()).toBe(true);
    expect(b.isClosed()).toBe(false);
    second.dispose();
    expect(b.isClosed()).toBe(true);
  });
});

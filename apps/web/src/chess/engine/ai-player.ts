import { legalMoves, type ChessGameState, type MoveInput } from '@jeux/chess-core';
import type { AiLevel } from './levels';
import { UciEngine, type UciTransport } from './uci';
import {
  STOCKFISH_MT_URL,
  canUseThreads,
  checkEngineFiles,
  suggestedThreads,
  workerTransport,
} from './worker-transport';

/**
 * Adversaire IA aux échecs : mélange coups au hasard et coups de Stockfish selon le niveau.
 * Stockfish ne fait que proposer ; le coup retourné est toujours pris dans la liste des coups
 * légaux calculée par chess-core (un coup moteur inattendu est remplacé et signalé).
 *
 * Un seul moteur à la fois dans l'application : en créer un nouveau arrête le précédent.
 */
let current: AiPlayer | null = null;

export class AiPlayer {
  private readonly engine: UciEngine;
  private readonly level: AiLevel;
  private disposed = false;

  private constructor(engine: UciEngine, level: AiLevel) {
    this.engine = engine;
    this.level = level;
  }

  /**
   * Démarre le moteur. Sans transport fourni (cas normal), vérifie d'abord que le .wasm est
   * servi correctement, puis lance le Web Worker. Les tests injectent un faux transport.
   */
  static async create(level: AiLevel, transport?: () => UciTransport): Promise<AiPlayer> {
    current?.dispose();
    current = null;
    if (!transport && level.multiThread && canUseThreads()) {
      // Bonus : moteur multi-thread pour Expert. En cas d'échec, repli sur lite-single.
      try {
        const mtWasm = STOCKFISH_MT_URL.replace(/\.js$/, '.wasm');
        await checkEngineFiles(mtWasm);
        return await AiPlayer.start(level, () => workerTransport(STOCKFISH_MT_URL), true);
      } catch (err) {
        console.warn('Moteur multi-thread indisponible, repli sur lite-single', err);
      }
    }
    if (!transport) await checkEngineFiles();
    return AiPlayer.start(level, transport ?? workerTransport, false);
  }

  private static async start(
    level: AiLevel,
    transport: () => UciTransport,
    threaded: boolean,
  ): Promise<AiPlayer> {
    const engine = new UciEngine(transport());
    const player = new AiPlayer(engine, level);
    player.threaded = threaded;
    current = player;
    try {
      await engine.init();
      await engine.configure(
        threaded ? { skill: level.skill, threads: suggestedThreads() } : { skill: level.skill },
      );
    } catch (err) {
      player.dispose();
      throw err;
    }
    return player;
  }

  /** Vrai si le moteur multi-thread a été chargé (diagnostic). */
  threaded = false;

  /** Options UCI réellement exposées par le moteur (affichage / diagnostic). */
  get availableOptions(): string[] {
    return [...this.engine.options.keys()];
  }

  async chooseMove(game: ChessGameState, rng: () => number = Math.random): Promise<MoveInput> {
    const legal = legalMoves(game);
    if (legal.length === 0) throw new Error('Aucun coup légal');
    const pickRandom = (): MoveInput => legal[Math.floor(rng() * legal.length)] as MoveInput;
    const started = Date.now();

    let move: MoveInput;
    if (rng() < this.level.randomMoveRate) {
      move = pickRandom();
    } else {
      const limits =
        this.level.depth !== undefined
          ? { movetimeMs: this.level.movetimeMs, depth: this.level.depth }
          : { movetimeMs: this.level.movetimeMs };
      const proposal = await this.engine.bestMove(game.fen, limits);
      const match = proposal
        ? legal.find(
            (m) =>
              m.from === proposal.from &&
              m.to === proposal.to &&
              (m.promotion ?? '') === (proposal.promotion ?? ''),
          )
        : undefined;
      if (!match) console.warn('Coup moteur inattendu, remplacé par un coup légal', proposal);
      move = match ?? pickRandom();
    }

    // Délai minimal affiché, pour que le coup adverse ne soit pas instantané.
    const wait = this.level.minThinkMs - (Date.now() - started);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    return move;
  }

  stop(): void {
    if (!this.disposed) this.engine.stop();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.engine.dispose();
    if (current === this) current = null;
  }
}

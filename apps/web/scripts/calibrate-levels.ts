/**
 * Calibration des niveaux contre Stockfish par parties automatiques (Node ≥ 22.18,
 * TypeScript exécuté directement par Node). Utilise exactement le même moteur
 * (stockfish-19-lite-single), le même client UCI et la même table de niveaux que l'application.
 *
 *   npm run calibrate -w @jeux/web -- <joueurA> <joueurB> [parties=20] [parallèle=4] [graine=1]
 *
 * Joueurs :
 *   level:<id>          un niveau de l'application (very-easy, beginner, …)
 *   weak                « joueur faible » de référence (voir weakMove ci-dessous)
 *   random              coups légaux au hasard
 *   sf:skill=S,ms=T[,depth=D][,elo=E][,rnd=R]   Stockfish brut (R = part de coups au hasard)
 *
 * Les couleurs alternent ; au-delà de 300 demi-coups la partie est déclarée nulle.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess, type Move } from 'chess.js';
import { AI_LEVELS, type AiLevelId } from '../src/chess/engine/levels.ts';
import { UciEngine, type UciTransport } from '../src/chess/engine/uci.ts';

const here = dirname(fileURLToPath(import.meta.url));
const ENGINE = [
  join(here, '..', 'node_modules', 'stockfish', 'bin', 'stockfish-19-lite-single.js'),
  join(here, '..', '..', '..', 'node_modules', 'stockfish', 'bin', 'stockfish-19-lite-single.js'),
].find((p) => existsSync(p));
if (!ENGINE) throw new Error('Moteur introuvable : npm install');

const MAX_PLIES = 300;

// --- Aléa reproductible ------------------------------------------------------
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- Transport processus enfant ---------------------------------------------
function processTransport(): UciTransport {
  const child = spawn(process.execPath, [ENGINE as string], { stdio: ['pipe', 'pipe', 'ignore'] });
  let buffer = '';
  const lineListeners: ((l: string) => void)[] = [];
  // Le moteur peut s'être déjà arrêté (après « quit ») : on ignore les écritures tardives.
  child.stdin.on('error', () => {});
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const l of lines) for (const fn of lineListeners) fn(l);
  });
  return {
    send: (c) => child.stdin.write(`${c}\n`),
    onLine: (fn) => lineListeners.push(fn),
    onError: (fn) => child.on('error', fn),
    close: () => {
      child.stdin.end();
      setTimeout(() => child.kill(), 200);
    },
  };
}

// --- Joueurs ------------------------------------------------------------------
interface Player {
  name: string;
  move(chess: Chess): Promise<Move>;
  dispose(): void;
}

const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/**
 * « Joueur faible » de référence : choisit le coup qui gagne le plus de matériel
 * immédiatement en évitant de laisser une pièce en prise au coup suivant (vision d'un
 * demi-coup adverse), joue le mat en un s'il le voit, et joue 15 % de coups au hasard.
 * Il ne voit ni les fourchettes ni les combinaisons : c'est un débutant qui ne laisse
 * pas (toujours) ses pièces en prise.
 */
function weakPlayer(rng: () => number): Player {
  return {
    name: 'weak',
    async move(chess) {
      const moves = chess.moves({ verbose: true });
      if (rng() < 0.15) return moves[Math.floor(rng() * moves.length)] as Move;
      let best: Move | undefined;
      let bestScore = -Infinity;
      for (const m of moves) {
        chess.move(m);
        let score: number;
        if (chess.isCheckmate()) score = 1000;
        else {
          const threat = Math.max(
            0,
            ...chess
              .moves({ verbose: true })
              .map((r) => (r.captured ? (VALUE[r.captured] ?? 0) : 0)),
          );
          score = (m.captured ? (VALUE[m.captured] ?? 0) : 0) + (m.promotion ? 8 : 0) - threat;
        }
        chess.undo();
        score += rng() * 0.5;
        if (score > bestScore) {
          bestScore = score;
          best = m;
        }
      }
      return best as Move;
    },
    dispose() {},
  };
}

function randomPlayer(rng: () => number): Player {
  return {
    name: 'random',
    async move(chess) {
      const moves = chess.moves({ verbose: true });
      return moves[Math.floor(rng() * moves.length)] as Move;
    },
    dispose() {},
  };
}

async function enginePlayer(
  name: string,
  cfg: { randomMoveRate: number; skill: number; movetimeMs: number; depth?: number; elo?: number },
  rng: () => number,
): Promise<Player> {
  const engine = new UciEngine(processTransport());
  await engine.init();
  await engine.configure(
    cfg.elo !== undefined ? { skill: cfg.skill, limitElo: cfg.elo } : { skill: cfg.skill },
  );
  return {
    name,
    async move(chess) {
      const moves = chess.moves({ verbose: true });
      if (rng() < cfg.randomMoveRate) return moves[Math.floor(rng() * moves.length)] as Move;
      const limits =
        cfg.depth !== undefined
          ? { movetimeMs: cfg.movetimeMs, depth: cfg.depth }
          : { movetimeMs: cfg.movetimeMs };
      const best = await engine.bestMove(chess.fen(), limits);
      const legal =
        best &&
        moves.find(
          (m) =>
            m.from === best.from &&
            m.to === best.to &&
            (m.promotion ?? '') === (best.promotion ?? ''),
        );
      if (!legal) throw new Error(`Coup moteur illégal ou absent : ${JSON.stringify(best)}`);
      return legal;
    },
    dispose: () => engine.dispose(),
  };
}

async function makePlayer(spec: string, rng: () => number): Promise<Player> {
  if (spec === 'weak') return weakPlayer(rng);
  if (spec === 'random') return randomPlayer(rng);
  if (spec.startsWith('level:')) {
    const level = AI_LEVELS.find((l) => l.id === (spec.slice(6) as AiLevelId));
    if (!level) throw new Error(`Niveau inconnu : ${spec}`);
    return enginePlayer(
      spec,
      level.depth !== undefined
        ? {
            randomMoveRate: level.randomMoveRate,
            skill: level.skill,
            movetimeMs: level.movetimeMs,
            depth: level.depth,
          }
        : {
            randomMoveRate: level.randomMoveRate,
            skill: level.skill,
            movetimeMs: level.movetimeMs,
          },
      rng,
    );
  }
  if (spec.startsWith('sf:')) {
    const kv = Object.fromEntries(
      spec
        .slice(3)
        .split(',')
        .map((p) => p.split('=') as [string, string]),
    );
    const cfg: {
      randomMoveRate: number;
      skill: number;
      movetimeMs: number;
      depth?: number;
      elo?: number;
    } = {
      randomMoveRate: Number(kv['rnd'] ?? 0),
      skill: Number(kv['skill'] ?? 20),
      movetimeMs: Number(kv['ms'] ?? 100),
    };
    if (kv['depth']) cfg.depth = Number(kv['depth']);
    if (kv['elo']) cfg.elo = Number(kv['elo']);
    return enginePlayer(spec, cfg, rng);
  }
  throw new Error(`Joueur inconnu : ${spec}`);
}

// --- Partie ---------------------------------------------------------------------
type Outcome = 'A' | 'B' | 'draw';

async function playGame(
  specA: string,
  specB: string,
  aIsWhite: boolean,
  seed: number,
): Promise<{ outcome: Outcome; plies: number; reason: string }> {
  const rng = mulberry32(seed);
  const a = await makePlayer(specA, rng);
  const b = await makePlayer(specB, rng);
  const chess = new Chess();
  try {
    while (!chess.isGameOver() && chess.history().length < MAX_PLIES) {
      const whiteToMove = chess.turn() === 'w';
      const player = whiteToMove === aIsWhite ? a : b;
      chess.move(await player.move(chess));
    }
  } finally {
    a.dispose();
    b.dispose();
  }
  const plies = chess.history().length;
  if (chess.isCheckmate()) {
    const winnerWhite = chess.turn() === 'b';
    return { outcome: winnerWhite === aIsWhite ? 'A' : 'B', plies, reason: 'mat' };
  }
  const reason = chess.isStalemate()
    ? 'pat'
    : chess.isThreefoldRepetition()
      ? 'répétition'
      : chess.isInsufficientMaterial()
        ? 'matériel'
        : chess.isDrawByFiftyMoves()
          ? '50 coups'
          : 'limite';
  return { outcome: 'draw', plies, reason };
}

async function main(): Promise<void> {
  const [specA, specB, gamesArg, parallelArg, seedArg] = process.argv.slice(2);
  if (!specA || !specB) {
    console.log('Usage : calibrate-levels.ts <joueurA> <joueurB> [parties] [parallèle] [graine]');
    process.exit(1);
  }
  const games = Number(gamesArg ?? 20);
  const parallel = Number(parallelArg ?? 4);
  const seed = Number(seedArg ?? 1);
  const results: { outcome: Outcome; plies: number; reason: string }[] = [];
  let next = 0;
  const started = Date.now();
  const worker = async (): Promise<void> => {
    while (next < games) {
      const i = next++;
      results.push(await playGame(specA, specB, i % 2 === 0, seed * 1000 + i));
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, games) }, worker));
  const w = results.filter((r) => r.outcome === 'A').length;
  const l = results.filter((r) => r.outcome === 'B').length;
  const d = results.length - w - l;
  const reasons: Record<string, number> = {};
  for (const r of results)
    if (r.outcome === 'draw') reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
  const avg = Math.round(results.reduce((s, r) => s + r.plies, 0) / results.length);
  console.log(
    `${specA} contre ${specB} : ${w} victoires, ${d} nulles, ${l} défaites sur ${results.length} ` +
      `(score de ${specB} : ${(((l + d / 2) / results.length) * 100).toFixed(0)} %), ` +
      `${avg} demi-coups en moyenne, nulles : ${JSON.stringify(reasons)}, ${Math.round((Date.now() - started) / 1000)} s`,
  );
}

await main();

/**
 * Client UCI minimal, indépendant du transport (Web Worker dans le navigateur,
 * processus enfant dans le script de calibration). Aucune dépendance : ce fichier
 * est aussi importé tel quel par Node (scripts/calibrate-levels.ts).
 *
 * Le moteur ne fait que PROPOSER un coup ; sa légalité est décidée par chess-core.
 */

export interface UciTransport {
  send(command: string): void;
  /** Reçoit chaque ligne émise par le moteur. */
  onLine(listener: (line: string) => void): void;
  /** Erreur fatale du transport (chargement du Worker ou du WASM, plantage). */
  onError(listener: (error: Error) => void): void;
  close(): void;
}

export interface UciOption {
  name: string;
  type: string;
  min?: number;
  max?: number;
  default?: string;
}

export interface SearchLimits {
  movetimeMs: number;
  /** Profondeur maximale (le premier atteint de movetime / depth arrête la recherche). */
  depth?: number;
}

export interface EngineSettings {
  skill: number;
  /** Si défini : UCI_LimitStrength + UCI_Elo. */
  limitElo?: number;
  /** Nombre de threads (moteur multi-thread uniquement), borné par le min/max annoncé. */
  threads?: number;
}

export interface UciMove {
  from: string;
  to: string;
  promotion?: string;
}

export class EngineError extends Error {
  readonly code: 'load-failed' | 'timeout' | 'crashed' | 'disposed';
  constructor(code: EngineError['code'], message: string) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
  }
}

/** Analyse une ligne « option name … type … ». */
export function parseOptionLine(line: string): UciOption | null {
  const m = /^option name (.+?) type (\S+)(.*)$/.exec(line.trim());
  if (!m) return null;
  const name = m[1] ?? '';
  const type = m[2] ?? '';
  const rest = m[3] ?? '';
  const opt: UciOption = { name, type };
  const def = /\bdefault (\S*)/.exec(rest);
  if (def) opt.default = def[1] ?? '';
  const min = /\bmin (-?\d+)/.exec(rest);
  const max = /\bmax (-?\d+)/.exec(rest);
  if (min) opt.min = Number(min[1]);
  if (max) opt.max = Number(max[1]);
  return opt;
}

/** Analyse « bestmove e7e8q ponder … ». Retourne null pour « (none) » (aucun coup). */
export function parseBestMove(line: string): UciMove | null | undefined {
  const m = /^bestmove (\S+)/.exec(line.trim());
  if (!m) return undefined; // pas une ligne bestmove
  const uci = m[1] ?? '';
  const mv = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(uci);
  if (!mv) return null;
  const move: UciMove = { from: mv[1] ?? '', to: mv[2] ?? '' };
  if (mv[3]) move.promotion = mv[3];
  return move;
}

type Waiter = {
  match: (line: string) => boolean;
  resolve: (line: string) => void;
  reject: (e: Error) => void;
};

export class UciEngine {
  readonly options = new Map<string, UciOption>();
  private readonly transport: UciTransport;
  private waiters: Waiter[] = [];
  private failure: Error | null = null;
  private disposed = false;
  private searching = false;
  private searchChain: Promise<void> = Promise.resolve();

  constructor(transport: UciTransport) {
    this.transport = transport;
    transport.onLine((line) => this.handleLine(line));
    transport.onError((err) => this.fail(new EngineError('crashed', err.message)));
  }

  /** Poignée de main UCI. Échoue si le moteur ne répond pas à temps (WASM absent, etc.). */
  async init(timeoutMs = 15000): Promise<void> {
    this.transport.send('uci');
    await this.waitFor((l) => l === 'uciok', timeoutMs, 'load-failed');
    await this.ready(timeoutMs);
  }

  supports(option: string): boolean {
    return this.options.has(option);
  }

  /** Applique un niveau (seules les options réellement exposées par le moteur sont envoyées). */
  async configure(settings: EngineSettings): Promise<void> {
    if (this.supports('Skill Level')) {
      this.setOption('Skill Level', String(Math.round(settings.skill)));
    }
    if (this.supports('UCI_LimitStrength')) {
      this.setOption('UCI_LimitStrength', settings.limitElo !== undefined ? 'true' : 'false');
    }
    if (settings.limitElo !== undefined && this.supports('UCI_Elo')) {
      this.setOption('UCI_Elo', String(Math.round(settings.limitElo)));
    }
    const threadsOpt = this.options.get('Threads');
    if (settings.threads !== undefined && threadsOpt && (threadsOpt.max ?? 1) > 1) {
      const n = Math.max(threadsOpt.min ?? 1, Math.min(threadsOpt.max ?? 1, settings.threads));
      this.setOption('Threads', String(Math.round(n)));
    }
    this.transport.send('ucinewgame');
    await this.ready();
  }

  /**
   * Demande le meilleur coup depuis une FEN. Les demandes sont traitées l'une après l'autre :
   * une demande faite pendant une recherche (même interrompue par stop) attend sa fin.
   */
  bestMove(fen: string, limits: SearchLimits): Promise<UciMove | null> {
    const run = this.searchChain.then(() => this.search(fen, limits));
    this.searchChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async search(fen: string, limits: SearchLimits): Promise<UciMove | null> {
    this.assertUsable();
    this.searching = true;
    try {
      this.transport.send(`position fen ${fen}`);
      const go = [`go movetime ${Math.max(1, Math.round(limits.movetimeMs))}`];
      if (limits.depth !== undefined) go.push(`depth ${limits.depth}`);
      this.transport.send(go.join(' '));
      // Marge large : movetime est respecté par le moteur, le délai ne sert qu'en cas de blocage.
      const line = await this.waitFor(
        (l) => l.startsWith('bestmove'),
        limits.movetimeMs + 15000,
        'timeout',
      );
      return parseBestMove(line) ?? null;
    } finally {
      this.searching = false;
    }
  }

  /** Interrompt la recherche en cours (le moteur répond quand même par bestmove). */
  stop(): void {
    if (!this.disposed && this.searching) this.transport.send('stop');
  }

  /** Arrête définitivement le moteur ; plus aucune ligne n'est traitée ensuite. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.transport.send('stop');
      this.transport.send('quit');
    } catch {
      // transport déjà fermé
    }
    this.transport.close();
    this.rejectAll(new EngineError('disposed', 'Moteur arrêté'));
  }

  private setOption(name: string, value: string): void {
    this.transport.send(`setoption name ${name} value ${value}`);
  }

  private async ready(timeoutMs = 15000): Promise<void> {
    this.transport.send('isready');
    await this.waitFor((l) => l === 'readyok', timeoutMs, 'timeout');
  }

  private handleLine(raw: string): void {
    if (this.disposed) return;
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const opt = parseOptionLine(trimmed);
      if (opt) this.options.set(opt.name, opt);
      const idx = this.waiters.findIndex((w) => w.match(trimmed));
      if (idx >= 0) {
        const [w] = this.waiters.splice(idx, 1);
        w?.resolve(trimmed);
      }
    }
  }

  private waitFor(
    match: (line: string) => boolean,
    timeoutMs: number,
    code: EngineError['code'],
  ): Promise<string> {
    this.assertUsable();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter);
        reject(new EngineError(code, 'Le moteur ne répond pas'));
      }, timeoutMs);
      const waiter: Waiter = {
        match,
        resolve: (l) => {
          clearTimeout(timer);
          resolve(l);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      };
      this.waiters.push(waiter);
    });
  }

  private fail(error: Error): void {
    if (this.disposed) return;
    this.failure = error;
    this.rejectAll(error);
  }

  private rejectAll(error: Error): void {
    const all = this.waiters;
    this.waiters = [];
    for (const w of all) w.reject(error);
  }

  private assertUsable(): void {
    if (this.disposed) throw new EngineError('disposed', 'Moteur arrêté');
    if (this.failure) throw this.failure;
  }
}

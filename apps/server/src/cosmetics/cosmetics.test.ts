import type { Pool } from 'pg';
import type { ChessGameState } from '@jeux/chess-core';
import type { ServerMessage } from '@jeux/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChessRoom } from '../chess-room.js';
import { ClientConnection } from '../connection.js';
import { LudoRoom } from '../ludo-room.js';
import { createGameLimiter, createRoomLimiter } from '../rate-limit.js';
import { RoomRegistry } from '../rooms.js';
import { createTestDb, databaseAvailable, insertUser } from '../testing/db.js';
import { CATALOG, SLOTS, availability, defaultItem, itemById, type MatStyle } from './catalog.js';
import { CosmeticsService, ShopError } from './service.js';

/** Cosmétiques (phase 3, G7). */

/** Durée d'animation maximale de la v2 (transition de phase) : aucun effet ne la dépasse. */
const V2_MAX_ANIMATION_MS = 700;

describe('catalogue', () => {
  it('identifiants uniques ; un objet de base gratuit par emplacement (sauf cadre et effets)', () => {
    expect(new Set(CATALOG.map((i) => i.id)).size).toBe(CATALOG.length);
    for (const slot of [
      'chess-board',
      'chess-set',
      'ludo-board',
      'ludo-tokens',
      'dice',
      'sounds',
      'voice',
    ] as const) {
      expect(defaultItem(slot)?.priceJetons).toBe(0);
    }
    for (const i of CATALOG) expect(SLOTS).toContain(i.slot);
  });

  it('payant uniquement : jamais de prix en Jetons ; standard : un prix en Jetons (joueur gratuit)', () => {
    for (const i of CATALOG.filter((x) => !x.isDefault && !x.included)) {
      if (i.payingOnly) {
        expect(i.priceJetons).toBeNull();
        expect(i.priceEclats).toBeGreaterThan(0);
      } else {
        expect(i.priceJetons).toBeGreaterThan(0);
      }
    }
    expect(CATALOG.some((i) => i.payingOnly && i.rarity === 'legendaire')).toBe(true);
  });

  it('aura, traînée et finisher : durée dans le plafond d’animation de la v2', () => {
    for (const i of CATALOG) {
      if (i.style.slot === 'aura' || i.style.slot === 'trail' || i.style.slot === 'finisher') {
        expect(i.style.particles.durationMs).toBeLessThanOrEqual(V2_MAX_ANIMATION_MS);
      }
    }
  });

  it('pièces et pions : chaque skin se distingue visiblement de l’apparence de base', () => {
    // Bug corrigé : « Atelier du sculpteur » (blanc à 6/441 du blanc de base) et « Coquillages »
    // (finition invisible sans reflets) paraissaient classiques une fois équipés. Règle : couleur
    // nettement différente, ou finition qui se voit (vernis, irisation, satiné, métal, lueur, teinte).
    const BASE = { white: '#f6efe2', black: '#26282e' };
    const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const distance = (a: string, b: string) => {
      const [x, y] = [rgb(a), rgb(b)];
      return Math.hypot(...x.map((v, i) => v - (y[i] ?? 0)));
    };
    const finish = (m: MatStyle) =>
      (m.clearcoat ?? 0) >= 0.5 ||
      (m.iridescence ?? 0) >= 0.5 ||
      (m.sheen ?? 0) >= 0.5 ||
      m.metalness >= 0.5 ||
      (m.emissiveIntensity ?? 0) >= 0.25 ||
      (m.tint?.amount ?? 0) >= 0.2;
    const skins = CATALOG.filter((i) => !i.isDefault);
    let checked = 0;
    for (const i of skins) {
      if (i.style.slot === 'chess-set') {
        for (const side of ['white', 'black'] as const) {
          const m = i.style[side];
          const ok = (m.color !== undefined && distance(m.color, BASE[side]) >= 24) || finish(m);
          expect(ok, `${i.id} (${side})`).toBe(true);
          checked++;
        }
      }
      if (i.style.slot === 'ludo-tokens') {
        // Les pions gardent la couleur de leur équipe : seule la finition peut les distinguer.
        expect(finish(i.style.mat), i.id).toBe(true);
        checked++;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(10);
  });

  it('saisons : objets limités passés visibles mais plus en vente ; à venir pas encore', () => {
    const now = new Date('2026-12-03T12:00:00Z');
    expect(availability(itemById('board-sable-ete')!, now)).toBe('past');
    expect(availability(itemById('board-solstice')!, now)).toBe('upcoming');
    expect(availability(itemById('board-solstice')!, new Date('2027-01-10'))).toBe('available');
    expect(availability(itemById('board-marbre')!, now)).toBe('available');
  });
});

describe('les cosmétiques ne changent rien au jeu', () => {
  class FakeSocket {
    sent: ServerMessage[] = [];
    send(data: string) {
      this.sent.push(JSON.parse(data) as ServerMessage);
    }
    close() {}
    lastState() {
      return [...this.sent].reverse().find((m) => m.type === 'game_state') as
        Extract<ServerMessage, { type: 'game_state' }> | undefined;
    }
  }
  const play = (skins: boolean) => {
    const registry = new RoomRegistry((code, game, options) =>
      game === 'chess' ? new ChessRoom(code, options) : new LudoRoom(code, options),
    );
    const limits = () => ({ game: createGameLimiter(), rooms: createRoomLimiter() });
    const legendary = skins
      ? { chessSet: 'set-obsidienne', ludoTokens: 'tokens-comete' }
      : undefined;
    const mk = (id: string, ip: string) => {
      const socket = new FakeSocket();
      const conn = new ClientConnection(socket, ip, registry, limits(), {
        userId: id,
        pseudo: id,
        ...(legendary ? { cosmetics: legendary } : {}),
      });
      return { socket, send: (m: object) => conn.receive(JSON.stringify(m)) };
    };
    const a = mk('a', '10.0.0.1');
    a.send({ type: 'create_room', game: 'chess', options: {} });
    const code = (a.socket.sent.find((m) => m.type === 'room_created') as { code: string }).code;
    const b = mk('b', '10.0.0.2');
    b.send({ type: 'join_room', code });
    for (const [who, from, to] of [
      [a, 'e2', 'e4'],
      [b, 'e7', 'e5'],
      [a, 'f1', 'c4'],
      [b, 'b8', 'c6'],
      [a, 'd1', 'h5'],
      [b, 'g8', 'f6'],
      [a, 'h5', 'f7'],
    ] as const) {
      who.send({ type: 'chess_move', from, to });
    }
    const state = a.socket.lastState()?.state as ChessGameState;
    const roomState = [...a.socket.sent].reverse().find((m) => m.type === 'room_state') as Extract<
      ServerMessage,
      { type: 'room_state' }
    >;
    return { state, seats: roomState.seats };
  };

  it('même partie avec les skins de base et avec des légendaires : même résultat', () => {
    const plain = play(false);
    const fancy = play(true);
    const strip = (s: ChessGameState) => ({ ...s, id: '' });
    expect(strip(fancy.state)).toEqual(strip(plain.state));
    expect(fancy.state.status).toBe('checkmate');
    // Seule différence : ce que les autres voient (le set), transmis dans la salle.
    expect(fancy.seats[0]?.cosmetics).toEqual({
      chessSet: 'set-obsidienne',
      ludoTokens: 'tokens-comete',
    });
    expect(plain.seats[0]?.cosmetics).toBeUndefined();
  });
});

const dbAvailable = await databaseAvailable();
if (!dbAvailable) console.warn('[tests cosmétiques] PostgreSQL injoignable : tests ignorés.');

describe.skipIf(!dbAvailable)('boutique et équipement (PostgreSQL réel)', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;
  let pool: Pool;
  let shop: CosmeticsService;
  let n = 0;
  beforeAll(async () => {
    db = await createTestDb();
    pool = db.pool;
    shop = new CosmeticsService(pool);
  });
  afterAll(async () => db?.drop());

  const player = async (jetons: number, eclats = 0) => {
    const id = await insertUser(pool, `Client${++n}`);
    await pool.query('INSERT INTO balances (user_id, jetons, eclats) VALUES ($1, $2, $3)', [
      id,
      jetons,
      eclats,
    ]);
    return id;
  };
  const code = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'ok';
    } catch (err) {
      if (err instanceof ShopError) return err.code;
      throw err;
    }
  };

  it('achat en Jetons : solde débité, grand livre « spent », inventaire ; pas deux fois', async () => {
    const u = await player(300);
    expect((await shop.buy(u, 'board-marbre', 'jetons')).balance).toEqual({
      jetons: 50,
      eclats: 0,
    });
    expect(await code(shop.buy(u, 'board-marbre', 'jetons'))).toBe('already-owned');
    const ledger = await pool.query(
      `SELECT amount, origin, item_id FROM ledger WHERE user_id = $1`,
      [u],
    );
    expect(ledger.rows).toEqual([{ amount: -250, origin: 'spent', item_id: 'board-marbre' }]);
    expect([...(await shop.ownedIds(u))]).toEqual(['board-marbre']);
  });

  it('solde insuffisant : refus, rien ne change', async () => {
    const u = await player(99);
    expect(await code(shop.buy(u, 'board-bois-clair', 'jetons'))).toBe('insufficient');
    expect(
      (await pool.query('SELECT jetons FROM balances WHERE user_id = $1', [u])).rows[0].jetons,
    ).toBe(99);
    expect(await shop.ownedIds(u)).toEqual(new Set());
  });

  it('objet payant uniquement : refuse les Jetons, s’achète en Éclats', async () => {
    const u = await player(10_000, 1000);
    expect(await code(shop.buy(u, 'board-maitre', 'jetons'))).toBe('currency-not-accepted');
    expect((await shop.buy(u, 'board-maitre', 'eclats')).balance).toEqual({
      jetons: 10_000,
      eclats: 100,
    });
  });

  it('objet standard à double prix : s’obtient aussi avec des Jetons (joueur gratuit)', async () => {
    const u = await player(1200);
    expect(await code(shop.buy(u, 'set-metal-brosse', 'jetons'))).toBe('ok');
  });

  it('date d’obtention : présente après un achat, absente pour un objet de base ou sans compte', async () => {
    const u = await player(3000);
    const before = Date.now();
    await shop.buy(u, 'set-staunton-laque', 'jetons');
    const cat = await shop.catalog(u);
    const bought = cat.items.find((i) => i.id === 'set-staunton-laque');
    expect(bought?.owned).toBe(true);
    expect(Date.parse(bought?.acquiredAt ?? '')).toBeGreaterThanOrEqual(before - 5_000);
    const base = cat.items.find((i) => i.id === 'default-dice');
    expect(base?.owned).toBe(true);
    expect(base).not.toHaveProperty('acquiredAt');
    expect(cat.items.find((i) => i.id === 'set-obsidienne')).not.toHaveProperty('acquiredAt');
    const anon = await shop.catalog(null);
    expect(anon.items.some((i) => 'acquiredAt' in i)).toBe(false);
  });

  it('saison passée : visible au catalogue, mais plus en vente ; objet de base : pas à vendre', async () => {
    const u = await player(10_000);
    const cat = await shop.catalog(u);
    const past = cat.items.find((i) => i.id === 'board-sable-ete');
    expect(past?.availability).toBe('past');
    expect(await code(shop.buy(u, 'board-sable-ete', 'jetons'))).toBe('not-available');
    expect(await code(shop.buy(u, 'default-dice', 'jetons'))).toBe('not-for-sale');
    expect(cat.seasons.map((s) => s.id)).toContain('ete-2026');
  });

  it('équiper : refus si non possédé (même si le client l’affiche) ; ok si possédé ; retour au défaut', async () => {
    const u = await player(3000);
    expect(await code(shop.equip(u, 'chess-set', 'set-obsidienne'))).toBe('not-owned');
    expect(await code(shop.equip(u, 'chess-set', 'board-marbre'))).toBe('wrong-slot');
    await shop.buy(u, 'set-staunton-laque', 'jetons');
    expect((await shop.equip(u, 'chess-set', 'set-staunton-laque'))['chess-set']).toBe(
      'set-staunton-laque',
    );
    expect(await shop.publicCosmetics(u)).toEqual({
      chessSet: 'set-staunton-laque',
      ludoTokens: 'default-ludo-tokens',
      voice: 'default-voice',
    });
    expect((await shop.equip(u, 'chess-set', null))['chess-set']).toBe('default-chess-set');
    // Objet de base : toujours équipable.
    expect(await code(shop.equip(u, 'dice', 'default-dice'))).toBe('ok');
  });

  it('« Ma voix » : incluse pour tous (rien à acheter), jamais transmise aux autres joueurs', async () => {
    const u = await player(0);
    expect(await code(shop.buy(u, 'voice-ma-voix', 'jetons'))).toBe('not-for-sale');
    expect((await shop.equip(u, 'voice', 'voice-ma-voix')).voice).toBe('voice-ma-voix');
    const pub = await shop.publicCosmetics(u);
    expect(pub).not.toHaveProperty('voice');
    expect(JSON.stringify(pub)).not.toContain('ma-voix');
    // Un pack payant reste refusé tant qu'il n'est pas possédé.
    expect(await code(shop.equip(u, 'voice', 'voice-robot'))).toBe('not-owned');
  });
});

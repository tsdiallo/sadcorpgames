import type { Pool } from 'pg';
import {
  CATALOG,
  CATALOG_VERSION,
  SEASONS,
  SLOTS,
  availability,
  defaultItem,
  itemById,
  type Slot,
} from './catalog.js';

/**
 * Boutique, inventaire et équipement (phase 3, G7). Autorité serveur :
 * - le client ne décide jamais de ce qu'il possède ; il affiche le catalogue et l'inventaire que
 *   lui donne le serveur ;
 * - il ne peut équiper qu'un objet possédé (ou un objet de base) : sinon, refus ;
 * - un achat est une transaction : solde suffisant (mise à jour conditionnelle), écriture au
 *   grand livre (origine « spent »), ajout à l'inventaire, chacun une seule fois ;
 * - un objet « payant uniquement » ne s'achète qu'en Éclats, jamais en Jetons ;
 * - un objet limité hors de sa fenêtre reste visible mais ne s'achète plus (ou pas encore).
 * En G7, seuls des Jetons et des Éclats GAGNÉS existent : aucun paiement réel.
 */
export type ShopErrorCode =
  | 'not-found'
  | 'not-for-sale'
  | 'not-available'
  | 'already-owned'
  | 'currency-not-accepted'
  | 'insufficient'
  | 'not-owned'
  | 'wrong-slot'
  | 'frozen';

const MESSAGES: Record<ShopErrorCode, string> = {
  'not-found': 'Objet introuvable.',
  'not-for-sale': 'Cet objet n’est pas à vendre.',
  'not-available': 'Cet objet n’est pas disponible en ce moment.',
  'already-owned': 'Tu possèdes déjà cet objet.',
  'currency-not-accepted': 'Cet objet ne s’achète pas avec cette monnaie.',
  insufficient: 'Solde insuffisant.',
  'not-owned': 'Tu ne possèdes pas cet objet.',
  'wrong-slot': 'Cet objet ne va pas à cet emplacement.',
  frozen: 'Tes Éclats sont gelés le temps de traiter un litige de paiement.',
};

export class ShopError extends Error {
  constructor(readonly code: ShopErrorCode) {
    super(MESSAGES[code]);
    this.name = 'ShopError';
  }
}
const fail = (code: ShopErrorCode): never => {
  throw new ShopError(code);
};

/** Apparence visible des AUTRES joueurs : seulement le set (matériaux), jamais d'effets. */
export interface PublicCosmetics {
  chessSet?: string;
  ludoTokens?: string;
  voice?: string;
}

/** Pack de voix qui ne quitte jamais l'appareil du joueur (Lot 5 : « Ma voix »). */
export function isLocalOnlyVoice(itemId: string): boolean {
  const style = itemById(itemId)?.style;
  return style?.slot === 'voice' && style.pack === 'ma-voix';
}

/**
 * « Vue joueur » de l'administrateur (Lot 0) : la boutique telle que la voit un COMPTE NEUF
 * simulé — objets de base seulement, équipement par défaut, solde de départ (0 Jeton, 0 Éclat).
 * Calculée sans aucune lecture de compte : aucune « vue en tant que » sur un compte réel n'est
 * possible, et rien de ce qui est affiché n'est rattaché à un compte (lecture seule).
 */
export function newAccountShopPreview(now: Date = new Date()) {
  const loadout = {} as Record<Slot, string>;
  for (const slot of SLOTS) {
    const d = defaultItem(slot);
    if (d) loadout[slot] = d.id;
  }
  return {
    preview: 'new-account' as const,
    catalogVersion: CATALOG_VERSION,
    seasons: SEASONS,
    items: CATALOG.map((item) => ({
      ...item,
      availability: availability(item, now),
      owned: Boolean(item.isDefault || item.included),
    })),
    loadout,
    balance: { jetons: 0, eclats: 0 },
  };
}

export class CosmeticsService {
  constructor(private readonly pool: Pool) {}

  /** Catalogue complet (saisons passées comprises), avec possession si un compte est donné. */
  async catalog(userId: string | null) {
    const [owned, achievements] = await Promise.all([
      userId ? this.ownedSince(userId) : new Map<string, Date>(),
      userId ? this.pool.query<{ achievement_id:string }>(
        'SELECT achievement_id FROM user_achievements WHERE user_id = $1', [userId]
      ) : null,
    ]);
    const now = new Date();
    return {
      // Réservé au catalogue privé. Le Studio n’accorde aucune monnaie ni objet achetable.
      ...(achievements ? { unlockedAchievements: achievements.rows.map(row => row.achievement_id) } : {}),
      catalogVersion: CATALOG_VERSION,
      seasons: SEASONS,
      items: CATALOG.map((item) => {
        const since = owned.get(item.id);
        return {
          ...item,
          availability: availability(item, now),
          owned: Boolean(item.isDefault || item.included) || since !== undefined,
          // Lot 1.5 : date d'obtention (achat, succès, geste du support) ; absente pour les
          // objets de base, possédés d'office.
          ...(since ? { acquiredAt: since.toISOString() } : {}),
        };
      }),
    };
  }

  /** Objets possédés, avec leur date d'obtention. */
  async ownedSince(userId: string): Promise<Map<string, Date>> {
    const r = await this.pool.query<{ item_id: string; acquired_at: Date }>(
      'SELECT item_id, acquired_at FROM inventories WHERE user_id = $1',
      [userId],
    );
    return new Map(r.rows.map((x) => [x.item_id, new Date(x.acquired_at)]));
  }

  async ownedIds(userId: string): Promise<Set<string>> {
    const r = await this.pool.query<{ item_id: string }>(
      'SELECT item_id FROM inventories WHERE user_id = $1',
      [userId],
    );
    return new Set(r.rows.map((x) => x.item_id));
  }

  /** Équipement complet (emplacement → objet), objets de base par défaut. */
  async loadout(userId: string): Promise<Record<Slot, string>> {
    const r = await this.pool.query<{ slot: Slot; item_id: string }>(
      'SELECT slot, item_id FROM loadouts WHERE user_id = $1',
      [userId],
    );
    const chosen = new Map(r.rows.map((x) => [x.slot, x.item_id]));
    const out = {} as Record<Slot, string>;
    for (const slot of SLOTS) {
      const id = chosen.get(slot);
      if (id && itemById(id)?.slot === slot) out[slot] = id;
      else {
        const d = defaultItem(slot);
        if (d) out[slot] = d.id;
      }
    }
    return out;
  }

  /** Ce que voient les autres d'un compte (set d'échecs, pions) — sans particules ni sons. */
  async publicCosmetics(userId: string): Promise<PublicCosmetics> {
    const l = await this.loadout(userId);
    return {
      ...(l['chess-set'] ? { chessSet: l['chess-set'] } : {}),
      ...(l['ludo-tokens'] ? { ludoTokens: l['ludo-tokens'] } : {}),
      // « Ma voix » ne quitte jamais l'appareil : les autres n'en reçoivent même pas le nom.
      ...(l.voice && !isLocalOnlyVoice(l.voice) ? { voice: l.voice } : {}),
    };
  }

  async buy(
    userId: string,
    itemId: string,
    currency: 'jetons' | 'eclats',
  ): Promise<{ balance: { jetons: number; eclats: number } }> {
    const item = itemById(itemId) ?? fail('not-found');
    if (item.isDefault || item.included) fail('not-for-sale');
    if (availability(item) !== 'available') fail('not-available');
    const price = currency === 'jetons' ? item.priceJetons : item.priceEclats;
    // Un objet « payant uniquement » n'a pas de prix en Jetons : refus.
    if (price === null) fail('currency-not-accepted');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const owned = await client.query(
        'SELECT 1 FROM inventories WHERE user_id = $1 AND item_id = $2',
        [userId, itemId],
      );
      if (owned.rowCount) fail('already-owned');
      const column = currency === 'jetons' ? 'jetons' : 'eclats';
      if (column === 'eclats') {
        // G8 : un litige de paiement ouvert gèle les Éclats du compte.
        const frozen = await client.query<{ eclats_frozen: boolean }>(
          'SELECT eclats_frozen FROM balances WHERE user_id = $1',
          [userId],
        );
        if (frozen.rows[0]?.eclats_frozen) fail('frozen');
      }
      const debit = await client.query<{ jetons: number; eclats: number }>(
        `UPDATE balances SET ${column} = ${column} - $2, version = version + 1, updated_at = now()
          WHERE user_id = $1 AND ${column} >= $2 RETURNING jetons, eclats`,
        [userId, price],
      );
      const balance = debit.rows[0] ?? fail('insufficient');
      await client.query(
        `INSERT INTO ledger (user_id, currency, amount, reason, origin, item_id)
         VALUES ($1, $2, $3, 'item', 'spent', $4)`,
        [userId, currency, -(price as number), itemId],
      );
      await client.query(
        `INSERT INTO inventories (user_id, item_id, source) VALUES ($1, $2, 'shop')`,
        [userId, itemId],
      );
      await client.query('COMMIT');
      return { balance };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /** Équiper (ou revenir à l'objet de base avec itemId = null). Refus si non possédé. */
  async equip(userId: string, slot: Slot, itemId: string | null): Promise<Record<Slot, string>> {
    if (!SLOTS.includes(slot)) fail('wrong-slot');
    if (itemId === null) {
      await this.pool.query('DELETE FROM loadouts WHERE user_id = $1 AND slot = $2', [
        userId,
        slot,
      ]);
      return this.loadout(userId);
    }
    const item = itemById(itemId) ?? fail('not-found');
    if (item.slot !== slot) fail('wrong-slot');
    if (!item.isDefault && !item.included && !(await this.ownedIds(userId)).has(itemId)) {
      fail('not-owned');
    }
    await this.pool.query(
      `INSERT INTO loadouts (user_id, slot, item_id) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, slot) DO UPDATE SET item_id = EXCLUDED.item_id, updated_at = now()`,
      [userId, slot, itemId],
    );
    return this.loadout(userId);
  }
}

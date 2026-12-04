import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import { CATALOG } from '../cosmetics/catalog.js';
import { newAccountShopPreview } from '../cosmetics/service.js';
import { createAdminRoutes } from './routes.js';
import { AdminError, type AdminService } from './service.js';

/**
 * « Vue joueur » (Lot 0, 0.d) : réservée à l'administrateur, simule un compte NEUF, n'accepte
 * aucun identifiant de compte et ne lit aucun compte réel.
 */
const ADMIN = 'compte-admin';
const service = {
  isAdmin: async (id: string) => id === ADMIN,
  requireAdmin: async (id: string) => {
    if (id !== ADMIN) throw new AdminError('forbidden');
  },
} as unknown as AdminService;

async function call(userId: string, path: string, method = 'GET') {
  let calls = 0;
  const handle = createAdminRoutes(service, () => {
    calls++;
    return newAccountShopPreview(new Date('2026-07-01'));
  });
  let status = 0;
  let body: Record<string, unknown> = {};
  const handled = await handle(
    { method } as IncomingMessage,
    {} as ServerResponse,
    new URL(path, 'http://localhost'),
    userId,
    async () => null,
    (_res, s, b) => {
      status = s;
      body = b as Record<string, unknown>;
    },
  );
  return { handled, status, body, calls };
}

describe('vue joueur de l’administrateur', () => {
  it('refusée à un compte ordinaire, sans rien calculer', async () => {
    const r = await call('compte-ordinaire', '/api/admin/shop-preview');
    expect(r.status).toBe(403);
    expect(r.calls).toBe(0);
  });

  it('aucun identifiant de compte accepté (pas de « vue en tant que »)', async () => {
    for (const q of ['?userId=abc', '?id=abc', '?account=abc', '?as=abc']) {
      const r = await call(ADMIN, `/api/admin/shop-preview${q}`);
      expect(r.status, q).toBe(400);
      expect(r.calls).toBe(0);
    }
  });

  it('en lecture seule : aucune écriture par cette adresse', async () => {
    const r = await call(ADMIN, '/api/admin/shop-preview', 'POST');
    expect(r.handled).toBe(false);
  });

  it('un compte neuf : objets de base seulement, équipement par défaut, solde nul', async () => {
    const r = await call(ADMIN, '/api/admin/shop-preview');
    expect(r.status).toBe(200);
    const body = r.body as ReturnType<typeof newAccountShopPreview>;
    expect(body.preview).toBe('new-account');
    expect(body.balance).toEqual({ jetons: 0, eclats: 0 });
    expect(body.items).toHaveLength(CATALOG.length);
    for (const i of body.items) expect(i.owned).toBe(Boolean(i.isDefault || i.included));
    for (const id of Object.values(body.loadout)) {
      expect(CATALOG.find((i) => i.id === id)?.isDefault).toBe(true);
    }
    expect(body.items.find((i) => i.id === 'board-sable-ete')?.availability).toBe('available');
  });
});

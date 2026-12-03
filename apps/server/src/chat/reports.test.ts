import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestDb, databaseAvailable } from '../testing/db.js';
import { REPORT_RETENTION_DAYS, createChatReportStore } from './reports.js';

/** Journal des signalements (migration 013) : écriture, puis effacement après la durée prévue. */
const dbAvailable = await databaseAvailable();

describe.skipIf(!dbAvailable)('signalements du chat en base', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;
  beforeAll(async () => {
    db = await createTestDb();
  });
  afterAll(async () => {
    await db?.drop();
  });

  it('garde l’extrait, puis l’efface après la durée de conservation', async () => {
    const store = createChatReportStore(db.pool);
    store.save({
      roomCode: 'ABCD',
      game: 'ludo',
      reason: 'spam',
      reporter: { userId: null, playerId: 'p1' },
      reported: { userId: null, playerId: 'p2', displayName: 'Invité 2' },
      messages: [{ at: 1, text: 'bonjour' }],
    });
    await vi.waitFor(async () => {
      const r = await db.pool.query('SELECT reason, reported_name, messages FROM chat_reports');
      expect(r.rows).toEqual([
        { reason: 'spam', reported_name: 'Invité 2', messages: [{ at: 1, text: 'bonjour' }] },
      ]);
    });
    expect(await store.purge()).toBe(0);
    await db.pool.query(
      `UPDATE chat_reports SET created_at = now() - make_interval(days => $1 + 1)`,
      [REPORT_RETENTION_DAYS],
    );
    expect(await store.purge()).toBe(1);
  });
});

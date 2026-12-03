import type { Pool } from 'pg';

/**
 * Signalements du chat (lot 4, migration 013). Le chat n'est jamais gardé, sauf cet extrait
 * minimal joint à un signalement : les derniers messages de la personne signalée dans la salle.
 * Effacé après REPORT_RETENTION_DAYS jours.
 */
export const REPORT_RETENTION_DAYS = 30;

export interface ChatReport {
  roomCode: string;
  game: 'chess' | 'ludo';
  reason: 'insulte' | 'spam' | 'autre';
  reporter: { userId: string | null; playerId: string };
  reported: { userId: string | null; playerId: string; displayName: string };
  messages: { at: number; text: string }[];
}

export interface ChatReportStore {
  save(report: ChatReport): void;
}

export function createChatReportStore(pool: Pool): ChatReportStore & {
  /** Efface les signalements plus vieux que la durée de conservation ; rend leur nombre. */
  purge(): Promise<number>;
} {
  return {
    save(r) {
      pool
        .query(
          `INSERT INTO chat_reports (room_code, game, reason, reporter_user_id, reporter_player_id,
             reported_user_id, reported_player_id, reported_name, messages)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            r.roomCode,
            r.game,
            r.reason,
            r.reporter.userId,
            r.reporter.playerId,
            r.reported.userId,
            r.reported.playerId,
            r.reported.displayName,
            JSON.stringify(r.messages),
          ],
        )
        .catch((err: unknown) => {
          console.error(`[signalements] écriture impossible : ${(err as Error).message}`);
        });
    },
    async purge() {
      const res = await pool.query(
        `DELETE FROM chat_reports WHERE created_at < now() - make_interval(days => $1)`,
        [REPORT_RETENTION_DAYS],
      );
      return res.rowCount ?? 0;
    },
  };
}

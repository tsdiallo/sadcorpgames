import { describe, expect, it } from 'vitest';
import {
  MAX_MESSAGE_BYTES,
  ROOM_CODE_ALPHABET,
  parseClientMessage,
  parseServerMessage,
  roomCodeSchema,
} from './index.js';

describe('codes de salle', () => {
  it('alphabet sans caractères ambigus (0/O, 1/I/L)', () => {
    for (const c of ['0', 'O', '1', 'I', 'L']) expect(ROOM_CODE_ALPHABET).not.toContain(c);
  });

  it('6 caractères de l’alphabet uniquement', () => {
    expect(roomCodeSchema.safeParse('K7M2XQ').success).toBe(true);
    expect(roomCodeSchema.safeParse('K7M2X').success).toBe(false);
    expect(roomCodeSchema.safeParse('K7M2XO').success).toBe(false);
    expect(roomCodeSchema.safeParse('k7m2xq').success).toBe(false);
  });
});

describe('messages client', () => {
  it('création de salle échecs et Ludo, avec valeurs par défaut', () => {
    const chess = parseClientMessage(
      JSON.stringify({ type: 'create_room', game: 'chess', options: {} }),
    );
    expect(chess.ok && chess.message).toEqual({
      type: 'create_room',
      game: 'chess',
      options: { hostColor: 'w', clock: 'none', startMode: 'auto' },
    });
    const ludo = parseClientMessage(
      JSON.stringify({ type: 'create_room', game: 'ludo', options: { playerCount: 4, humans: 2 } }),
    );
    expect(ludo.ok && ludo.message).toEqual({
      type: 'create_room',
      game: 'ludo',
      options: {
        playerCount: 4,
        humans: 2,
        aiLevel: 'normal',
        fullRanking: false,
        aiTakeover: 60,
        startMode: 'auto',
        turnTimer: 'none',
      },
    });
  });

  it('refuse plus d’humains que de places', () => {
    const r = parseClientMessage(
      JSON.stringify({ type: 'create_room', game: 'ludo', options: { playerCount: 2, humans: 3 } }),
    );
    expect(r.ok).toBe(false);
  });

  it('coup d’échecs : cases et promotion validées', () => {
    expect(parseClientMessage('{"type":"chess_move","from":"e2","to":"e4"}').ok).toBe(true);
    expect(parseClientMessage('{"type":"chess_move","from":"e2","to":"e9"}').ok).toBe(false);
    expect(
      parseClientMessage('{"type":"chess_move","from":"a7","to":"a8","promotion":"k"}').ok,
    ).toBe(false);
  });

  it('refuse un type inconnu, du JSON invalide, un pion hors bornes, un playerId malformé', () => {
    // `start_game` existe depuis le Lot 3 (créateur qui lance la partie) : un vrai type inconnu.
    expect(parseClientMessage('{"type":"jump_queue"}').ok).toBe(false);
    expect(parseClientMessage('{').ok).toBe(false);
    expect(parseClientMessage('{"type":"ludo_choose_token","token":4}').ok).toBe(false);
    expect(parseClientMessage('{"type":"join_room","code":"K7M2XQ","playerId":"abc"}').ok).toBe(
      false,
    );
  });

  it('code de reprise (Lot 2b) : 20 caractères de base 32 de Crockford, rien d’autre', () => {
    const join = (resumeCode: string) =>
      parseClientMessage(JSON.stringify({ type: 'join_room', code: 'K7M2XQ', resumeCode })).ok;
    expect(join('ABCDEFGHJKMNPQRSTVWX')).toBe(true);
    expect(join('ABCDEFGHJKMNPQRSTVWU')).toBe(false); // U exclu
    expect(join('ABCDE-FGHJK-MNPQR-STV')).toBe(false); // tirets retirés par le client
    expect(join('abcdefghjkmnpqrstvwx')).toBe(false);
    expect(parseClientMessage('{"type":"resume_code_request"}').ok).toBe(true);
  });

  it('la taille maximale est raisonnable', () => {
    expect(MAX_MESSAGE_BYTES).toBeLessThanOrEqual(8192);
  });
});

describe('messages serveur', () => {
  it('état de salle et état de jeu', () => {
    const room = parseServerMessage(
      JSON.stringify({
        type: 'room_state',
        code: 'K7M2XQ',
        game: 'chess',
        you: { playerId: 'a'.repeat(32), seat: 'w' },
        seats: [{ seat: 'w', kind: 'human', connected: true, displayName: 'Blancs' }],
        started: false,
        waitingFor: 1,
      }),
    );
    expect(room.ok).toBe(true);
    expect(
      parseServerMessage(
        JSON.stringify({ type: 'game_state', code: 'K7M2XQ', game: 'ludo', state: {} }),
      ).ok,
    ).toBe(true);
  });
});

describe('bilan de fin de partie (lot 5a)', () => {
  const summary = {
    type: 'game_summary',
    gameId: '00000000-0000-4000-8000-000000000001',
    game: 'chess',
    outcome: 'win',
    xp: {
      gained: 60,
      total: 160,
      before: { level: 2, into: 0, span: 183 },
      after: { level: 2, into: 60, span: 183 },
    },
    jetons: 40,
    eclats: 0,
    quests: [],
    achievements: [{ id: 'chess-first-win', title: 'Première victoire' }],
    note: null,
  };

  it('accepte un bilan complet', () => {
    expect(parseServerMessage(JSON.stringify(summary)).ok).toBe(true);
  });

  it('refuse une XP négative ou un niveau 0', () => {
    const bad = (xp: object) =>
      parseServerMessage(JSON.stringify({ ...summary, xp: { ...summary.xp, ...xp } })).ok;
    expect(bad({ gained: -1 })).toBe(false);
    expect(bad({ after: { level: 0, into: 0, span: 100 } })).toBe(false);
  });
});

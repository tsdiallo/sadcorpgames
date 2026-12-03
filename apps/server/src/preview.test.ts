import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ServerMessage } from '@jeux/protocol';
import { ChessRoom } from './chess-room.js';
import { ClientConnection } from './connection.js';
import { LudoRoom } from './ludo-room.js';
import { injectPreview, previewTags, roomPath, roomPreviewHtml } from './preview.js';
import { createGameLimiter, createRoomLimiter } from './rate-limit.js';
import { RoomRegistry } from './rooms.js';
import { createStaticHandler } from './static.js';

/** Lot 3 : aperçu des liens d'invitation (Open Graph). */

const INDEX = `<!doctype html><html><head>
    <meta charset="UTF-8" />
    <meta name="description" content="Échecs et Ludo en 3D, dans le navigateur." />
    <title>Salle de jeux 3D</title>
  </head><body><div id="app"></div></body></html>`;

const req = (headers: Record<string, string> = {}) => ({ headers }) as unknown as IncomingMessage;

class FakeSocket {
  sent: ServerMessage[] = [];
  send(data: string) {
    this.sent.push(JSON.parse(data) as ServerMessage);
  }
  close() {}
}

describe('aperçu du lien : balises', () => {
  it('reconnaît les pages de salle seulement', () => {
    expect(roomPath('/ludo/room/ABC234')).toEqual({ game: 'ludo', code: 'ABC234' });
    expect(roomPath('/chess/room/abc234/')).toEqual({ game: 'chess', code: 'ABC234' });
    expect(roomPath('/chess')).toBeNull();
    expect(roomPath('/chess/room/ABC')).toBeNull();
  });

  it('titre avec le nom de qui invite, image absolue, jamais le code', () => {
    const html = roomPreviewHtml(
      INDEX,
      '/ludo/room/QWERTY',
      req({ host: 'jeux.example', 'x-forwarded-proto': 'https' }),
      {
        inviterName: () => 'Kim',
      },
    );
    expect(html).toContain('<title>Kim t’invite à une partie de Ludo</title>');
    expect(html).toContain('property="og:title" content="Kim t’invite à une partie de Ludo"');
    expect(html).toContain('content="https://jeux.example/og/ludo.png"');
    expect(html).not.toContain('QWERTY');
    expect(html).not.toContain('og:url');
    expect(html?.match(/name="description"/g)).toHaveLength(1);
  });

  it('sans nom : texte générique ; tout est échappé', () => {
    expect(previewTags('chess', null, null)).toContain('Invitation à une partie d’échecs');
    expect(previewTags('chess', 'A"<b>', null)).toContain('A&quot;&lt;b&gt;');
    expect(injectPreview(INDEX, '<title>x</title>')).not.toContain('Salle de jeux 3D</title>');
  });

  it('origine refusée si l’en-tête Host est douteux', () => {
    const html = roomPreviewHtml(INDEX, '/chess/room/QWERTY', req({ host: 'evil"><script>' }), {
      inviterName: () => null,
    });
    expect(html).toContain('content="/og/echecs.png"');
    expect(html).not.toContain('<script>');
  });
});

describe('aperçu du lien : salle', () => {
  const registry = new RoomRegistry((code, game, options) =>
    game === 'chess' ? new ChessRoom(code, options) : new LudoRoom(code, options),
  );
  const limits = { game: createGameLimiter(), rooms: createRoomLimiter() };
  const create = (guestName?: string) => {
    const socket = new FakeSocket();
    const conn = new ClientConnection(socket, '10.9.0.1', registry, limits);
    conn.receive(
      JSON.stringify({
        type: 'create_room',
        game: 'ludo',
        options: { playerCount: 2, humans: 2, startMode: 'host' },
        ...(guestName !== undefined ? { guestName } : {}),
      }),
    );
    const created = socket.sent.find((m) => m.type === 'room_created');
    return created && created.type === 'room_created' ? created.code : '';
  };

  it('nom nettoyé de l’invité ; nom de place par défaut : générique', () => {
    expect(registry.get(create('<b>Sam</b>'))?.inviterName()).toBe('Sam');
    expect(registry.get(create())?.inviterName()).toBeNull();
  });

  it('servir la page ne fait entrer personne dans la salle', async () => {
    const code = create('Sam');
    const room = registry.get(code);
    const before = room?.members.length;
    const dir = mkdtempSync(join(tmpdir(), 'og-'));
    writeFileSync(join(dir, 'index.html'), INDEX);
    const handler = createStaticHandler(dir, (html, pathname, r) =>
      roomPreviewHtml(html, pathname, r, {
        inviterName: (game, c) =>
          game === 'ludo' ? (registry.get(c)?.inviterName() ?? null) : null,
      }),
    );
    const server = createServer((rq, rs) => void handler(rq, rs));
    await new Promise<void>((ok) => server.listen(0, ok));
    const port = (server.address() as AddressInfo).port;
    const res = await fetch(`http://127.0.0.1:${port}/ludo/room/${code}`, {
      headers: { 'User-Agent': 'WhatsApp/2.23' },
    });
    const body = await res.text();
    server.close();
    expect(res.status).toBe(200);
    expect(body).toContain('Sam t’invite à une partie de Ludo');
    expect(body).not.toContain(code);
    expect(room?.members.length).toBe(before);
    expect(res.headers.get('set-cookie')).toBeNull();
  });
});

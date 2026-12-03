import { describe, expect, it } from 'vitest';
import type { ChatEntry, Seat } from '@jeux/protocol';
import { bubbleText, entryText, freeChatStatus, unreadCount } from './chat';

const entry = (id: number, seat: Seat, extra: Partial<ChatEntry> = {}): ChatEntry => ({
  id,
  seat,
  name: seat === 'w' ? 'Blancs' : 'Noirs',
  at: 0,
  ...extra,
});

describe('chat de salle (affichage)', () => {
  it('texte d’un message : libre ou phrase rapide', () => {
    expect(entryText(entry(1, 'w', { text: 'salut' }))).toBe('salut');
    expect(entryText(entry(2, 'w', { phrase: 'revanche' }))).toBe('Revanche ?');
  });

  it('bulle raccourcie au-delà de 60 caractères, émojis comptés comme un', () => {
    expect(bubbleText('court')).toBe('court');
    const long = '😀'.repeat(80);
    expect([...bubbleText(long)]).toHaveLength(60);
    expect(bubbleText(long).endsWith('…')).toBe(true);
  });

  it('non-lus : seulement les messages des autres après le dernier lu', () => {
    const log = [entry(1, 'b'), entry(2, 'w'), entry(3, 'b'), entry(4, 'b')];
    expect(unreadCount(log, 'w', 0)).toBe(3);
    expect(unreadCount(log, 'w', 3)).toBe(1);
    expect(unreadCount(log, 'b', 0)).toBe(1);
  });

  it('état du chat libre selon l’accord de chacun', () => {
    const names = new Map<Seat, string>([
      ['w', 'Joueur A'],
      ['b', 'Invité 7'],
    ]);
    expect(freeChatStatus({ free: true, on: ['w', 'b'], muted: [] }, 'w', names)).toMatch(/ouvert/);
    expect(freeChatStatus({ free: false, on: ['w'], muted: [] }, 'b', names)).toMatch(
      /coupé de ton côté/,
    );
    expect(freeChatStatus({ free: false, on: ['w'], muted: [] }, 'w', names)).toBe(
      'En attente de l’accord de Invité 7.',
    );
  });
});

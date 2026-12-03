import { describe, expect, it } from 'vitest';
import { gameHeading, opponentLoading } from './game-mode';

describe('mode de partie des échecs', () => {
  it('partie arbitrée : « contre l’IA », sans salle ni proposition de nulle', () => {
    const h = gameHeading('arbitrated', { human: 'w', levelLabel: 'Débutant', roomCode: 'AB12CD' });
    expect(h.title).toBe('Échecs — contre l’IA');
    expect(h.subtitle).toBe('Niveau Débutant · partie arbitrée. Tu joues les Blancs.');
    expect(h.subtitle).not.toContain('Salle');
    expect(h.title).not.toContain('en ligne');
    expect(h.canOfferDraw).toBe(false);
  });

  it('en ligne entre humains : salle et proposition de nulle', () => {
    const h = gameHeading('online', { human: 'b', roomCode: 'AB12CD' });
    expect(h.title).toBe('Échecs — en ligne');
    expect(h.subtitle).toBe('Salle AB12CD. Tu joues les Noirs.');
    expect(h.canOfferDraw).toBe(true);
  });

  it('contre l’IA en local et à deux sur l’appareil', () => {
    expect(gameHeading('ai', { human: 'w', levelLabel: 'Expert' })).toEqual({
      title: 'Échecs — contre l’IA',
      subtitle: 'Niveau Expert. Tu joues les Blancs.',
      canOfferDraw: false,
    });
    expect(gameHeading('hotseat', { human: null }).canOfferDraw).toBe(true);
  });

  it('plateau en attente tant que le moteur de l’ordinateur n’est pas prêt', () => {
    expect(opponentLoading('ai', false)).toBe(true);
    expect(opponentLoading('arbitrated', false)).toBe(true);
    expect(opponentLoading('arbitrated', true)).toBe(false);
    // Contre un humain, il n'y a pas de moteur à attendre.
    expect(opponentLoading('online', false)).toBe(false);
    expect(opponentLoading('hotseat', false)).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { canRefract } from './liquid-glass';

describe('verre liquide : réfraction SVG', () => {
  it('seulement avec un filtre SVG en backdrop-filter, un pointeur fin et sans mouvement réduit', () => {
    expect(canRefract({ supportsUrlBackdrop: true, finePointer: true, reducedMotion: false })).toBe(
      true,
    );
    expect(
      canRefract({ supportsUrlBackdrop: false, finePointer: true, reducedMotion: false }),
    ).toBe(false);
    expect(
      canRefract({ supportsUrlBackdrop: true, finePointer: false, reducedMotion: false }),
    ).toBe(false);
    expect(canRefract({ supportsUrlBackdrop: true, finePointer: true, reducedMotion: true })).toBe(
      false,
    );
  });
});

import { describe, expect, it } from 'vitest';
import { chessCollection, studioPieces } from './studio-pieces';

describe('Collections Blender', () => {
  it('conserve le catalogue et les Noirs en obsidienne dans les deux collections', async () => {
    expect(await chessCollection('catalogue', 'w')).toBeNull();
    expect(await chessCollection('catalogue', 'b')).toBeNull();
    expect(await chessCollection('royal', 'b')).toEqual(await chessCollection('celadon', 'b'));
    expect(await chessCollection('royal', 'w')).not.toEqual(await chessCollection('celadon', 'w'));
  });
  for (const [style, side] of [['royal', 'w'], ['royal', 'b'], ['celadon', 'w']] as const) {
    it(`${style} ${side} respecte les cases, les couleurs et le budget mobile`, async () => {
      const set = await chessCollection(style, side);
      const pieces = studioPieces(set!);
      for (const geo of Object.values(pieces)) {
        const { min, max } = geo.boundingBox!;
        expect(min.y).toBe(0);
        expect(max.y).toBeGreaterThan(0.65);
        expect(Math.max(-min.x, max.x, -min.z, max.z)).toBeLessThan(0.45);
        expect(geo.index!.count / 3).toBeLessThanOrEqual(3000);
        expect(geo.index!.count % 3).toBe(0);
        const count = geo.getAttribute('position').count;
        expect(Math.max(...geo.index!.array)).toBeLessThan(count);
        expect(geo.getAttribute('color').count).toBe(count);
        geo.dispose();
      }
    });
  }
});

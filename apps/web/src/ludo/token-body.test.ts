import { expect, it } from 'vitest';
import { createTokenBodyGeometry } from './token-body';

it('distingue les trois collections sans déplacer les étiquettes ni élargir la zone tactile', () => {
  const shapes = new Set<string>();
  for (const kind of [null, 'cauris', 'perles', 'patine'] as const) {
    const geometry = createTokenBodyGeometry(
      kind && { roughness: 0.3, metalness: 0, grain: { kind, color: '#ffffff' } },
    );
    geometry.computeBoundingBox();
    expect(geometry.boundingBox?.max.y).toBeCloseTo(0.56);
    expect(geometry.boundingBox?.min.y).toBe(0);
    expect(geometry.boundingBox?.max.x).toBeLessThan(0.46);
    expect((geometry.index?.count ?? Infinity) / 3).toBeLessThanOrEqual(600);
    shapes.add(geometry.getAttribute('position').array.join(','));
    geometry.dispose();
  }
  expect(shapes.size).toBe(4);
});

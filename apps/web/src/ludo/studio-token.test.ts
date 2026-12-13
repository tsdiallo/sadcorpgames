import { expect, it } from 'vitest';
import { studioToken } from './studio-token';
import { STUDIO_OPTIONS } from '../scene/studio-style';

for (const [style] of STUDIO_OPTIONS.token) {
  if (style === 'catalogue') continue;
  it('valide la géométrie mobile de ' + style, () => {
    const { body, trim, material } = studioToken(style);
    let count = 0;
    for (const geo of [body, trim]) {
      const positions = geo.getAttribute('position');
      const indices = geo.getIndex()!;
      expect(Math.max(...indices.array)).toBeLessThan(positions.count);
      expect(indices.count).toBeGreaterThan(0);
      count += indices.count / 3;
      geo.computeBoundingBox();
      expect(geo.boundingBox!.max.y).toBeLessThan(.68);
      expect(geo.boundingBox!.min.y).toBeGreaterThan(-.025);
      geo.dispose();
    }
    expect(count).toBeLessThanOrEqual(1500);
    material.dispose();
  });
}

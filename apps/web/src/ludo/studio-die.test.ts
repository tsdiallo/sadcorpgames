import { expect, it } from 'vitest';
import { Vector3 } from 'three';
import { studioDie } from './studio-die';
import { STUDIO_OPTIONS } from '../scene/studio-style';

for (const [style] of STUDIO_OPTIONS.die) {
  if (style === 'catalogue') continue;
  it('conserve les faces du moteur et le budget mobile du dé ' + style, () => {
    const { geometry, materials } = studioDie(style, 2);
    const positions = geometry.getAttribute('position');
    const indices = geometry.getIndex()!;
    expect(Math.max(...indices.array)).toBeLessThan(positions.count);
    expect(geometry.getAttribute('normal').count).toBe(positions.count);
    expect(indices.count / 3).toBeLessThanOrEqual(3600);
    expect(geometry.groups.length).toBeLessThanOrEqual(4);
    expect(geometry.groups.reduce((n, group) => n + group.count, 0)).toBe(indices.count);

    // Compter les creux sur la grille 3 × 3, hors biseaux, dans l'ordre +X −X +Y −Y +Z −Z.
    const counts = [];
    const vertex = new Vector3();
    for (let axis = 0; axis < 3; axis++) {
      for (const sign of [1, -1]) {
        const pips = new Set<string>();
        for (let i = 0; i < positions.count; i++) {
          vertex.fromBufferAttribute(positions, i);
          const z = vertex.getComponent(axis) * sign;
          const x = vertex.getComponent((axis + 1) % 3);
          const y = vertex.getComponent((axis + 2) % 3);
          if (z > 0.88 && z < 0.935 && Math.max(Math.abs(x), Math.abs(y)) < 0.68) {
            pips.add([Math.round(x / 0.41), Math.round(y / 0.41)].join(','));
          }
        }
        counts.push(pips.size);
      }
    }
    expect(counts).toEqual([3, 4, 1, 6, 2, 5]);
    geometry.dispose();
    for (const material of materials) material.dispose();
  });
}

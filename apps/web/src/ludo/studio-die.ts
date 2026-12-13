import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  MeshStandardMaterial,
} from 'three';
import type { StudioStyle } from '../scene/studio-style';
import ivoire from './die-ivoire.json';
import astral from './die-astral.json';
import bogolan from './die-bogolan.json';
import meteore from './die-meteore.json';

const models = { ivoire, astral, bogolan, meteore };

function bytes(data: string) {
  return Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
}

/**
 * Un seul maillage par dé, avec les primitives Blender regroupées par finition.
 * Le pivot et les axes glTF coïncident avec ceux de la BoxGeometry du catalogue.
 */
export function studioDie(style: Exclude<StudioStyle['die'], 'catalogue'>, size: number) {
  const model = models[style];
  const geometry = new BufferGeometry();
  // XYZ signés, 32 000 unités pour une demi-arête. Le léger relief dépasse les faces.
  const xyz = new Int16Array(bytes(model.positions).buffer);
  const positions = Float32Array.from(xyz, (v) => (v * size) / 64000);
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(new Int8Array(bytes(model.normals).buffer), 3, true));
  geometry.setIndex(new BufferAttribute(new Uint16Array(bytes(model.indices).buffer), 1));

  let start = 0;
  const materials = model.materials.map(({ count, rgb, glow, roughness, metalness }, index) => {
    geometry.addGroup(start, count, index);
    start += count;
    return new MeshStandardMaterial({
      color: new Color().fromArray(rgb),
      emissive: new Color().fromArray(glow),
      roughness,
      metalness,
      side: DoubleSide,
    });
  });
  return { geometry, materials };
}

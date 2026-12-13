import { BufferGeometry, Color, Float32BufferAttribute, MeshStandardMaterial } from 'three';
import type { StudioStyle } from '../scene/studio-style';
import pilote from './pilote.json';
import orbite from './orbite.json';
import prisme from './prisme.json';
import lion from './lion.json';
import fusee from './fusee.json';
import lotus from './lotus.json';

const models = { pilote, orbite, prisme, lion, fusee, lotus };
const colors: Record<string, number> = {
  gold: 0xf3b24d, white: 0xffecd4, black: 0x182338, eye: 0xbaffff, glass: 0x188ac1,
};

/** Maillages Blender décimés. Une paire de géométries partagée par toute la partie. */
export function studioToken(style: Exclude<StudioStyle['token'], 'catalogue'>) {
  function build(team: boolean) {
    const positions: number[] = [];
    const rgb: number[] = [];
    const indices: number[] = [];
    for (const [part, data] of Object.entries(models[style])) {
      if ((part === 'team') !== team) continue;
      // Entête uint16, positions XYZ en octets, puis indices uint16 little endian.
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const view = new DataView(bytes.buffer);
      const end = 2 + view.getUint16(0, true) * 3;
      const offset = positions.length / 3;
      const color = new Color(colors[part] ?? 0xffffff);
      for (let i = 2; i < end; i += 3) {
        for (let j = 0; j < 3; j++) positions.push(((view.getUint8(i+j) - 90) / 120) * 0.465);
        if (!team) rgb.push(color.r, color.g, color.b);
      }
      for (let i = end; i < bytes.length; i += 2) indices.push(offset + view.getUint16(i, true));
    }
    const geo = new BufferGeometry();
    geo.setIndex(indices);
    geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
    if (!team) geo.setAttribute('color', new Float32BufferAttribute(rgb, 3));
    geo.computeVertexNormals();
    return geo;
  }
  const body = build(true);
  const trim = build(false);
  // Même plan de contact pour les deux surfaces, y compris l'anneau incliné.
  body.computeBoundingBox();
  trim.computeBoundingBox();
  const base = Math.min(body.boundingBox!.min.y, trim.boundingBox!.min.y);
  body.translate(0, -base, 0);
  trim.translate(0, -base, 0);
  return {
    body,
    trim,
    material: new MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.16 }),
  };
}

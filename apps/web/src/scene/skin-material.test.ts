import { Color, MeshPhysicalMaterial, MeshStandardMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { needsReflections, skinMaterial, tinted } from './skin-material';

/** Matériaux de skin : la finition équipée arrive bien jusqu'au matériau de la scène. */
describe('matériaux de skin', () => {
  const base = { roughness: 0.45, metalness: 0.05 };

  it('sans skin : le matériau de base d’origine, sans reflets ajoutés', () => {
    const m = skinMaterial(null, 0xf6efe2, base, false);
    expect(m).toBeInstanceOf(MeshStandardMaterial);
    expect(m).not.toBeInstanceOf(MeshPhysicalMaterial);
    expect(m.roughness).toBe(0.45);
    expect(m.color.getHex()).toBe(0xf6efe2);
    expect(m.envMapIntensity).toBe(1);
  });

  it('pièces : la couleur et la matière du set remplacent celles de base', () => {
    const m = skinMaterial(
      { color: '#a5532e', roughness: 0.8, metalness: 0 },
      0x26282e,
      base,
      false,
    );
    expect(m.color.getHexString()).toBe(new Color('#a5532e').getHexString());
    expect(m.roughness).toBe(0.8);
  });

  it('pions nacrés : matériau physique irisé et vernis, couleur d’équipe éclaircie', () => {
    const style = {
      roughness: 0.2,
      metalness: 0.15,
      iridescence: 1,
      clearcoat: 1,
      tint: { color: '#fff1f6', amount: 0.25 },
    };
    const m = skinMaterial(style, '#d64541', base, false) as MeshPhysicalMaterial;
    expect(m).toBeInstanceOf(MeshPhysicalMaterial);
    expect(m.iridescence).toBe(1);
    expect(m.clearcoat).toBe(1);
    expect(needsReflections(style)).toBe(true);
    // La teinte éclaircit sans effacer la couleur de l'équipe (le rouge reste dominant).
    const c = m.color;
    expect(c.r).toBeGreaterThan(c.g);
    expect(c.equals(new Color('#d64541'))).toBe(false);
  });

  it('teinte : bornée entre la couleur d’équipe et la teinte', () => {
    expect(tinted('#000000', { color: '#ffffff', amount: 2 }).getHex()).toBe(0xffffff);
    expect(tinted('#123456', undefined).getHexString()).toBe(new Color('#123456').getHexString());
  });
});

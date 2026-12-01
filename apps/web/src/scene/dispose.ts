import type { BufferGeometry, Material, Object3D, Texture } from 'three';

/**
 * Libère géométries, matériaux et textures d'un sous-graphe (zéro fuite GPU en quittant
 * une phase). Les ressources partagées ne sont libérées qu'une fois.
 */
export function disposeObject(root: Object3D): void {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  root.traverse((obj) => {
    const mesh = obj as Partial<{ geometry: BufferGeometry; material: Material | Material[] }>;
    if (mesh.geometry) geometries.add(mesh.geometry);
    if (mesh.material) {
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material])
        materials.add(m);
    }
  });
  for (const g of geometries) g.dispose();
  for (const m of materials) {
    for (const value of Object.values(m)) {
      if (value && typeof value === 'object' && (value as Texture).isTexture)
        (value as Texture).dispose();
    }
    m.dispose();
  }
}

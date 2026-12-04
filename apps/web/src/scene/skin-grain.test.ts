import {
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  ShaderLib,
  Texture,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { describe, expect, it } from 'vitest';
import { BOARD_EXTENT, BORDER } from '../chess/board';
import { MOTIF_ANCHORS, boardMaterial, patchBoardShader } from './board-motif';
import {
  SKIN_ANCHORS,
  cloneSkinMaterial,
  hasVeins,
  patchSkinShaders,
  setVeins,
  skinProgramKey,
} from './skin-grain';
import { skinMaterial } from './skin-material';

/**
 * Lot 4 : grains, veines et motifs de plateau sont écrits dans les shaders de three.js. Le rendu
 * est vérifié dans le navigateur (banc visuel) ; ici, que chaque point d'ancrage existe encore
 * (une mise à jour de three.js qui les renommerait ferait échouer ce test, pas la partie) et que
 * chaque combinaison a son propre programme.
 */
const base = { roughness: 0.45, metalness: 0.05 };
const physical = ShaderLib.physical;

describe('grain procédural des pièces et des pions', () => {
  it('les points d’ancrage existent dans le shader standard de three.js', () => {
    for (const a of SKIN_ANCHORS.vertex) expect(physical.vertexShader).toContain(a);
    for (const a of SKIN_ANCHORS.fragment) expect(physical.fragmentShader).toContain(a);
  });

  it('le shader patché déclare le grain et les veines demandés', () => {
    const shader = { vertexShader: physical.vertexShader, fragmentShader: physical.fragmentShader };
    patchSkinShaders(shader, { grain: { kind: 'patine', color: '#3e7d6a' }, veins: '#e0b040' });
    expect(shader.vertexShader).toContain('vSkinPos = position;');
    expect(shader.fragmentShader).toContain('#define SKIN_GRAIN 3');
    expect(shader.fragmentShader).toContain('#define SKIN_VEINS');
    expect(shader.fragmentShader).toContain('metalnessFactor *= skinMetalScale;');
  });

  it('un programme par combinaison : bois et bronze ne partagent pas le même shader', () => {
    const keys = new Set([
      skinProgramKey({ grain: { kind: 'veinage', color: '#24120a' } }),
      skinProgramKey({ grain: { kind: 'patine', color: '#3e7d6a' } }),
      skinProgramKey({ veins: '#e0b040' }),
      // Même grain, autre couleur : même programme (la couleur est un uniforme).
      skinProgramKey({ grain: { kind: 'patine', color: '#8fc2ad' } }),
    ]);
    expect(keys.size).toBe(3);
  });

  it('sans grain ni veines : le matériau n’est pas patché', () => {
    const m = skinMaterial({ color: '#c9ccd1', roughness: 0.35, metalness: 0.85 }, 0, base, false);
    expect(m.customProgramCacheKey()).toBe(new MeshStandardMaterial().customProgramCacheKey());
  });

  it('Kintsugi : la copie de la pièce prise garde ses veines, réglables de 0 à 1', () => {
    const style = { color: '#141210', roughness: 0.25, metalness: 0.05, clearcoat: 1 };
    const m = skinMaterial({ ...style, veins: '#e0b040' }, 0x26282e, base, false);
    expect(m).toBeInstanceOf(MeshPhysicalMaterial);
    expect(hasVeins(m)).toBe(true);
    const copy = cloneSkinMaterial(m);
    expect(hasVeins(copy)).toBe(true);
    expect(copy.customProgramCacheKey()).toBe(m.customProgramCacheKey());
    const uniforms: Record<string, { value: unknown }> = {};
    const shader = {
      vertexShader: physical.vertexShader,
      fragmentShader: physical.fragmentShader,
      uniforms,
    } as unknown as WebGLProgramParametersWithUniforms;
    copy.onBeforeCompile(shader, undefined as never);
    setVeins(copy, 2);
    expect(uniforms['uSkinVeins']?.value).toBe(1);
    // Le matériau partagé des autres pièces n'est pas touché.
    expect(hasVeins(skinMaterial(style, 0x26282e, base, false))).toBe(false);
  });
});

describe('motifs de plateau', () => {
  it('les points d’ancrage existent ; sans motif, le matériau d’origine', () => {
    for (const a of MOTIF_ANCHORS) expect(physical.fragmentShader).toContain(a);
    const plain = boardMaterial(new Texture(), 0.7, null, 'chess', { extent: BOARD_EXTENT });
    expect(plain.customProgramCacheKey()).toBe(new MeshStandardMaterial().customProgramCacheKey());
  });

  it('bogolan aux échecs, wax au Ludo : chacun son programme et sa géométrie', () => {
    const chess = { fragmentShader: physical.fragmentShader };
    patchBoardShader(chess, 'bogolan', 'chess', { extent: BOARD_EXTENT, border: BORDER });
    expect(chess.fragmentShader).toContain('#define MOTIF_KIND 1');
    expect(chess.fragmentShader).toContain(`#define MOTIF_BORDER ${BORDER.toFixed(4)}`);
    const ludo = { fragmentShader: physical.fragmentShader };
    patchBoardShader(ludo, 'wax', 'ludo', { extent: 15 });
    expect(ludo.fragmentShader).toContain('#define MOTIF_KIND 2');
    expect(ludo.fragmentShader).toContain('uMotifPaper');
    const motif = { ink: '#1f3f7a', accent: '#e0822a' };
    const a = boardMaterial(new Texture(), 0.8, { kind: 'wax', ...motif }, 'ludo', { extent: 15 });
    const b = boardMaterial(new Texture(), 0.7, { kind: 'bogolan', ...motif }, 'chess', {
      extent: BOARD_EXTENT,
      border: BORDER,
    });
    expect(a.customProgramCacheKey()).not.toBe(b.customProgramCacheKey());
  });
});

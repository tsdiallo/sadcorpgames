import {
  AdditiveBlending,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Shape,
  SphereGeometry,
  SRGBColorSpace,
  Sprite,
  SpriteMaterial,
  TorusGeometry,
  Vector2,
  type BufferGeometry,
  type Material,
} from 'three';
import { HUNTER_MAX_RANK, type LudoColor } from '@jeux/ludo-core';
import type { HunterStyle, ParticleStyle } from '../cosmetics/store';
import { LUDO_COLORS_ACTIVE } from './board-texture';

/**
 * Rang de chasseur (cosmétiques, Lot 3) : l'habillage d'un pion selon ses prises dans la partie.
 *
 * - rang 1 : lueur au pied du pion ;
 * - rang 2 : en plus, un anneau d'aura qui tourne lentement ;
 * - rang 3 : en plus, la forme évoluée du skin (couronne par défaut, étoile, flamme, ailes) et une
 *   traînée quand il avance.
 *
 * Lisible par tous, sans la couleur seule : une pastille porte le chiffre du rang et autant
 * d'encoches, même en mode réduit (où rien ne bouge). Purement visuel : la règle ne lit jamais le
 * rang, et le serveur le tient dans l'état de la partie (rien à recalculer à la reconnexion).
 */

export const DEFAULT_HUNTER: HunterStyle = { form: 'couronne', accent: '#ffd24a' };

/** Traînée d'un pion de rang 3, dans l'accent de sa forme. */
export function hunterTrail(style: HunterStyle | null | undefined): ParticleStyle {
  return {
    color: (style ?? DEFAULT_HUNTER).accent,
    count: 36,
    size: 0.05,
    spread: 0.35,
    durationMs: 600,
  };
}

/** Éclats du pion qui perd son rang (pris) : plus nombreux que ses marques, dans sa couleur. */
export function rankLossBurst(color: LudoColor, rank: number): ParticleStyle {
  return {
    color: LUDO_COLORS_ACTIVE[color],
    count: 40 + 30 * Math.min(HUNTER_MAX_RANK, rank),
    size: 0.06,
    spread: 1.2 + 0.2 * rank,
    durationMs: 800,
  };
}

/** Texte lu pour la pastille : « Rang 2 » (aussi le nom accessible dans les annonces). */
export function rankLabel(rank: number): string {
  return `Rang ${Math.min(HUNTER_MAX_RANK, rank)}`;
}

interface Marks {
  group: Group;
  rank: number;
  aura: Mesh | null;
  form: Group | null;
}

export class HunterMarks {
  private readonly marks = new Map<string, Marks>();
  private readonly owned: { dispose(): void }[] = [];
  private readonly glowGeo = new CircleGeometry(0.55, 32)
    .rotateX(-Math.PI / 2)
    .translate(0, 0.01, 0);
  private readonly auraGeo = new TorusGeometry(0.4, 0.035, 6, 40).rotateX(Math.PI / 2);
  private readonly glowMats = new Map<LudoColor, MeshBasicMaterial>();
  private readonly accentMats = new Map<string, Material>();
  private readonly formGeos = new Map<HunterStyle['form'], BufferGeometry[]>();
  private readonly badgeMats = new Map<number, SpriteMaterial>();

  constructor(private readonly styleOf: (color: LudoColor) => HunterStyle | null | undefined) {
    this.owned.push(this.glowGeo, this.auraGeo);
  }

  /** Rang affiché d'un pion (0 : aucune marque). */
  rankOf(key: string): number {
    return this.marks.get(key)?.rank ?? 0;
  }

  /** Pose (ou retire) les marques d'un pion pour son rang. `parent` : le groupe du pion. */
  set(key: string, parent: Group, color: LudoColor, rank: number): void {
    const r = Math.max(0, Math.min(HUNTER_MAX_RANK, rank));
    const current = this.marks.get(key);
    if (current?.rank === r) return;
    if (current) {
      current.group.removeFromParent();
      this.marks.delete(key);
    }
    if (r === 0) return;
    const style = this.styleOf(color) ?? DEFAULT_HUNTER;
    const group = new Group();
    group.name = 'hunter-marks';
    const glow = new Mesh(this.glowGeo, this.glowMat(color));
    glow.renderOrder = 1;
    group.add(glow);
    let aura: Mesh | null = null;
    if (r >= 2) {
      aura = new Mesh(this.auraGeo, this.accentGlow(style.accent));
      aura.position.y = 0.3;
      group.add(aura);
    }
    let form: Group | null = null;
    if (r >= 3) {
      form = this.form(style);
      group.add(form);
    }
    const badge = new Sprite(this.badgeMat(r));
    badge.position.set(0.42, 1.05, 0);
    badge.scale.set(0.5, 0.5, 1);
    badge.renderOrder = 4;
    group.add(badge);
    parent.add(group);
    this.marks.set(key, { group, rank: r, aura, form });
  }

  /** Animation au repos (hors mode réduit) : l'aura tourne, la forme évoluée flotte. */
  tick(now: number): boolean {
    let any = false;
    const k = now / 1000;
    for (const m of this.marks.values()) {
      if (m.aura) {
        m.aura.rotation.y = k * 0.9;
        m.aura.position.y = 0.3 + 0.04 * Math.sin(k * 2);
        any = true;
      }
      if (m.form) {
        m.form.rotation.y = k * 0.6;
        any = true;
      }
    }
    return any;
  }

  /** Au moins un pion porte une marque animée (aura ou forme). */
  get animated(): boolean {
    for (const m of this.marks.values()) if (m.aura || m.form) return true;
    return false;
  }

  dispose(): void {
    for (const m of this.marks.values()) m.group.removeFromParent();
    this.marks.clear();
    for (const o of this.owned) o.dispose();
  }

  // ---------------------------------------------------------------------------

  private glowMat(color: LudoColor): MeshBasicMaterial {
    let mat = this.glowMats.get(color);
    if (!mat) {
      mat = new MeshBasicMaterial({
        color: LUDO_COLORS_ACTIVE[color],
        transparent: true,
        opacity: 0.8,
        blending: AdditiveBlending,
        depthWrite: false,
      });
      this.glowMats.set(color, mat);
      this.owned.push(mat);
    }
    return mat;
  }

  private accentGlow(accent: string): Material {
    const key = `glow:${accent}`;
    let mat = this.accentMats.get(key);
    if (!mat) {
      mat = new MeshBasicMaterial({
        color: accent,
        transparent: true,
        opacity: 0.85,
        blending: AdditiveBlending,
        depthWrite: false,
      });
      this.accentMats.set(key, mat);
      this.owned.push(mat);
    }
    return mat;
  }

  private accentSolid(accent: string): Material {
    const key = `solid:${accent}`;
    let mat = this.accentMats.get(key);
    if (!mat) {
      // L'émissif reste sur une petite surface : la forme se lit sans éblouir.
      mat = new MeshStandardMaterial({
        color: accent,
        emissive: new Color(accent),
        emissiveIntensity: 0.7,
        roughness: 0.35,
        metalness: 0.4,
      });
      this.accentMats.set(key, mat);
      this.owned.push(mat);
    }
    return mat;
  }

  private form(style: HunterStyle): Group {
    const group = new Group();
    group.position.y = 0.6;
    group.scale.setScalar(2.1);
    const mat = this.accentSolid(style.accent);
    const geos = this.formGeometries(style.form);
    if (style.form === 'ailes') {
      const [wing] = geos;
      if (wing) {
        for (const side of [-1, 1]) {
          const m = new Mesh(wing, mat);
          m.position.set(side * 0.24, 0.02, 0);
          m.rotation.z = side * 0.5;
          group.add(m);
        }
      }
    } else {
      for (const g of geos) group.add(new Mesh(g, mat));
    }
    return group;
  }

  private formGeometries(form: HunterStyle['form']): BufferGeometry[] {
    let geos = this.formGeos.get(form);
    if (geos) return geos;
    geos = [buildForm(form)];
    this.formGeos.set(form, geos);
    this.owned.push(...geos);
    return geos;
  }

  private badgeMat(rank: number): SpriteMaterial {
    let mat = this.badgeMats.get(rank);
    if (!mat) {
      const canvas = document.createElement('canvas');
      drawRankBadge(canvas, rank);
      const tex = new CanvasTexture(canvas);
      tex.colorSpace = SRGBColorSpace;
      mat = new SpriteMaterial({ map: tex, depthTest: false });
      this.badgeMats.set(rank, mat);
      this.owned.push(tex, mat);
    }
    return mat;
  }
}

/** Géométrie d'une forme évoluée (une seule par forme, un appel de dessin). */
export function buildForm(form: HunterStyle['form']): BufferGeometry {
  switch (form) {
    case 'couronne': {
      // Cylindre ouvert dont le bord haut est dentelé : cinq pointes.
      const g = new CylinderGeometry(0.17, 0.15, 0.1, 10, 1, true);
      const pos = g.attributes['position'];
      if (pos) {
        for (let i = 0; i < pos.count; i++) {
          if (pos.getY(i) > 0) {
            const a = Math.atan2(pos.getZ(i), pos.getX(i));
            const spike = Math.round(((a + Math.PI) / (2 * Math.PI)) * 10) % 2 === 0;
            pos.setY(i, spike ? 0.13 : 0.05);
          }
        }
        pos.needsUpdate = true;
      }
      g.translate(0, 0.05, 0);
      g.computeVertexNormals();
      return g;
    }
    case 'etoile': {
      const shape = new Shape();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? 0.17 : 0.07;
        const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
        if (i === 0) shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      shape.closePath();
      const g = new ExtrudeGeometry(shape, { depth: 0.04, bevelEnabled: false });
      g.translate(0, 0.2, -0.02);
      return g;
    }
    case 'flamme':
      // Goutte qui s'effile vers le haut.
      return new LatheGeometry(
        [
          [0, 0],
          [0.09, 0.04],
          [0.12, 0.1],
          [0.1, 0.18],
          [0.05, 0.28],
          [0, 0.36],
        ].map(([r, y]) => new Vector2(r, y)),
        14,
      );
    case 'ailes':
      return new SphereGeometry(0.16, 12, 8).scale(1, 0.45, 0.18);
  }
}

/** Pastille de rang : chiffre et encoches (jamais la couleur seule), sur fond sombre. */
export function drawRankBadge(canvas: HTMLCanvasElement, rank: number): void {
  const size = 96;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = 'rgba(18, 20, 28, 0.92)';
  ctx.strokeStyle = '#ffd24a';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 44px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(rank), size / 2, size / 2 - 8);
  // Encoches sous le chiffre : une par rang.
  const n = Math.min(HUNTER_MAX_RANK, rank);
  const w = 12;
  const gap = 6;
  const total = n * w + (n - 1) * gap;
  for (let i = 0; i < n; i++) {
    ctx.fillRect(size / 2 - total / 2 + i * (w + gap), size / 2 + 20, w, 8);
  }
}

import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  NormalBlending,
  Points,
  PointsMaterial,
  RingGeometry,
  type Scene,
  type Texture,
  Vector3,
} from 'three';
import type { ParticleStyle } from '../cosmetics/store';
import { impact, pulse } from './motion';
import { isMobileDevice } from './renderer';
import type { TweenRunner } from './tween';

/**
 * Effets (phase 3, G7 ; pool et priorités au Lot 4) : aura de prise, traînée, finisher, et les
 * moments forts du jeu (éclats, flash, feu d'artifice). Des nuages de points (un appel de dessin
 * par effet : les particules d'un effet sont dessinées d'un coup par le GPU), plus un anneau au sol
 * pour les gerbes, animés par les interpolations de la scène.
 *
 * Lisibilité : des disques doux à cerne foncé (lisibles sur clair comme sur foncé), SIZE_SCALE
 * fois plus grands que la taille du catalogue, et un anneau au sol qui s'étend.
 *
 * Garde-fous de performance (budget : 30 FPS sur mobile d'entrée de gamme) :
 * - pool réutilisable : au plus maxSystems emplacements (MAX_SYSTEMS au bureau, MOBILE_MAX_SYSTEMS
 *   sur mobile), créés une fois puis recyclés (aucune géométrie ni matière recréée en partie) ;
 * - priorité : mes effets d'abord, puis ceux des adversaires ; à égalité, finisher > moment >
 *   aura > traînée. Quand tout est pris, un effet plus important remplace le moins important en
 *   cours, sinon il est ignoré (jamais mis en file) ;
 * - niveau de détail mobile : 40 % des particules, jamais plus de MOBILE_MAX_PARTICLES, et moitié
 *   moins encore pour les effets des adversaires (version allégée) ;
 * - durée plafonnée à FX_MAX_MS : rien n'attend la fin d'un effet (la partie continue) ;
 * - « réduire les animations » : aucun effet animé, aucun flash (le skin statique, lui, reste).
 */
export const FX_MAX_MS = 1000;
export const MAX_SYSTEMS = 6;
export const MOBILE_MAX_SYSTEMS = 4;
export const MOBILE_FACTOR = 0.4;
export const MOBILE_MAX_PARTICLES = 60;
/** Effets des adversaires sur mobile : moitié du budget mobile (version allégée). */
export const OTHER_MOBILE_FACTOR = 0.5;
/** Particules au plus par emplacement du pool (le plus gros effet du catalogue en a 160). */
export const POOL_CAPACITY = 200;
/** Taille affichée d'une particule = taille du catalogue × SIZE_SCALE (unités : une case = 1). */
export const SIZE_SCALE = 3.5;

/** Importance d'un effet : le plus important remplace le moins important quand tout est pris. */
export type FxKind = 'trail' | 'aura' | 'moment' | 'finisher';
/** À qui appartient l'effet : les miens passent avant ceux des adversaires. */
export type FxOwner = 'me' | 'other';
const PRIORITY: Record<FxKind, number> = { trail: 0, aura: 1, moment: 2, finisher: 3 };
const score = (kind: FxKind, owner: FxOwner): number => PRIORITY[kind] + (owner === 'me' ? 10 : 0);

/** Nombre de particules réellement dessinées selon l'appareil (et le propriétaire de l'effet). */
export function particleBudget(
  style: ParticleStyle,
  mobile: boolean,
  owner: FxOwner = 'me',
): number {
  const wanted = Math.min(POOL_CAPACITY, Math.max(1, Math.round(style.count)));
  if (!mobile) return wanted;
  const lod = Math.min(MOBILE_MAX_PARTICLES, Math.round(wanted * MOBILE_FACTOR));
  return Math.max(1, owner === 'other' ? Math.round(lod * OTHER_MOBILE_FACTOR) : lod);
}

/** Opacité au fil de l'effet : pleine pendant la première moitié, puis fondu. */
export function fadeOut(k: number): number {
  return k < 0.5 ? 1 : Math.max(0, 1 - (k - 0.5) * 2);
}

/** Compteurs globaux (overlay ?debug=1) : effets en cours, pic, ignorés, particules dessinées. */
export const fxStats = { running: 0, peak: 0, dropped: 0, particles: 0, pooled: 0 };

let sprite: Texture | null | undefined;
/** Disque doux, cœur blanc et cerne gris : teinté par la couleur de l'effet. */
function particleSprite(): Texture | null {
  if (sprite !== undefined) return sprite;
  if (typeof document === 'undefined') return (sprite = null);
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return (sprite = null);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.62, 'rgba(110,110,110,0.85)');
  g.addColorStop(0.78, 'rgba(60,60,60,0.35)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return (sprite = new CanvasTexture(canvas));
}

/** Un emplacement du pool : un nuage de points et un anneau, recyclés d'un effet à l'autre. */
interface FxSlot {
  points: Points;
  ring: Mesh;
  positions: Float32Array;
  dirs: Float32Array;
  /** Effet en cours dans l'emplacement (null : libre). */
  run: FxRun | null;
}

interface FxRun {
  kind: FxKind;
  owner: FxOwner;
  count: number;
  released: boolean;
}

const ringGeometry = (): BufferGeometry => new RingGeometry(0.82, 1, 48).rotateX(-Math.PI / 2);

export class FxLayer {
  private readonly slots: FxSlot[] = [];
  /** Effets ignorés faute de place (mesure, overlay ?debug=1). */
  dropped = 0;
  readonly maxSystems: number;

  constructor(
    private readonly scene: Scene,
    private readonly tweens: TweenRunner,
    private readonly isReduced: () => boolean,
    private readonly mobile: boolean = isMobileDevice(),
  ) {
    this.maxSystems = mobile ? MOBILE_MAX_SYSTEMS : MAX_SYSTEMS;
  }

  get running(): number {
    return this.slots.filter((s) => s.run).length;
  }

  /** Particules dessinées en ce moment. */
  get particles(): number {
    return this.slots.reduce((n, s) => n + (s.run?.count ?? 0), 0);
  }

  /** Emplacements créés (jamais plus que maxSystems). */
  get pooled(): number {
    return this.slots.length;
  }

  /** Genres des effets en cours (tests, diagnostic). */
  get kinds(): FxKind[] {
    return this.slots.flatMap((s) => (s.run ? [s.run.kind] : []));
  }

  /** Propriétaires des effets en cours (tests, diagnostic). */
  get owners(): FxOwner[] {
    return this.slots.flatMap((s) => (s.run ? [s.run.owner] : []));
  }

  /** Gerbe qui s'élève et s'étend, avec un anneau au sol (aura, éclats, feu d'artifice, finisher). */
  burst(
    at: { x: number; y: number; z: number },
    style: ParticleStyle | null,
    kind: 'aura' | 'moment' | 'finisher' = 'aura',
    owner: FxOwner = 'me',
  ): void {
    if (!style || this.isReduced()) return;
    const got = this.acquire(style, kind, owner, true);
    if (!got) return;
    const { slot, run } = got;
    const { points, ring, positions, dirs } = slot;
    const count = run.count;
    const duration = Math.min(
      FX_MAX_MS,
      Math.max(style.durationMs, kind === 'finisher' ? 900 : kind === 'moment' ? 500 : 750),
    );
    const spread = Math.max(0.9, style.spread);
    void this.tweens
      .run(
        duration,
        (k) => {
          if (run.released) return;
          const out = 1 - (1 - k) ** 3; // départ vif, arrivée douce
          const r = spread * out;
          for (let i = 0; i < count; i++) {
            positions[i * 3] = at.x + (dirs[i * 3] ?? 0) * r;
            positions[i * 3 + 1] = at.y + 0.25 + (dirs[i * 3 + 1] ?? 0) * r * 0.9 + k * 0.35;
            positions[i * 3 + 2] = at.z + (dirs[i * 3 + 2] ?? 0) * r;
          }
          (points.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
          (points.material as PointsMaterial).opacity = fadeOut(k);
          const s = 0.25 + spread * 1.05 * out;
          ring.position.set(at.x, 0.03, at.z);
          ring.scale.set(s, s, s);
          (ring.material as MeshBasicMaterial).opacity = 0.85 * (1 - k);
        },
        (t) => t,
      )
      .finally(() => this.release(slot, run));
  }

  /**
   * Flash : un anneau lumineux qui s'ouvre d'un coup et s'éteint (sortie avec un 6, promotion).
   * Aucun en mode réduit (les flashs y sont coupés).
   */
  flash(at: { x: number; z: number }, color: string, owner: FxOwner = 'me', size = 1.4): void {
    if (this.isReduced()) return;
    const style: ParticleStyle = { color, count: 1, size: 0.05, spread: size, durationMs: 380 };
    const got = this.acquire(style, 'moment', owner, true, 0);
    if (!got) return;
    const { slot, run } = got;
    const { ring } = slot;
    const mat = ring.material as MeshBasicMaterial;
    void this.tweens
      .run(
        380,
        (k) => {
          if (run.released) return;
          const s = 0.3 + size * impact(Math.min(1, k * 1.6));
          ring.position.set(at.x, 0.035, at.z);
          ring.scale.set(s, s, s);
          mat.opacity = 0.95 * pulse(Math.min(1, k * 1.25 + 0.2));
        },
        (t) => t,
      )
      .finally(() => this.release(slot, run));
  }

  /** Traînée : des particules semées derrière une pièce qui se déplace, qui s'effacent. */
  trail(
    follow: () => Vector3 | null,
    style: ParticleStyle | null,
    moveMs: number,
    owner: FxOwner = 'me',
  ): void {
    if (!style || this.isReduced()) return;
    const got = this.acquire(style, 'trail', owner, false);
    if (!got) return;
    const { slot, run } = got;
    const { points, positions } = slot;
    const count = run.count;
    const born = new Float32Array(count).fill(-1);
    const duration = Math.min(FX_MAX_MS, Math.max(moveMs + 350, style.durationMs));
    const life = Math.min(0.6, Math.max(0.35, style.durationMs / duration));
    let next = 0;
    void this.tweens
      .run(
        duration,
        (k) => {
          if (run.released) return;
          const p = follow();
          // Sème les particules pendant le déplacement (la première partie de l'effet).
          const target = Math.min(count, Math.floor((k / Math.max(0.01, 1 - life)) * count));
          while (p && next < target) {
            positions[next * 3] = p.x + (Math.random() - 0.5) * 0.25;
            positions[next * 3 + 1] = p.y + 0.2 + Math.random() * 0.25;
            positions[next * 3 + 2] = p.z + (Math.random() - 0.5) * 0.25;
            born[next] = k;
            next++;
          }
          for (let i = 0; i < count; i++) {
            const b = born[i] ?? -1;
            if (b < 0 || k - b > life)
              positions[i * 3 + 1] = -100; // pas née ou éteinte
            else positions[i * 3 + 1] = (positions[i * 3 + 1] ?? 0) + 0.004; // monte doucement
          }
          (points.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
          (points.material as PointsMaterial).opacity = 0.95 * fadeOut(k);
        },
        (t) => t,
      )
      .finally(() => this.release(slot, run));
  }

  /** Retire et libère tout (fin de la vue). */
  dispose(): void {
    for (const slot of this.slots) {
      if (slot.run) this.release(slot, slot.run);
      this.scene.remove(slot.points, slot.ring);
      slot.points.geometry.dispose();
      (slot.points.material as PointsMaterial).dispose();
      slot.ring.geometry.dispose();
      (slot.ring.material as MeshBasicMaterial).dispose();
    }
    fxStats.pooled = Math.max(0, fxStats.pooled - this.slots.length);
    this.slots.length = 0;
  }

  /**
   * Place pour un effet : un emplacement libre (créé au besoin, dans la limite du pool), ou celui
   * de l'effet en cours le moins important s'il l'est moins que celui-ci ; sinon null.
   */
  private acquire(
    style: ParticleStyle,
    kind: FxKind,
    owner: FxOwner,
    withRing: boolean,
    particles?: number,
  ): { slot: FxSlot; run: FxRun } | null {
    let slot = this.slots.find((s) => !s.run) ?? null;
    if (!slot && this.slots.length < this.maxSystems) slot = this.createSlot();
    if (!slot) {
      let victim: FxSlot | null = null;
      for (const s of this.slots) {
        if (!s.run || score(s.run.kind, s.run.owner) >= score(kind, owner)) continue;
        if (
          !victim?.run ||
          score(s.run.kind, s.run.owner) < score(victim.run.kind, victim.run.owner)
        )
          victim = s;
      }
      if (!victim?.run) {
        this.dropped++;
        fxStats.dropped++;
        return null;
      }
      this.release(victim, victim.run);
      slot = victim;
    }
    const count = particles ?? particleBudget(style, this.mobile, owner);
    const { positions, dirs, points, ring } = slot;
    positions.fill(-100, 0, Math.max(1, count) * 3);
    for (let i = 0; i < count; i++) {
      const v = new Vector3(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5)
        .normalize()
        .multiplyScalar(0.5 + Math.random() * 0.5);
      dirs[i * 3] = v.x;
      dirs[i * 3 + 1] = v.y;
      dirs[i * 3 + 2] = v.z;
    }
    points.geometry.setDrawRange(0, count);
    (points.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
    const pm = points.material as PointsMaterial;
    pm.color.set(style.color);
    pm.size = style.size * SIZE_SCALE;
    pm.opacity = 1;
    points.visible = count > 0;
    const rm = ring.material as MeshBasicMaterial;
    rm.color.set(style.color);
    rm.opacity = 0;
    ring.visible = withRing;
    const run: FxRun = { kind, owner, count, released: false };
    slot.run = run;
    fxStats.running++;
    fxStats.peak = Math.max(fxStats.peak, fxStats.running);
    fxStats.particles += count;
    return { slot, run };
  }

  private createSlot(): FxSlot {
    const positions = new Float32Array(POOL_CAPACITY * 3).fill(-100);
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    const map = particleSprite();
    const material = new PointsMaterial({
      color: new Color('#ffffff'),
      size: 0.1,
      ...(map ? { map, alphaTest: 0.02 } : {}),
      transparent: true,
      opacity: 1,
      depthWrite: false,
      blending: NormalBlending,
    });
    const points = new Points(geometry, material);
    points.frustumCulled = false;
    points.renderOrder = 3;
    points.visible = false;
    const ring = new Mesh(
      ringGeometry(),
      new MeshBasicMaterial({
        color: new Color('#ffffff'),
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: DoubleSide,
      }),
    );
    ring.renderOrder = 2;
    ring.visible = false;
    this.scene.add(points, ring);
    const slot: FxSlot = {
      points,
      ring,
      positions,
      dirs: new Float32Array(POOL_CAPACITY * 3),
      run: null,
    };
    this.slots.push(slot);
    fxStats.pooled++;
    return slot;
  }

  private release(slot: FxSlot, run: FxRun): void {
    if (run.released) return;
    run.released = true;
    if (slot.run === run) {
      slot.run = null;
      slot.points.visible = false;
      slot.ring.visible = false;
    }
    fxStats.running = Math.max(0, fxStats.running - 1);
    fxStats.particles = Math.max(0, fxStats.particles - run.count);
  }
}

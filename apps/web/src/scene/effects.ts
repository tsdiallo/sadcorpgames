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
import { isMobileDevice } from './renderer';
import type { TweenRunner } from './tween';

/**
 * Effets cosmétiques (phase 3, G7) : aura de prise, traînée, finisher. Des nuages de points (un
 * appel de dessin par effet), plus un anneau au sol pour les gerbes, animés par les interpolations
 * de la scène.
 *
 * Lisibilité (correctif) : les particules étaient de petits carrés de 7 à 12 % d'une case, en
 * mélange additif, donc quasi invisibles sur une case claire. Elles sont maintenant des disques
 * doux à cerne foncé (lisibles sur clair comme sur foncé), SIZE_SCALE fois plus grands, et chaque
 * gerbe trace un anneau au sol qui s'étend : la prise se voit même sur un petit écran.
 *
 * Garde-fous de performance (budget : 30 FPS sur mobile d'entrée de gamme) :
 * - au plus MAX_SYSTEMS effets simultanés ; au-delà, un effet plus important (finisher > aura >
 *   traînée) remplace le moins important en cours, sinon il est ignoré (jamais mis en file) : un
 *   finisher n'est plus perdu derrière la traînée et l'aura du coup qui mate ;
 * - niveau de détail mobile : 40 % des particules, jamais plus de MOBILE_MAX_PARTICLES ;
 * - durée plafonnée à FX_MAX_MS : rien n'attend la fin d'un effet (la partie continue) ;
 * - « réduire les animations » : aucun effet animé (le skin statique, lui, reste).
 */
export const FX_MAX_MS = 1000;
export const MAX_SYSTEMS = 4;
export const MOBILE_FACTOR = 0.4;
export const MOBILE_MAX_PARTICLES = 60;
/** Taille affichée d'une particule = taille du catalogue × SIZE_SCALE (unités : une case = 1). */
export const SIZE_SCALE = 3.5;

/** Importance d'un effet : le plus important remplace le moins important quand tout est pris. */
export type FxKind = 'trail' | 'aura' | 'finisher';
const PRIORITY: Record<FxKind, number> = { trail: 0, aura: 1, finisher: 2 };

/** Nombre de particules réellement dessinées selon l'appareil. */
export function particleBudget(style: ParticleStyle, mobile: boolean): number {
  if (!mobile) return Math.max(1, Math.round(style.count));
  return Math.max(1, Math.min(MOBILE_MAX_PARTICLES, Math.round(style.count * MOBILE_FACTOR)));
}

/** Opacité au fil de l'effet : pleine pendant la première moitié, puis fondu. */
export function fadeOut(k: number): number {
  return k < 0.5 ? 1 : Math.max(0, 1 - (k - 0.5) * 2);
}

/** Compteurs globaux (overlay ?debug=1) : effets en cours, pic, ignorés, particules dessinées. */
export const fxStats = { running: 0, peak: 0, dropped: 0, particles: 0 };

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

interface FxSystem {
  kind: FxKind;
  points: Points;
  ring: Mesh | null;
  positions: Float32Array;
  dirs: Float32Array;
  count: number;
  released: boolean;
}

export class FxLayer {
  private readonly systems: FxSystem[] = [];
  /** Effets ignorés faute de place (mesure, overlay ?debug=1). */
  dropped = 0;

  constructor(
    private readonly scene: Scene,
    private readonly tweens: TweenRunner,
    private readonly isReduced: () => boolean,
    private readonly mobile: boolean = isMobileDevice(),
  ) {}

  get running(): number {
    return this.systems.length;
  }

  /** Genres des effets en cours (tests, diagnostic). */
  get kinds(): FxKind[] {
    return this.systems.map((s) => s.kind);
  }

  /** Gerbe qui s'élève et s'étend, avec un anneau au sol (aura de prise, finisher). */
  burst(
    at: { x: number; y: number; z: number },
    style: ParticleStyle | null,
    kind: 'aura' | 'finisher' = 'aura',
  ): void {
    if (!style || this.isReduced()) return;
    const sys = this.acquire(style, kind, true);
    if (!sys) return;
    const { points, ring, positions, dirs, count } = sys;
    const duration = Math.min(
      FX_MAX_MS,
      Math.max(style.durationMs, kind === 'finisher' ? 900 : 750),
    );
    const spread = Math.max(0.9, style.spread);
    void this.tweens
      .run(
        duration,
        (k) => {
          if (sys.released) return;
          const out = 1 - (1 - k) ** 3; // départ vif, arrivée douce
          const r = spread * out;
          for (let i = 0; i < count; i++) {
            positions[i * 3] = at.x + (dirs[i * 3] ?? 0) * r;
            positions[i * 3 + 1] = at.y + 0.25 + (dirs[i * 3 + 1] ?? 0) * r * 0.9 + k * 0.35;
            positions[i * 3 + 2] = at.z + (dirs[i * 3 + 2] ?? 0) * r;
          }
          (points.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
          (points.material as PointsMaterial).opacity = fadeOut(k);
          if (ring) {
            const s = 0.25 + spread * 1.05 * out;
            ring.position.set(at.x, 0.03, at.z);
            ring.scale.set(s, s, s);
            (ring.material as MeshBasicMaterial).opacity = 0.85 * (1 - k);
          }
        },
        (t) => t,
      )
      .finally(() => this.release(sys));
  }

  /** Traînée : des particules semées derrière une pièce qui se déplace, qui s'effacent. */
  trail(follow: () => Vector3 | null, style: ParticleStyle | null, moveMs: number): void {
    if (!style || this.isReduced()) return;
    const sys = this.acquire(style, 'trail', false);
    if (!sys) return;
    const { points, positions, count } = sys;
    const born = new Float32Array(count).fill(-1);
    const duration = Math.min(FX_MAX_MS, Math.max(moveMs + 350, style.durationMs));
    const life = Math.min(0.6, Math.max(0.35, style.durationMs / duration));
    let next = 0;
    void this.tweens
      .run(
        duration,
        (k) => {
          if (sys.released) return;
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
      .finally(() => this.release(sys));
  }

  /** Place pour un effet : libre, ou prise au moins important en cours ; sinon null. */
  private acquire(style: ParticleStyle, kind: FxKind, withRing: boolean): FxSystem | null {
    if (this.systems.length >= MAX_SYSTEMS) {
      let victim: FxSystem | null = null;
      for (const s of this.systems) {
        if (
          PRIORITY[s.kind] < PRIORITY[kind] &&
          (!victim || PRIORITY[s.kind] < PRIORITY[victim.kind])
        )
          victim = s;
      }
      if (!victim) {
        this.dropped++;
        fxStats.dropped++;
        return null;
      }
      this.release(victim);
    }
    const count = particleBudget(style, this.mobile);
    const positions = new Float32Array(count * 3).fill(-100);
    const dirs = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const v = new Vector3(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5)
        .normalize()
        .multiplyScalar(0.5 + Math.random() * 0.5);
      dirs[i * 3] = v.x;
      dirs[i * 3 + 1] = v.y;
      dirs[i * 3 + 2] = v.z;
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    const map = particleSprite();
    const material = new PointsMaterial({
      color: new Color(style.color),
      size: style.size * SIZE_SCALE,
      ...(map ? { map, alphaTest: 0.02 } : {}),
      transparent: true,
      opacity: 1,
      depthWrite: false,
      blending: NormalBlending,
    });
    const points = new Points(geometry, material);
    points.frustumCulled = false;
    points.renderOrder = 3;
    this.scene.add(points);
    let ring: Mesh | null = null;
    if (withRing) {
      ring = new Mesh(
        new RingGeometry(0.82, 1, 48).rotateX(-Math.PI / 2),
        new MeshBasicMaterial({
          color: new Color(style.color),
          transparent: true,
          opacity: 0,
          depthWrite: false,
          side: DoubleSide,
        }),
      );
      ring.renderOrder = 2;
      this.scene.add(ring);
    }
    const sys: FxSystem = { kind, points, ring, positions, dirs, count, released: false };
    this.systems.push(sys);
    fxStats.running++;
    fxStats.peak = Math.max(fxStats.peak, fxStats.running);
    fxStats.particles += count;
    return sys;
  }

  private release(sys: FxSystem): void {
    if (sys.released) return;
    sys.released = true;
    const i = this.systems.indexOf(sys);
    if (i >= 0) this.systems.splice(i, 1);
    this.scene.remove(sys.points);
    sys.points.geometry.dispose();
    (sys.points.material as PointsMaterial).dispose();
    if (sys.ring) {
      this.scene.remove(sys.ring);
      sys.ring.geometry.dispose();
      (sys.ring.material as MeshBasicMaterial).dispose();
    }
    fxStats.running = Math.max(0, fxStats.running - 1);
    fxStats.particles = Math.max(0, fxStats.particles - sys.count);
  }
}

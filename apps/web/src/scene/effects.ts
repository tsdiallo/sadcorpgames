import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Points,
  PointsMaterial,
  type Scene,
  Vector3,
} from 'three';
import type { ParticleStyle } from '../cosmetics/store';
import { isMobileDevice } from './renderer';
import type { TweenRunner } from './tween';

/**
 * Effets cosmétiques (phase 3, G7) : aura de prise, traînée, finisher. Des nuages de points
 * légers (un seul appel de dessin par effet), animés par les interpolations de la scène.
 *
 * Garde-fous de performance (budget v2 : 30 FPS sur mobile d'entrée de gamme) :
 * - plafond de MAX_SYSTEMS effets simultanés (par exemple une aura + une traînée) : au-delà,
 *   l'effet est ignoré, jamais mis en file ;
 * - niveau de détail mobile : 40 % des particules, et jamais plus de MOBILE_MAX_PARTICLES (un
 *   légendaire est ramené au niveau d'un épique) ;
 * - durée plafonnée à FX_MAX_MS (700 ms, la plus longue animation de la v2 hors lancer de dé) :
 *   un finisher ne retarde jamais le tour (il ne bloque rien, la partie continue) ;
 * - « réduire les animations » : aucun effet animé (le skin statique, lui, reste).
 */
export const FX_MAX_MS = 700;
export const MAX_SYSTEMS = 2;
export const MOBILE_FACTOR = 0.4;
export const MOBILE_MAX_PARTICLES = 60;

/** Nombre de particules réellement dessinées selon l'appareil. */
export function particleBudget(style: ParticleStyle, mobile: boolean): number {
  if (!mobile) return Math.max(1, Math.round(style.count));
  return Math.max(1, Math.min(MOBILE_MAX_PARTICLES, Math.round(style.count * MOBILE_FACTOR)));
}

/** Compteurs globaux (overlay ?debug=1) : effets en cours, pic, ignorés, particules dessinées. */
export const fxStats = { running: 0, peak: 0, dropped: 0, particles: 0 };

export class FxLayer {
  private active = 0;
  /** Effets ignorés faute de place (mesure, overlay ?debug=1). */
  dropped = 0;

  constructor(
    private readonly scene: Scene,
    private readonly tweens: TweenRunner,
    private readonly isReduced: () => boolean,
    private readonly mobile: boolean = isMobileDevice(),
  ) {}

  get running(): number {
    return this.active;
  }

  /** Gerbe sphérique qui s'étend et s'efface (aura de prise, finisher). */
  burst(at: { x: number; y: number; z: number }, style: ParticleStyle | null): void {
    if (!style || this.isReduced()) return;
    const sys = this.acquire(style);
    if (!sys) return;
    const { points, positions, dirs, count } = sys;
    const duration = Math.min(FX_MAX_MS, style.durationMs);
    void this.tweens
      .run(duration, (k) => {
        const r = style.spread * (1 - (1 - k) ** 2);
        for (let i = 0; i < count; i++) {
          positions[i * 3] = at.x + (dirs[i * 3] ?? 0) * r;
          positions[i * 3 + 1] = at.y + 0.3 + (dirs[i * 3 + 1] ?? 0) * r * 0.8 + k * 0.2;
          positions[i * 3 + 2] = at.z + (dirs[i * 3 + 2] ?? 0) * r;
        }
        (points.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
        (points.material as PointsMaterial).opacity = 1 - k;
      })
      .finally(() => this.release(points));
  }

  /** Traînée : des particules semées derrière une pièce qui se déplace, qui s'effacent. */
  trail(follow: () => Vector3 | null, style: ParticleStyle | null, moveMs: number): void {
    if (!style || this.isReduced()) return;
    const sys = this.acquire(style);
    if (!sys) return;
    const { points, positions, count } = sys;
    const born = new Float32Array(count).fill(-1);
    const duration = Math.min(FX_MAX_MS, Math.max(moveMs, style.durationMs));
    const life = Math.min(0.5, style.durationMs / duration);
    let next = 0;
    void this.tweens
      .run(duration, (k) => {
        const p = follow();
        // Sème les particules pendant le déplacement (la première partie de l'effet).
        const target = Math.min(count, Math.floor((k / Math.max(0.01, 1 - life)) * count));
        while (p && next < target) {
          positions[next * 3] = p.x + (Math.random() - 0.5) * 0.15;
          positions[next * 3 + 1] = p.y + 0.15 + Math.random() * 0.15;
          positions[next * 3 + 2] = p.z + (Math.random() - 0.5) * 0.15;
          born[next] = k;
          next++;
        }
        for (let i = 0; i < count; i++) {
          const b = born[i] ?? -1;
          if (b < 0)
            positions[i * 3 + 1] = -100; // pas encore née : hors champ
          else if (k - b > life) positions[i * 3 + 1] = -100; // éteinte
        }
        (points.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
        (points.material as PointsMaterial).opacity = 0.9;
      })
      .finally(() => this.release(points));
  }

  private acquire(style: ParticleStyle) {
    if (this.active >= MAX_SYSTEMS) {
      this.dropped++;
      fxStats.dropped++;
      return null;
    }
    this.active++;
    const count = particleBudget(style, this.mobile);
    fxStats.running++;
    fxStats.peak = Math.max(fxStats.peak, fxStats.running);
    fxStats.particles += count;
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
    const material = new PointsMaterial({
      color: new Color(style.color),
      size: style.size,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    const points = new Points(geometry, material);
    points.frustumCulled = false;
    points.renderOrder = 3;
    this.scene.add(points);
    return { points, positions, dirs, count };
  }

  private release(points: Points): void {
    this.scene.remove(points);
    fxStats.running = Math.max(0, fxStats.running - 1);
    fxStats.particles = Math.max(
      0,
      fxStats.particles - (points.geometry.getAttribute('position')?.count ?? 0),
    );
    points.geometry.dispose();
    (points.material as PointsMaterial).dispose();
    this.active = Math.max(0, this.active - 1);
  }
}

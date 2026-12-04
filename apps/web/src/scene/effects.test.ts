import { describe, expect, it } from 'vitest';
import { Scene } from 'three';
import {
  FX_MAX_MS,
  FxLayer,
  MAX_SYSTEMS,
  MOBILE_MAX_PARTICLES,
  MOBILE_MAX_SYSTEMS,
  fadeOut,
  particleBudget,
} from './effects';
import { TweenRunner } from './tween';

/** Garde-fous de performance des effets cosmétiques (G7). */
describe('effets cosmétiques : niveau de détail et plafonds', () => {
  const legendary = { color: '#fff', count: 180, size: 0.1, spread: 1, durationMs: 650 };

  it('bureau : toutes les particules', () => {
    expect(particleBudget(legendary, false)).toBe(180);
  });

  it('mobile : 40 % et jamais plus que le plafond mobile', () => {
    expect(particleBudget(legendary, true)).toBe(MOBILE_MAX_PARTICLES);
    expect(particleBudget({ ...legendary, count: 50 }, true)).toBe(20);
    expect(particleBudget({ ...legendary, count: 1 }, true)).toBe(1);
  });

  it('plafonds : chaque effet dure moins de 1,5 s ; six effets à la fois au plus (quatre sur mobile)', () => {
    expect(FX_MAX_MS).toBeLessThan(1500);
    expect(MAX_SYSTEMS).toBe(6);
    expect(MOBILE_MAX_SYSTEMS).toBe(4);
  });

  it('mobile : les effets des adversaires sont allégés de moitié', () => {
    expect(particleBudget(legendary, true, 'other')).toBe(MOBILE_MAX_PARTICLES / 2);
    expect(particleBudget(legendary, false, 'other')).toBe(180);
  });

  it('fondu : pleine opacité sur la première moitié, puis jusqu’à zéro', () => {
    expect(fadeOut(0.2)).toBe(1);
    expect(fadeOut(0.75)).toBeCloseTo(0.5);
    expect(fadeOut(1)).toBe(0);
  });
});

describe('effets : priorité quand tout est pris', () => {
  const style = { color: '#ffd700', count: 30, size: 0.1, spread: 1, durationMs: 600 };
  const layer = () => {
    const scene = new Scene();
    const fx = new FxLayer(scene, new TweenRunner(), () => false, false);
    return { scene, fx };
  };
  const follow = () => null;

  it('le finisher du coup qui mate n’est jamais perdu derrière traînées et auras', () => {
    const { fx } = layer();
    fx.trail(follow, style, 300);
    fx.trail(follow, style, 300);
    for (let i = 2; i < MAX_SYSTEMS; i++) fx.burst({ x: i, y: 0, z: 0 }, style);
    expect(fx.running).toBe(MAX_SYSTEMS);
    fx.burst({ x: 0, y: 0, z: 0 }, style, 'finisher');
    expect(fx.kinds).toContain('finisher');
    expect(fx.kinds.filter((k) => k === 'trail')).toHaveLength(1); // une traînée remplacée
    expect(fx.running).toBe(MAX_SYSTEMS);
  });

  it('une aura remplace une traînée ; sans moins important en cours, l’effet est ignoré', () => {
    const { fx } = layer();
    for (let i = 0; i < MAX_SYSTEMS; i++) fx.burst({ x: i, y: 0, z: 0 }, style);
    fx.burst({ x: 0, y: 0, z: 0 }, style);
    expect(fx.dropped).toBe(1);
    const other = layer().fx;
    for (let i = 0; i < MAX_SYSTEMS; i++) other.trail(follow, style, 300);
    other.burst({ x: 0, y: 0, z: 0 }, style);
    expect(other.kinds).toContain('aura');
    expect(other.dropped).toBe(0);
  });

  it('effet remplacé : masqué tout de suite, son emplacement recyclé (rien n’est recréé)', () => {
    const { scene, fx } = layer();
    for (let i = 0; i < MAX_SYSTEMS; i++) fx.trail(follow, style, 300);
    const visible = () => scene.children.filter((c) => c.visible).length;
    const objects = scene.children.length;
    const before = visible();
    fx.burst({ x: 0, y: 0, z: 0 }, style, 'finisher');
    // une traînée (nuage) masquée, un finisher (nuage + anneau) affiché dans le même emplacement
    expect(visible()).toBe(before + 1);
    expect(scene.children.length).toBe(objects);
    expect(fx.pooled).toBe(MAX_SYSTEMS);
  });

  it('animations réduites : aucun effet', () => {
    const fx = new FxLayer(new Scene(), new TweenRunner(), () => true, false);
    fx.burst({ x: 0, y: 0, z: 0 }, style, 'finisher');
    fx.trail(follow, style, 300);
    expect(fx.running).toBe(0);
  });
});

describe('effets : pool, mes effets d’abord, pire cas', () => {
  const legendary = { color: '#ffd700', count: 160, size: 0.12, spread: 1.4, durationMs: 900 };
  const at = { x: 0, y: 0, z: 0 };

  it('pool : un effet terminé libère son emplacement, réutilisé ensuite', async () => {
    let now = 0;
    const tweens = new TweenRunner(() => now);
    const fx = new FxLayer(new Scene(), tweens, () => false, false);
    fx.burst(at, legendary);
    expect(fx.pooled).toBe(1);
    now = 2000;
    tweens.update(now);
    await Promise.resolve();
    await Promise.resolve();
    expect(fx.running).toBe(0);
    fx.burst(at, legendary, 'finisher');
    expect(fx.pooled).toBe(1);
  });

  it('les effets des adversaires ne prennent jamais la place des miens', () => {
    const fx = new FxLayer(new Scene(), new TweenRunner(), () => false, false);
    for (let i = 0; i < MAX_SYSTEMS; i++) fx.trail(() => null, legendary, 300, 'me');
    fx.burst(at, legendary, 'finisher', 'other');
    expect(fx.owners).not.toContain('other');
    expect(fx.dropped).toBe(1);
    // Mes effets, eux, prennent la place de ceux des adversaires.
    const other = new FxLayer(new Scene(), new TweenRunner(), () => false, false);
    for (let i = 0; i < MAX_SYSTEMS; i++) other.burst(at, legendary, 'finisher', 'other');
    other.trail(() => null, legendary, 300, 'me');
    expect(other.owners).toContain('me');
  });

  it('pire cas : 4 joueurs en Légendaire, une prise pendant une évolution — plafonds tenus', () => {
    for (const mobile of [false, true]) {
      const fx = new FxLayer(new Scene(), new TweenRunner(), () => false, mobile);
      // Chaque joueur : traînée, aura de prise, éclats de rang perdu, feu d'artifice, finisher.
      for (const owner of ['me', 'other', 'other', 'other'] as const) {
        fx.trail(() => null, legendary, 600, owner);
        fx.burst(at, legendary, 'aura', owner);
        fx.burst(at, { ...legendary, count: 130 }, 'finisher', owner);
        fx.burst(at, legendary, 'moment', owner);
        fx.flash(at, '#fff', owner);
        fx.burst(at, legendary, 'finisher', owner);
      }
      expect(fx.running).toBeLessThanOrEqual(fx.maxSystems);
      expect(fx.pooled).toBeLessThanOrEqual(fx.maxSystems);
      const cap = mobile ? MOBILE_MAX_PARTICLES : 200;
      expect(fx.particles).toBeLessThanOrEqual(fx.maxSystems * cap);
      // Mes deux finishers sont toujours là.
      expect(fx.owners.filter((o) => o === 'me').length).toBeGreaterThanOrEqual(2);
    }
  });
});

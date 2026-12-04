import { describe, expect, it } from 'vitest';
import { Scene } from 'three';
import {
  FX_MAX_MS,
  FxLayer,
  MAX_SYSTEMS,
  MOBILE_MAX_PARTICLES,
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

  it('plafonds : chaque effet dure moins de 1,5 s ; quatre effets à la fois au plus', () => {
    expect(FX_MAX_MS).toBeLessThan(1500);
    expect(MAX_SYSTEMS).toBe(4);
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
    fx.burst({ x: 0, y: 0, z: 0 }, style);
    fx.burst({ x: 1, y: 0, z: 0 }, style);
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

  it('effet remplacé : retiré de la scène tout de suite (rien ne reste affiché)', () => {
    const { scene, fx } = layer();
    for (let i = 0; i < MAX_SYSTEMS; i++) fx.trail(follow, style, 300);
    const before = scene.children.length;
    fx.burst({ x: 0, y: 0, z: 0 }, style, 'finisher');
    // une traînée (1 objet) retirée, un finisher (nuage + anneau) ajouté
    expect(scene.children.length).toBe(before + 1);
  });

  it('animations réduites : aucun effet', () => {
    const fx = new FxLayer(new Scene(), new TweenRunner(), () => true, false);
    fx.burst({ x: 0, y: 0, z: 0 }, style, 'finisher');
    fx.trail(follow, style, 300);
    expect(fx.running).toBe(0);
  });
});

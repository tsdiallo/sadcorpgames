import { SOFT } from '../scene/soft-light';
import type { PointsMaterial } from 'three';
import {
  Box3,
  BoxGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  SRGBColorSpace,
  Scene,
  Sphere,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type BufferGeometry,
  type Material,
  type Object3D,
  type Texture,
} from 'three';
import type { LudoColor } from '@jeux/ludo-core';
import { BORDER, BOARD_EXTENT, createBoardTexture, drawBoard } from '../chess/board';
import { createPieceGeometries } from '../chess/pieces';
import { LUDO_COLORS, drawDieFace, drawLudoBoard, drawTokenLabel } from '../ludo/board-texture';
import { GRID } from '../ludo/layout';
import {
  BOARD_EXTENT as LUDO_EXTENT,
  DIE_FACES,
  DIE_SIZE,
  createTokenBodyGeometry,
  createTokenLabelGeometry,
  dieQuaternion,
} from '../ludo/view3d';
import { FxLayer } from '../scene/effects';
import { getRenderer } from '../scene/renderer';
import { boardMaterial } from '../scene/board-motif';
import { cloneSkinMaterial, hasVeins, setVeins } from '../scene/skin-grain';
import { skinMaterial } from '../scene/skin-material';
import { TweenRunner } from '../scene/tween';
import type { BoardMotif, CatalogItem, Style } from './store';

/**
 * Vignettes de la boutique générées depuis le modèle 3D (Lot 1.4) : les mêmes pièces, pions, dé,
 * plateaux et effets que dans la partie, rendus une fois hors écran (cible de rendu du renderer
 * partagé : le canvas affiché n'est jamais touché), puis gardés en cache par objet ET par
 * apparence. Sans WebGL, la boutique garde son aperçu dessiné en CSS.
 */

/** Taille de la vignette (2× la case de 84 px de haut, au format de la carte). */
export const THUMB_W = 480;
export const THUMB_H = 168;
const CACHE_KEY = 'boardgames:v1:cosmetics-thumbs';
/** Plafond du cache local (les vignettes se régénèrent sinon à chaque visite). */
const CACHE_MAX_CHARS = 1_500_000;
/** Version du rendu : l'augmenter régénère toutes les vignettes (cadrage, lumière…). */
const RENDER_VERSION = 6;
/** Particules un peu plus grosses qu'en partie : la vignette est petite. */
const PARTICLE_BOOST = 1.6;

type Slot = CatalogItem['slot'];

/** Emplacements qui ont une vignette 3D (sons, cadres et voix gardent leur aperçu CSS). */
export function hasThumbnail(slot: Slot): boolean {
  return slot !== 'sounds' && slot !== 'frame' && slot !== 'voice';
}

/** Clé de cache : change dès que l'apparence de l'objet change (pas seulement son identifiant). */
export function thumbKey(item: Pick<CatalogItem, 'id' | 'style'>): string {
  const text = `${RENDER_VERSION}|${JSON.stringify(item.style)}`;
  let hash = 2166136261; // FNV-1a 32 bits
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `v${RENDER_VERSION}:${item.id}:${(hash >>> 0).toString(36)}`;
}

/**
 * Pixels lus dans la cible de rendu (de bas en haut, alpha prémultiplié) → ImageData (de haut en
 * bas, alpha droit).
 */
export function toImageRows(src: Uint8Array, w: number, h: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(new ArrayBuffer(w * h * 4));
  for (let y = 0; y < h; y++) {
    const from = (h - 1 - y) * w * 4;
    const to = y * w * 4;
    for (let x = 0; x < w * 4; x += 4) {
      const a = src[from + x + 3] ?? 0;
      out[to + x + 3] = a;
      if (a === 0) continue;
      const k = 255 / a;
      out[to + x] = (src[from + x] ?? 0) * k;
      out[to + x + 1] = (src[from + x + 1] ?? 0) * k;
      out[to + x + 2] = (src[from + x + 2] ?? 0) * k;
    }
  }
  return out;
}

// --- Cache ---------------------------------------------------------------------------------------

const memory = new Map<string, string>();
let loaded = false;

function readCache(): void {
  if (loaded) return;
  loaded = true;
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    const data = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    for (const [k, v] of Object.entries(data)) {
      // Anciennes versions du rendu : ignorées (et effacées à la prochaine écriture).
      if (
        k.startsWith(`v${RENDER_VERSION}:`) &&
        typeof v === 'string' &&
        v.startsWith('data:image/')
      )
        memory.set(k, v);
    }
  } catch {
    // cache illisible : on régénère
  }
}

function writeCache(): void {
  try {
    const data: Record<string, string> = {};
    let size = 0;
    for (const [k, v] of memory) {
      if (size + v.length > CACHE_MAX_CHARS) break;
      data[k] = v;
      size += v.length;
    }
    localStorage.setItem(CACHE_KEY, JSON.stringify(data));
  } catch {
    // stockage plein ou refusé : le cache reste en mémoire pour la session
  }
}

/** Vignette déjà prête (null : pas encore générée). */
export function cachedThumbnail(item: Pick<CatalogItem, 'id' | 'style'>): string | null {
  readCache();
  return memory.get(thumbKey(item)) ?? null;
}

// --- File d'attente : une vignette à la fois, entre deux images -------------------------------

let unavailable = false;
let queue: Promise<unknown> = Promise.resolve();
const pending = new Map<string, Promise<string | null>>();

/** Génère (ou rend depuis le cache) la vignette d'un objet ; null si WebGL est indisponible. */
export function thumbnailFor(
  item: Pick<CatalogItem, 'id' | 'slot' | 'style'>,
): Promise<string | null> {
  if (!hasThumbnail(item.slot)) return Promise.resolve(null);
  const cached = cachedThumbnail(item);
  if (cached) return Promise.resolve(cached);
  const key = thumbKey(item);
  const running = pending.get(key);
  if (running) return running;
  const job = queue.then(async () => {
    await nextIdle();
    if (unavailable) return null;
    try {
      const url = renderThumbnail(item.style);
      // Une seule vignette par objet : l'ancienne apparence est oubliée.
      for (const k of memory.keys())
        if (k.startsWith(`v${RENDER_VERSION}:${item.id}:`)) memory.delete(k);
      memory.set(key, url);
      writeCache();
      return url;
    } catch (err) {
      unavailable = true; // pas de WebGL : on n'insiste pas
      console.warn('[vignettes] rendu impossible', err);
      return null;
    } finally {
      pending.delete(key);
    }
  });
  pending.set(key, job);
  queue = job;
  return job;
}

function nextIdle(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(() => resolve(), { timeout: 200 });
    } else {
      setTimeout(resolve, 16);
    }
  });
}

// --- Rendu ---------------------------------------------------------------------------------------

/** Ressources d'une vignette, libérées juste après le rendu. */
class Bag {
  private readonly items: { dispose(): void }[] = [];
  add<T extends BufferGeometry | Material | Texture>(x: T): T {
    this.items.push(x);
    return x;
  }
  dispose(): void {
    for (const x of this.items) x.dispose();
  }
}

function canvasTexture(bag: Bag, draw: (c: HTMLCanvasElement) => void): CanvasTexture {
  const c = document.createElement('canvas');
  draw(c);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return bag.add(t);
}

function lights(scene: Scene): void {
  // Mêmes lumières que la partie d'échecs.
  scene.add(new HemisphereLight(0xfff6e8, 0x1a1c22, SOFT.ambient));
  const key = new DirectionalLight(0xffffff, SOFT.key);
  key.position.set(5, 12, 7);
  const fill = new DirectionalLight(0x9fb4ff, SOFT.fill);
  fill.position.set(-6, 6, -6);
  // Lumière de contour (vignettes seulement) : détache les pièces sombres du fond.
  const rim = new DirectionalLight(0xffffff, SOFT.rim);
  rim.position.set(-2, 5, -8);
  scene.add(key, fill, rim);
}

/**
 * Cadre la caméra sur une boîte vue depuis `from` : on recule ou avance jusqu'à ce que ses huit
 * coins projetés tiennent dans `fit` (fraction de l'écran, > 1 rogne un peu).
 */
function frame(
  camera: PerspectiveCamera,
  box: Box3 | Vector3[],
  from: Vector3,
  fit: { x: number; y: number } = { x: 0.92, y: 0.88 },
): void {
  const corners = Array.isArray(box) ? box : boxCorners(box);
  const bounds = new Box3().setFromPoints(corners);
  const center = bounds.getCenter(new Vector3());
  const dir = from.clone().normalize();
  let dist = bounds.getBoundingSphere(new Sphere()).radius * 3;
  const p = new Vector3();
  for (let i = 0; i < 6; i++) {
    camera.position.copy(center).addScaledVector(dir, dist);
    camera.lookAt(center);
    camera.near = 0.05;
    camera.far = dist * 4;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    let worst = 0;
    for (const c of corners) {
      p.copy(c).project(camera);
      worst = Math.max(worst, Math.abs(p.x) / fit.x, Math.abs(p.y) / fit.y);
    }
    dist *= 0.35 + 0.65 * worst;
  }
}

function boxCorners(box: Box3): Vector3[] {
  const corners: Vector3[] = [];
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) corners.push(new Vector3(x, y, z));
  return corners;
}

/** Plateau posé en losange (remplit mieux une carte large) : ses vrais coins, pour le cadrage. */
function diamond(board: Object3D): Vector3[] {
  const corners = boxCorners(new Box3().setFromObject(board));
  board.rotation.y = Math.PI / 4;
  const up = new Vector3(0, 1, 0);
  return corners.map((c) => c.applyAxisAngle(up, Math.PI / 4));
}

const PIECE_BASE = {
  w: { color: 0xf6efe2, roughness: 0.45, metalness: 0.05 },
  b: { color: 0x26282e, roughness: 0.35, metalness: 0.1 },
} as const;

function chessBoard(
  bag: Bag,
  colors: {
    light: string;
    dark: string;
    frame: string;
    base: string;
    motif?: BoardMotif | undefined;
  } | null,
): Group {
  const group = new Group();
  const tex = bag.add(
    createBoardTexture(
      (() => {
        const c = document.createElement('canvas');
        drawBoard(c, { showCoordinates: false, viewFrom: 'w', colors });
        return c;
      })(),
    ),
  );
  const top = new Mesh(
    bag.add(new PlaneGeometry(BOARD_EXTENT, BOARD_EXTENT).rotateX(-Math.PI / 2)),
    bag.add(
      boardMaterial(tex, 0.7, colors?.motif, 'chess', { extent: BOARD_EXTENT, border: BORDER }),
    ),
  );
  const base = new Mesh(
    bag.add(new BoxGeometry(BOARD_EXTENT, 0.35, BOARD_EXTENT).translate(0, -0.195, 0)),
    bag.add(new MeshStandardMaterial({ color: colors?.base ?? 0x2e2119, roughness: 0.8 })),
  );
  group.add(base, top);
  return group;
}

/** Construit la scène d'une vignette ; rend la boîte à cadrer et la direction de vue. */
function build(
  style: Style,
  scene: Scene,
  bag: Bag,
): { box: Box3 | Vector3[]; from: Vector3; fit?: { x: number; y: number } } {
  switch (style.slot) {
    case 'chess-board': {
      const board = chessBoard(bag, style);
      const points = diamond(board);
      scene.add(board);
      return {
        box: points,
        from: new Vector3(0, 0.62, 1),
        fit: { x: 0.98, y: 1.02 },
      };
    }
    case 'chess-set': {
      const geos = createPieceGeometries();
      for (const g of Object.values(geos)) bag.add(g);
      const mats = {
        w: bag.add(skinMaterial(style.white, PIECE_BASE.w.color, PIECE_BASE.w)),
        b: bag.add(skinMaterial(style.black, PIECE_BASE.b.color, PIECE_BASE.b)),
      };
      const row: [keyof typeof geos, 'w' | 'b'][] = [
        ['p', 'b'],
        ['n', 'b'],
        ['q', 'b'],
        ['k', 'w'],
        ['b', 'w'],
        ['p', 'w'],
      ];
      const group = new Group();
      // Kintsugi (Lot 4) : la dame noire montre ses veines d'or, l'effet figé comme une aura.
      const veined = hasVeins(mats.b) ? bag.add(cloneSkinMaterial(mats.b)) : null;
      if (veined) setVeins(veined, 1);
      row.forEach(([type, color], i) => {
        const m = new Mesh(geos[type], type === 'q' && veined ? veined : mats[color]);
        m.position.set((i - (row.length - 1) / 2) * 0.95, 0, color === 'w' ? 0.35 : -0.35);
        if (type === 'n') m.rotation.y = color === 'b' ? Math.PI / 2 : -Math.PI / 2;
        group.add(m);
      });
      scene.add(group);
      return { box: new Box3().setFromObject(group), from: new Vector3(0, 0.45, 1) };
    }
    case 'ludo-board': {
      const tex = canvasTexture(bag, (c) =>
        drawLudoBoard(c, ['red', 'green', 'yellow', 'blue'], null, style.paper),
      );
      const top = new Mesh(
        bag.add(new PlaneGeometry(GRID, GRID).rotateX(-Math.PI / 2)),
        bag.add(boardMaterial(tex, 0.8, style.motif, 'ludo', { extent: GRID }, style.paper)),
      );
      const base = new Mesh(
        bag.add(new BoxGeometry(LUDO_EXTENT, 0.4, LUDO_EXTENT).translate(0, -0.22, 0)),
        bag.add(new MeshStandardMaterial({ color: style.base, roughness: 0.8 })),
      );
      const board = new Group();
      board.add(base, top);
      const points = diamond(board);
      scene.add(board);
      return {
        box: points,
        from: new Vector3(0, 0.62, 1),
        fit: { x: 0.98, y: 1.02 },
      };
    }
    case 'ludo-tokens': {
      const body = bag.add(createTokenBodyGeometry(style.mat));
      const label = bag.add(createTokenLabelGeometry());
      const group = new Group();
      const colors: LudoColor[] = ['red', 'green', 'yellow', 'blue'];
      colors.forEach((c, i) => {
        const mat = bag.add(
          skinMaterial(style.mat, LUDO_COLORS[c], { roughness: 0.45, metalness: 0 }),
        );
        const top = bag.add(
          new MeshBasicMaterial({ map: canvasTexture(bag, (cv) => drawTokenLabel(cv, c, 0)) }),
        );
        const token = new Group();
        token.add(new Mesh(body, mat), new Mesh(label, top));
        token.position.set((i - 1.5) * 0.85, 0, 0);
        group.add(token);
      });
      scene.add(group);
      return { box: new Box3().setFromObject(group), from: new Vector3(0, 0.9, 1) };
    }
    case 'dice': {
      const geo = bag.add(new BoxGeometry(DIE_SIZE, DIE_SIZE, DIE_SIZE));
      const mats = DIE_FACES.map((f) =>
        bag.add(
          new MeshStandardMaterial({
            map: canvasTexture(bag, (c) =>
              drawDieFace(c, f.value, {
                body: style.body,
                pip: style.pip,
                ...(style.edge ? { edge: style.edge } : {}),
                ...(style.glow ? { glow: style.glow } : {}),
              }),
            ),
            roughness: 0.5,
          }),
        ),
      );
      const group = new Group();
      [
        [5, 0.5, -0.55],
        [3, -0.35, 0.55],
      ].forEach(([value, yaw, x]) => {
        const die = new Mesh(geo, mats);
        die.quaternion.copy(dieQuaternion(value ?? 1, yaw ?? 0));
        die.position.set(x ?? 0, DIE_SIZE / 2, 0);
        group.add(die);
      });
      scene.add(group);
      return { box: new Box3().setFromObject(group), from: new Vector3(0, 0.9, 1) };
    }
    case 'aura':
    case 'trail':
    case 'finisher': {
      // Une pièce sur un coin d'échiquier de base, l'effet figé en plein élan.
      const geos = createPieceGeometries();
      for (const g of Object.values(geos)) bag.add(g);
      const mat = bag.add(skinMaterial(null, PIECE_BASE.w.color, PIECE_BASE.w));
      const piece = new Mesh(style.slot === 'finisher' ? geos.k : geos.n, mat);
      piece.rotation.y = -Math.PI / 2;
      scene.add(piece);
      // Horloge figée : l'effet est saisi exactement au même instant à chaque rendu.
      const t0 = 0;
      const tweens = new TweenRunner(() => t0);
      const fx = new FxLayer(scene, tweens, () => false, false);
      if (style.slot === 'trail') {
        const at = new Vector3(-1.4, 0.35, 0);
        piece.position.set(0.9, 0, 0);
        fx.trail(() => at.set(Math.min(0.75, at.x + 0.08), at.y, at.z), style.particles, 400);
        for (let t = 0; t <= 380; t += 16) tweens.update(t0 + t);
      } else {
        fx.burst({ x: 0, y: 0, z: 0 }, style.particles, style.slot);
        tweens.update(t0 + (style.slot === 'finisher' ? 300 : 170));
      }
      const box = new Box3().setFromCenterAndSize(
        new Vector3(0, 0.75, 0),
        style.slot === 'aura' ? new Vector3(2.4, 1.4, 1) : new Vector3(3.8, 1.8, 1),
      );
      return { box, from: new Vector3(0, 0.35, 1) };
    }
    default:
      throw new Error(`pas de vignette pour ${style.slot}`);
  }
}

/** Rend la vignette d'une apparence en data URL (WebP, ou PNG selon le navigateur). */
export function renderThumbnail(style: Style): string {
  const renderer = getRenderer(); // peut lever RendererUnavailableError
  const scene = new Scene();
  const bag = new Bag();
  const target = new WebGLRenderTarget(THUMB_W, THUMB_H, { samples: 4 });
  target.texture.colorSpace = SRGBColorSpace;
  const prevTarget = renderer.getRenderTarget();
  const prevColor = renderer.getClearColor(new Color());
  const prevAlpha = renderer.getClearAlpha();
  try {
    lights(scene);
    const { box, from, fit } = build(style, scene, bag);
    const camera = new PerspectiveCamera(30, THUMB_W / THUMB_H, 0.1, 100);
    frame(camera, box, from, fit);
    // three.js règle la taille des particules sur la hauteur du canvas affiché, pas sur celle de
    // la cible de rendu : on la ramène à la vignette (un peu grossie pour rester lisible).
    const drawn = renderer.getDrawingBufferSize(new Vector2()).y;
    scene.traverse((o) => {
      if (o instanceof Points)
        (o.material as PointsMaterial).size *= (THUMB_H * PARTICLE_BOOST) / drawn;
    });
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(scene, camera);
    const pixels = new Uint8Array(THUMB_W * THUMB_H * 4);
    renderer.readRenderTargetPixels(target, 0, 0, THUMB_W, THUMB_H, pixels);
    const canvas = document.createElement('canvas');
    canvas.width = THUMB_W;
    canvas.height = THUMB_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas 2D indisponible');
    ctx.putImageData(new ImageData(toImageRows(pixels, THUMB_W, THUMB_H), THUMB_W, THUMB_H), 0, 0);
    return canvas.toDataURL('image/webp', 0.88);
  } finally {
    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(prevColor, prevAlpha);
    target.dispose();
    // Les effets créent leurs propres géométries et matériaux : on libère tout ce qui est dans la
    // scène, puis le reste (textures). Une double libération est sans effet dans three.js.
    scene.traverse((o) => {
      const m = o as Partial<Mesh>;
      m.geometry?.dispose();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      for (const mat of mats) mat.dispose();
    });
    bag.dispose();
  }
}

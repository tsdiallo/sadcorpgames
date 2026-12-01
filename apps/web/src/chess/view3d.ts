import {
  BoxGeometry,
  CircleGeometry,
  Color as ThreeColor,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  RingGeometry,
  Scene,
  Spherical,
  Vector2,
  Vector3,
  type BufferGeometry,
  type CanvasTexture,
  type Material,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  piecesOnBoard,
  type ChessGameState,
  type Color,
  type MoveRecord,
  type PieceType,
  type Square,
} from '@jeux/chess-core';
import { attachRenderer, getRenderer } from '../scene/renderer';
import { TweenRunner, delay, easeOutCubic } from '../scene/tween';
import { BOARD_EXTENT, createBoardTexture, drawBoard, squareToWorld, worldToSquare } from './board';
import { createPieceGeometries } from './pieces';

/**
 * Vue 3D de l'échiquier. Elle n'applique aucune règle : elle affiche un état déjà validé
 * par chess-core et remonte des intentions (clic sur une case).
 *
 * Les changements d'état sont mis en file : un nouveau coup est animé après le précédent,
 * jamais perdu ; tout autre changement (annulation, nouvelle partie) resynchronise la position.
 * Après chaque animation, la position est recalée sur la FEN validée (aucun état final caché).
 */

export interface Highlights {
  selected: Square | null;
  targets: { square: Square; capture: boolean }[];
  lastMove: { from: Square; to: Square } | null;
  check: Square | null;
}

export interface ChessViewOptions {
  orientation: Color;
  showCoordinates: boolean;
  reducedMotion: boolean;
}

const PIECE_COLORS: Record<Color, number> = { w: 0xf6efe2, b: 0x26282e };
const DEFAULT_PHI = 0.74; // angle depuis la verticale (~42°)
const MOVE_MS = 300;
const CAPTURE_MS = 320;
const TURN_MS = 650;
const CLICK_SLOP_PX = 10;

interface PieceData {
  square: Square;
  type: PieceType;
  color: Color;
}

export class ChessView {
  /** Clic / tap sur une case (null : en dehors de l'échiquier). */
  onSquareClick: (square: Square | null) => void = () => {};

  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(38, 1, 0.1, 100);
  private readonly tweens = new TweenRunner();
  private readonly raycaster = new Raycaster();
  private readonly piecesGroup = new Group();
  private readonly markersGroup = new Group();
  private readonly pieces = new Map<Square, Mesh>();
  private readonly geometries: Record<PieceType, BufferGeometry>;
  private readonly pieceMaterials: Record<Color, MeshStandardMaterial>;
  private readonly owned: { dispose(): void }[] = [];
  private readonly boardCanvas = document.createElement('canvas');
  private readonly boardTexture: CanvasTexture;
  private readonly boardTop: Mesh;
  private readonly markerGeo: Record<'square' | 'dot' | 'ring' | 'checkRing', BufferGeometry>;
  private readonly markerMat: Record<'selected' | 'last' | 'target' | 'check', MeshBasicMaterial>;
  private readonly detach: () => void;
  private readonly canvas: HTMLCanvasElement;

  private controls: OrbitControls | null = null;
  private queue: Promise<void> = Promise.resolve();
  private rendered: ChessGameState | null = null;
  private orientation: Color;
  private showCoordinates: boolean;
  private reducedMotion: boolean;
  private theta = 0;
  private radius = 14;
  private phi = DEFAULT_PHI;
  private dirty = true;
  private disposed = false;
  private pointerStart: { x: number; y: number; id: number } | null = null;

  constructor(container: HTMLElement, options: ChessViewOptions) {
    this.orientation = options.orientation;
    this.showCoordinates = options.showCoordinates;
    this.reducedMotion = options.reducedMotion;
    this.theta = thetaFor(this.orientation);

    const renderer = getRenderer(); // peut lever RendererUnavailableError
    this.canvas = renderer.domElement;
    this.scene.background = new ThreeColor('#121419');

    // Lumières : pas d'ombres portées au MVP (perf mobile).
    this.scene.add(new HemisphereLight(0xfff6e8, 0x1a1c22, 1.5));
    const key = new DirectionalLight(0xffffff, 2.2);
    key.position.set(5, 12, 7);
    const fill = new DirectionalLight(0x9fb4ff, 0.5);
    fill.position.set(-6, 6, -6);
    this.scene.add(key, fill);

    // Échiquier : socle + plateau texturé.
    drawBoard(this.boardCanvas, {
      showCoordinates: this.showCoordinates,
      viewFrom: this.orientation,
    });
    this.boardTexture = createBoardTexture(this.boardCanvas);
    this.boardTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const topGeo = new PlaneGeometry(BOARD_EXTENT, BOARD_EXTENT).rotateX(-Math.PI / 2);
    const topMat = new MeshStandardMaterial({ map: this.boardTexture, roughness: 0.7 });
    this.boardTop = new Mesh(topGeo, topMat);
    const baseGeo = new BoxGeometry(BOARD_EXTENT, 0.35, BOARD_EXTENT).translate(0, -0.176, 0);
    const baseMat = new MeshStandardMaterial({ color: 0x2e2119, roughness: 0.8 });
    this.scene.add(new Mesh(baseGeo, baseMat), this.boardTop);
    this.owned.push(topGeo, topMat, baseGeo, baseMat, this.boardTexture);

    // Pièces.
    this.geometries = createPieceGeometries();
    this.pieceMaterials = {
      w: new MeshStandardMaterial({ color: PIECE_COLORS.w, roughness: 0.45, metalness: 0.05 }),
      b: new MeshStandardMaterial({ color: PIECE_COLORS.b, roughness: 0.35, metalness: 0.1 }),
    };
    this.owned.push(...Object.values(this.geometries), ...Object.values(this.pieceMaterials));

    // Marqueurs : formes distinctes (anneau, disque), pas seulement des couleurs.
    this.markerGeo = {
      square: new PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      dot: new CircleGeometry(0.17, 24).rotateX(-Math.PI / 2),
      ring: new RingGeometry(0.39, 0.47, 32).rotateX(-Math.PI / 2),
      checkRing: new RingGeometry(0.3, 0.48, 32).rotateX(-Math.PI / 2),
    };
    const flat = (color: number, opacity: number) =>
      new MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
    this.markerMat = {
      selected: flat(0xf0c25e, 0.6),
      last: flat(0xf0c25e, 0.3),
      target: flat(0x0f3d33, 0.7),
      check: flat(0xe5484d, 0.75),
    };
    this.owned.push(...Object.values(this.markerGeo), ...Object.values(this.markerMat));

    this.scene.add(this.piecesGroup, this.markersGroup);

    this.detach = attachRenderer(container, (w, hgt) => this.resize(w, hgt));
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
    renderer.setAnimationLoop(() => this.frame());
  }

  // -------------------------------------------------------------------------
  // API publique

  /** Affiche un nouvel état validé (animé s'il s'agit du coup suivant). */
  setState(state: ChessGameState): void {
    const prev = this.rendered;
    this.rendered = state;
    const isNextMove =
      prev !== null &&
      prev.id === state.id &&
      state.lastMove !== null &&
      state.moves.length === prev.moves.length + 1 &&
      prev.lastMove?.fenAfter === state.moves.at(-2)?.fenAfter;
    const move = state.lastMove;
    if (isNextMove && move) this.enqueue(() => this.animateMove(move));
    else this.enqueue(() => this.sync(state.fen));
  }

  /** Rejoue l'animation du dernier coup (« revoir le dernier coup »). */
  replayLastMove(): void {
    const state = this.rendered;
    const move = state?.lastMove;
    if (!state || !move) return;
    const before = state.moves.at(-2)?.fenAfter ?? state.initialFen;
    this.enqueue(async () => {
      this.sync(before);
      await delay(this.reducedMotion ? 0 : 200);
      await this.animateMove(move);
    });
  }

  setHighlights(h: Highlights): void {
    this.markersGroup.clear();
    const add = (geo: BufferGeometry, mat: Material, square: Square, y: number) => {
      const m = new Mesh(geo, mat);
      const { x, z } = squareToWorld(square);
      m.position.set(x, y, z);
      m.renderOrder = 1;
      this.markersGroup.add(m);
    };
    if (h.lastMove) {
      add(this.markerGeo.square, this.markerMat.last, h.lastMove.from, 0.004);
      add(this.markerGeo.square, this.markerMat.last, h.lastMove.to, 0.004);
    }
    if (h.check) add(this.markerGeo.checkRing, this.markerMat.check, h.check, 0.008);
    if (h.selected) add(this.markerGeo.square, this.markerMat.selected, h.selected, 0.006);
    for (const t of h.targets) {
      add(
        t.capture ? this.markerGeo.ring : this.markerGeo.dot,
        this.markerMat.target,
        t.square,
        0.01,
      );
    }
    this.dirty = true;
  }

  /** Oriente la vue vers un camp (rotation animée, sauf « réduire les animations »). */
  setOrientation(color: Color, animate = true): void {
    if (color === this.orientation) return;
    this.orientation = color;
    this.redrawBoard();
    if (this.controls) return; // vue libre : on appliquera l'orientation au recadrage
    const from = this.theta;
    let to = thetaFor(color);
    // Toujours tourner dans le même sens, par le plus court chemin.
    if (to - from > Math.PI) to -= Math.PI * 2;
    if (from - to > Math.PI) to += Math.PI * 2;
    void this.tweens.run(animate && !this.reducedMotion ? TURN_MS : 0, (k) => {
      this.theta = from + (to - from) * k;
      this.placeCamera();
    });
  }

  setCoordinatesVisible(visible: boolean): void {
    this.showCoordinates = visible;
    this.redrawBoard();
  }

  /**
   * Vue libre (« Bouger la vue ») : active une orbite bornée. Tant qu'elle est active,
   * un tap ne sélectionne rien. `false` recadre la vue par défaut et rend le tap à la sélection.
   */
  setFreeCamera(enabled: boolean): void {
    if (enabled === (this.controls !== null)) return;
    if (enabled) {
      const c = new OrbitControls(this.camera, this.canvas);
      c.target.set(0, 0, 0);
      c.enablePan = false;
      c.minDistance = this.radius * 0.55;
      c.maxDistance = this.radius * 1.5;
      c.minPolarAngle = 0.12;
      c.maxPolarAngle = 1.2; // jamais sous le plateau
      c.addEventListener('change', this.markDirty);
      this.controls = c;
      return;
    }
    const c = this.controls;
    if (!c) return;
    c.removeEventListener('change', this.markDirty);
    c.dispose();
    this.controls = null;
    // Retour animé à la pose par défaut.
    const s = new Spherical().setFromVector3(this.camera.position);
    const start = { r: s.radius, phi: s.phi, theta: s.theta };
    let target = thetaFor(this.orientation);
    while (target - start.theta > Math.PI) target -= Math.PI * 2;
    while (start.theta - target > Math.PI) target += Math.PI * 2;
    const end = { r: this.fitRadius(), phi: DEFAULT_PHI, theta: target };
    void this.tweens.run(this.reducedMotion ? 0 : 450, (k) => {
      this.radius = start.r + (end.r - start.r) * k;
      this.phi = start.phi + (end.phi - start.phi) * k;
      this.theta = start.theta + (end.theta - start.theta) * k;
      this.placeCamera();
    });
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.tweens.finishAll();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    this.controls?.dispose();
    this.controls = null;
    this.detach();
    this.scene.clear();
    for (const o of this.owned) o.dispose();
    this.pieces.clear();
  }

  // -------------------------------------------------------------------------
  // Boucle de rendu (à la demande : on ne redessine que si quelque chose a changé)

  private frame(): void {
    if (this.disposed) return;
    const animating = this.tweens.active;
    this.tweens.update(performance.now());
    if (animating || this.dirty) {
      getRenderer().render(this.scene, this.camera);
      this.dirty = false;
    }
  }

  private readonly markDirty = (): void => {
    this.dirty = true;
  };

  private resize(width: number, height: number): void {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (!this.controls) {
      this.radius = this.fitRadius();
      this.placeCamera();
    }
    this.dirty = true;
    // Rendu immédiat pour éviter une image étirée pendant le redimensionnement.
    this.frame();
  }

  /** Distance caméra pour que l'échiquier tienne dans le cadre, quel que soit le format. */
  private fitRadius(): number {
    const vfov = (this.camera.fov * Math.PI) / 180;
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);
    const boardRadius = 5.3;
    return boardRadius / Math.sin(Math.min(vfov, hfov) / 2);
  }

  private placeCamera(): void {
    const pos = new Vector3().setFromSphericalCoords(this.radius, this.phi, this.theta);
    this.camera.position.copy(pos);
    this.camera.lookAt(0, -0.4, 0);
    this.dirty = true;
  }

  private redrawBoard(): void {
    drawBoard(this.boardCanvas, {
      showCoordinates: this.showCoordinates,
      viewFrom: this.orientation,
    });
    this.boardTexture.needsUpdate = true;
    this.dirty = true;
  }

  // -------------------------------------------------------------------------
  // Pièces

  private enqueue(task: () => void | Promise<void>): void {
    this.queue = this.queue
      .then(async () => {
        if (!this.disposed) await task();
      })
      .catch((err: unknown) => {
        console.error(err);
        if (this.rendered && !this.disposed) this.sync(this.rendered.fen);
      });
  }

  private createPiece(type: PieceType, color: Color, square: Square): Mesh {
    const mesh = new Mesh(this.geometries[type], this.pieceMaterials[color]);
    const data: PieceData = { square, type, color };
    mesh.userData = data;
    const { x, z } = squareToWorld(square);
    mesh.position.set(x, 0, z);
    if (type === 'n' && color === 'b') mesh.rotation.y = Math.PI;
    this.piecesGroup.add(mesh);
    return mesh;
  }

  /** Recale toutes les pièces sur une position (sans animation). */
  private sync(fen: string): void {
    const wanted = new Map(piecesOnBoard(fen).map((p) => [p.square, p]));
    for (const [square, mesh] of this.pieces) {
      const data = mesh.userData as PieceData;
      const w = wanted.get(square);
      if (!w || w.type !== data.type || w.color !== data.color) {
        this.piecesGroup.remove(mesh);
        this.pieces.delete(square);
      }
    }
    for (const [square, p] of wanted) {
      const existing = this.pieces.get(square);
      if (existing) {
        const { x, z } = squareToWorld(square);
        existing.position.set(x, 0, z);
        existing.scale.setScalar(1);
      } else {
        this.pieces.set(square, this.createPiece(p.type, p.color, square));
      }
    }
    this.dirty = true;
  }

  private async animateMove(move: MoveRecord): Promise<void> {
    const mover = this.pieces.get(move.from);
    if (!mover) {
      this.sync(move.fenAfter);
      return;
    }
    const captureSquare = move.enPassantCapture ?? (move.captured ? move.to : null);
    const captured = captureSquare ? this.pieces.get(captureSquare) : undefined;
    if (captureSquare) this.pieces.delete(captureSquare);
    this.pieces.delete(move.from);

    const jobs: Promise<void>[] = [
      this.slide(mover, move.from, move.to, move.piece === 'n' ? 0.55 : 0.22),
    ];
    if (move.castleRook) {
      const rook = this.pieces.get(move.castleRook.from);
      if (rook) {
        this.pieces.delete(move.castleRook.from);
        jobs.push(this.slide(rook, move.castleRook.from, move.castleRook.to, 0.22));
        this.pieces.set(move.castleRook.to, rook);
      }
    }
    if (captured) {
      jobs.push(delay(this.reducedMotion ? 0 : MOVE_MS * 0.5).then(() => this.vanish(captured)));
    }
    await Promise.all(jobs);
    this.pieces.set(move.to, mover);
    (mover.userData as PieceData).square = move.to;

    // La pièce promue apparaît après l'arrivée du pion.
    if (move.promotion) {
      this.piecesGroup.remove(mover);
      this.pieces.delete(move.to);
      const promoted = this.createPiece(move.promotion, move.color, move.to);
      this.pieces.set(move.to, promoted);
      await this.tweens.run(
        this.reducedMotion ? 0 : 220,
        (k) => {
          promoted.scale.setScalar(0.4 + 0.6 * k);
          this.dirty = true;
        },
        easeOutCubic,
      );
    }
    this.sync(move.fenAfter);
  }

  /** Déplacement en arc court (le cavalier saute plus haut). */
  private slide(mesh: Mesh, from: Square, to: Square, lift: number): Promise<void> {
    const a = squareToWorld(from);
    const b = squareToWorld(to);
    return this.tweens.run(this.reducedMotion ? 0 : MOVE_MS, (k) => {
      mesh.position.set(a.x + (b.x - a.x) * k, Math.sin(Math.PI * k) * lift, a.z + (b.z - a.z) * k);
    });
  }

  /** Pièce prise : elle s'élève, rétrécit et s'efface (animation distincte d'un déplacement). */
  private async vanish(mesh: Mesh): Promise<void> {
    const original = mesh.material as MeshStandardMaterial;
    const fading = original.clone();
    fading.transparent = true;
    mesh.material = fading;
    await this.tweens.run(this.reducedMotion ? 0 : CAPTURE_MS, (k) => {
      fading.opacity = 1 - k;
      mesh.scale.setScalar(1 - 0.6 * k);
      mesh.position.y = 0.5 * k;
    });
    this.piecesGroup.remove(mesh);
    fading.dispose();
    this.dirty = true;
  }

  // -------------------------------------------------------------------------
  // Entrées : un tap / clic court sélectionne ; un glissement est ignoré.

  private readonly onPointerDown = (ev: PointerEvent): void => {
    if (!ev.isPrimary) return;
    this.pointerStart = { x: ev.clientX, y: ev.clientY, id: ev.pointerId };
  };

  private readonly onPointerCancel = (): void => {
    this.pointerStart = null;
  };

  private readonly onPointerUp = (ev: PointerEvent): void => {
    const start = this.pointerStart;
    this.pointerStart = null;
    if (!start || start.id !== ev.pointerId || this.controls) return;
    if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > CLICK_SLOP_PX) return;
    this.onSquareClick(this.pick(ev.clientX, ev.clientY));
  };

  private pick(clientX: number, clientY: number): Square | null {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const pieceHit = this.raycaster.intersectObjects([...this.pieces.values()], false)[0];
    if (pieceHit) return (pieceHit.object.userData as PieceData).square;
    const boardHit = this.raycaster.intersectObject(this.boardTop, false)[0];
    return boardHit ? worldToSquare(boardHit.point.x, boardHit.point.z) : null;
  }
}

function thetaFor(color: Color): number {
  return color === 'w' ? 0 : Math.PI;
}

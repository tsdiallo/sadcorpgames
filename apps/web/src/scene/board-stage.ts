import {
  Color as ThreeColor,
  PerspectiveCamera,
  Plane,
  Raycaster,
  Scene,
  Spherical,
  Vector2,
  Vector3,
  type Intersection,
  type Object3D,
} from 'three';
import { onThemeChange, sceneBackground } from '../ui/theme';
import { attachRenderer, getRenderer, reportAnimatedFrame } from './renderer';
import { TweenRunner, easeInOutCubic, easeOutCubic } from './tween';
import {
  rotateBy,
  twoFingerStep,
  zoomBy,
  type CameraBounds,
  type CameraPose,
  type Point,
} from './camera-gestures';

/**
 * Socle commun des vues 3D (échecs, Ludo) : scène, caméra cadrée sur le plateau, boucle de rendu
 * à la demande, gestes de caméra, détection des taps, transitions d'entrée et de sortie de phase,
 * mesure des FPS. Les vues n'y ajoutent que leur contenu et leurs animations.
 *
 * Entrées :
 * - tactile : un doigt = tap (sélectionner, jouer), rien d'autre ; deux doigts = pincer pour
 *   zoomer, glisser pour tourner ;
 * - souris : clic ou glisser-déposer des pièces, molette pour zoomer, clic droit glissé pour
 *   tourner.
 * Un tap ne compte que si le pointeur a bougé de moins de 10 px. `recenter()` rend la vue de jeu.
 */

export interface StageOptions {
  /** Rayon (unités monde) à faire tenir dans le cadre, quel que soit le format d'écran. */
  boardRadius: number;
  /**
   * Demi-côté du plateau (carré, centré sur la cible). Sur un écran haut et étroit, le bord proche
   * paraît plus large que le cercle de `boardRadius` : la caméra recule alors assez pour que les
   * quatre coins restent dans le cadre.
   */
  halfExtent?: number;
  /** Angle de la caméra depuis la verticale. */
  phi: number;
  /** Azimut initial (0 = caméra du côté +Z). */
  theta?: number;
  /** Point visé par la caméra. */
  target: Vector3;
  reducedMotion: boolean;
}

const CLICK_SLOP_PX = 10;
const INTRO_MS = 700;
const OUTRO_MS = 450;

export class BoardStage {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(38, 1, 0.1, 200);
  readonly tweens = new TweenRunner();
  /** Tap / clic court sur le canvas, hors vue libre. */
  onTap: (clientX: number, clientY: number) => void = () => {};
  /** Début d'un glissement depuis ce point ; retourner true pour le prendre en charge. */
  onDragStart: (clientX: number, clientY: number) => boolean = () => false;
  onDragMove: (clientX: number, clientY: number) => void = () => {};
  onDragEnd: (clientX: number, clientY: number) => void = () => {};
  onDragCancel: () => void = () => {};
  /** La vue a été déplacée par le joueur (true) ou recentrée (false). */
  onViewChange: (moved: boolean) => void = () => {};
  /** La caméra ou le cadre a changé (repositionner ce qui est posé sur le plateau en HTML). */
  onCameraChange: () => void = () => {};
  /** Ombres portées actives (bureau) ; coupées sur mobile. */
  readonly shadows: boolean;
  reducedMotion: boolean;

  private readonly canvas: HTMLCanvasElement;
  private readonly raycaster = new Raycaster();
  private readonly detach: () => void;
  private readonly offTheme: () => void;
  private readonly options: StageOptions;
  /** Vue déplacée par un geste : le recadrage automatique est suspendu jusqu'à recenter(). */
  private userView = false;
  /** Pointeurs actifs sur le canvas (tactile : un ou deux doigts). */
  private readonly touches = new Map<number, Point>();
  private gesture: [Point, Point] | null = null;
  private rotating: Point | null = null;
  private radius = 20;
  private phi: number;
  private theta: number;
  /** Azimut voulu (orientation de jeu), appliqué au recadrage après une vue libre. */
  private homeTheta: number;
  private dirty = true;
  private disposed = false;
  private pointerStart: { x: number; y: number; id: number } | null = null;
  private dragging = false;
  /** Animations continues (halo pulsé…) : la boucle rend une image tant qu'il y en a une. */
  private readonly tickers = new Set<(now: number) => void>();
  private readonly projected = new Vector3();

  constructor(container: HTMLElement, options: StageOptions) {
    this.options = options;
    this.reducedMotion = options.reducedMotion;
    this.phi = options.phi;
    this.theta = options.theta ?? 0;
    this.homeTheta = this.theta;
    const renderer = getRenderer(); // peut lever RendererUnavailableError
    this.canvas = renderer.domElement;
    this.shadows = renderer.shadowMap.enabled;
    this.scene.background = new ThreeColor(sceneBackground());
    this.offTheme = onThemeChange(() => {
      this.scene.background = new ThreeColor(sceneBackground());
      this.dirty = true;
    });
    this.detach = attachRenderer(container, (w, hgt) => this.resize(w, hgt));
    // Taille connue tout de suite (le ResizeObserver ne répond qu'au rendu suivant) : l'entrée
    // en scène se cadre ainsi sur le vrai format de l'écran.
    if (container.clientWidth > 0 && container.clientHeight > 0) {
      renderer.setSize(container.clientWidth, container.clientHeight, false);
      this.resize(container.clientWidth, container.clientHeight);
    }
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
    renderer.setAnimationLoop(() => this.frame());
  }

  markDirty = (): void => {
    this.dirty = true;
  };

  /** La vue a été déplacée par le joueur (bouton « Recentrer » utile). */
  get viewMoved(): boolean {
    return this.userView;
  }

  /**
   * Point du monde en pixels CSS, relatifs au coin haut gauche du plateau (null s'il est derrière
   * la caméra). Sert à poser un bouton HTML sur un endroit du plateau.
   */
  project(x: number, y: number, z: number): { x: number; y: number } | null {
    const p = this.projected.set(x, y, z).project(this.camera);
    if (p.z > 1) return null;
    return {
      x: ((p.x + 1) / 2) * this.canvas.clientWidth,
      y: ((1 - p.y) / 2) * this.canvas.clientHeight,
    };
  }

  /** Ajoute une animation continue ; la fonction retournée l'arrête. */
  addTicker(fn: (now: number) => void): () => void {
    this.tickers.add(fn);
    return () => {
      this.tickers.delete(fn);
      this.dirty = true;
    };
  }

  /** Premier objet touché sous un point de l'écran. */
  raycast(clientX: number, clientY: number, objects: Object3D[]): Intersection | undefined {
    return this.raycastAll(clientX, clientY, objects)[0];
  }

  /** Tous les objets touchés sous un point de l’écran, du plus proche au plus lointain. */
  raycastAll(clientX: number, clientY: number, objects: Object3D[]): Intersection[] {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster.intersectObjects(objects, false);
  }

  /** Tourne la caméra autour du plateau (orientation de jeu). Mémorisé si la vue a été déplacée. */
  setTheta(theta: number, durationMs: number): Promise<void> {
    this.homeTheta = theta;
    if (this.userView) return Promise.resolve();
    const from = this.theta;
    let to = theta;
    while (to - from > Math.PI) to -= Math.PI * 2;
    while (from - to > Math.PI) to += Math.PI * 2;
    return this.tweens.run(this.reducedMotion ? 0 : durationMs, (k) => {
      this.theta = from + (to - from) * k;
      this.placeCamera();
    });
  }

  /** Ramène la caméra à la vue de jeu (bouton « Recentrer la caméra »). */
  recenter(): void {
    if (!this.userView) return;
    this.userView = false;
    this.onViewChange(false);
    void this.flyTo(
      { radius: this.radius, phi: this.phi, theta: this.theta },
      { radius: this.fitRadius(), phi: this.options.phi, theta: this.homeTheta },
      this.reducedMotion ? 0 : 450,
      easeInOutCubic,
    );
  }

  /**
   * Transition d'entrée de phase : le plateau arrive en travelling (caméra haute et lointaine qui
   * descend vers la vue de jeu) avec un fondu. Avec « réduire les animations » : fondu seul.
   */
  intro(): Promise<void> {
    const end = { radius: this.fitRadius(), phi: this.options.phi, theta: this.homeTheta };
    if (this.reducedMotion) return this.fade(0, 1, 200);
    const start = { radius: end.radius * 1.7, phi: 0.12, theta: end.theta + 0.6 };
    this.setPose(start);
    return Promise.all([
      this.flyTo(start, end, INTRO_MS, easeOutCubic),
      this.fade(0, 1, INTRO_MS * 0.45),
    ]).then(() => this.refit());
  }

  /** Recadre sur le format actuel (il a pu changer pendant une transition). */
  private refit(): void {
    if (this.userView || this.disposed) return;
    this.radius = this.fitRadius();
    this.placeCamera();
  }

  /** Transition de sortie : le plateau s'éloigne et s'efface. */
  outro(): Promise<void> {
    // Une entrée encore en cours est terminée d'un coup : la sortie part de la vue de jeu.
    this.tweens.finishAll();
    this.endGestures(); // pas de recadrage : la sortie part de la vue courante
    if (this.reducedMotion) return this.fade(1, 0, 150);
    const s = new Spherical().setFromVector3(this.camera.position.clone().sub(this.options.target));
    const start = { radius: s.radius, phi: s.phi, theta: s.theta };
    const end = { radius: s.radius * 1.6, phi: 0.15, theta: s.theta - 0.5 };
    return Promise.all([
      this.flyTo(start, end, OUTRO_MS, easeInOutCubic),
      this.fade(1, 0, OUTRO_MS),
    ]).then(() => undefined);
  }

  /** Termine immédiatement les animations en cours (transition interrompue). */
  finishAnimations(): void {
    this.tweens.finishAll();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.tweens.finishAll();
    this.tickers.clear();
    this.canvas.style.opacity = '';
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    this.endGestures();
    this.offTheme();
    this.detach();
    this.scene.clear();
  }

  // -------------------------------------------------------------------------

  private endGestures(): void {
    this.touches.clear();
    this.gesture = null;
    this.rotating = null;
  }

  private bounds(): CameraBounds {
    const fit = this.fitRadius();
    return { minRadius: fit * 0.5, maxRadius: fit * 1.5, minPhi: 0.05, maxPhi: 1.2 };
  }

  /** Applique un geste de caméra (ignoré pendant une transition). */
  private moveView(next: (pose: CameraPose, b: CameraBounds) => CameraPose): void {
    if (this.tweens.active) return;
    const pose = next({ radius: this.radius, phi: this.phi, theta: this.theta }, this.bounds());
    if (!this.userView) {
      this.userView = true;
      this.onViewChange(true);
    }
    this.setPose(pose);
  }

  private fade(from: number, to: number, ms: number): Promise<void> {
    this.canvas.style.opacity = String(from);
    return this.tweens.run(ms, (k) => {
      this.canvas.style.opacity = String(from + (to - from) * k);
    });
  }

  private flyTo(
    start: { radius: number; phi: number; theta: number },
    end: { radius: number; phi: number; theta: number },
    ms: number,
    easing: (t: number) => number,
  ): Promise<void> {
    let endTheta = end.theta;
    while (endTheta - start.theta > Math.PI) endTheta -= Math.PI * 2;
    while (start.theta - endTheta > Math.PI) endTheta += Math.PI * 2;
    return this.tweens.run(
      ms,
      (k) => {
        this.setPose({
          radius: start.radius + (end.radius - start.radius) * k,
          phi: start.phi + (end.phi - start.phi) * k,
          theta: start.theta + (endTheta - start.theta) * k,
        });
      },
      easing,
    );
  }

  private setPose(p: { radius: number; phi: number; theta: number }): void {
    this.radius = p.radius;
    this.phi = p.phi;
    this.theta = p.theta;
    this.placeCamera();
  }

  private frame(): void {
    if (this.disposed) return;
    const animating = this.tweens.active || this.tickers.size > 0;
    const now = performance.now();
    this.tweens.update(now);
    for (const tick of this.tickers) tick(now);
    if (animating || this.dirty) {
      getRenderer().render(this.scene, this.camera);
      this.dirty = false;
      if (animating) reportAnimatedFrame(now);
    }
  }

  private resize(width: number, height: number): void {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (!this.tweens.active) {
      const b = this.bounds();
      this.radius = this.userView
        ? Math.min(b.maxRadius, Math.max(b.minRadius, this.radius))
        : this.fitRadius();
      this.placeCamera();
    }
    this.dirty = true;
    this.frame(); // évite une image étirée pendant le redimensionnement
    this.onCameraChange();
  }

  /** Distance caméra pour que le plateau tienne dans le cadre, quel que soit le format. */
  private fitRadius(): number {
    const vfov = (this.camera.fov * Math.PI) / 180;
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);
    const sphere = this.options.boardRadius / Math.sin(Math.min(vfov, hfov) / 2);
    const half = this.options.halfExtent;
    if (!half) return sphere;
    // Recul jusqu'à ce que les quatre coins tiennent dans le cadre (marge de 4 %).
    const probe = this.camera.clone();
    const corner = new Vector3();
    const fits = (r: number): boolean => {
      probe.position
        .setFromSphericalCoords(r, this.options.phi, this.homeTheta)
        .add(this.options.target);
      probe.lookAt(this.options.target);
      probe.updateMatrixWorld();
      for (const [x, z] of [
        [-half, -half],
        [half, -half],
        [half, half],
        [-half, half],
      ] as const) {
        corner.set(this.options.target.x + x, 0, this.options.target.z + z).project(probe);
        if (Math.abs(corner.x) > 0.96 || Math.abs(corner.y) > 0.96) return false;
      }
      return true;
    };
    let r = sphere;
    for (let i = 0; i < 40 && !fits(r); i++) r *= 1.04;
    return r;
  }

  private placeCamera(): void {
    const offset = new Vector3().setFromSphericalCoords(this.radius, this.phi, this.theta);
    this.camera.position.copy(this.options.target).add(offset);
    this.camera.lookAt(this.options.target);
    this.camera.updateMatrixWorld();
    this.dirty = true;
    this.onCameraChange();
  }

  // -------------------------------------------------------------------------
  // Entrées. Souris : tap ou glisser-déposer (si la vue le prend en charge) ; un glissement ne
  // commence qu'au-delà du seuil CLICK_SLOP_PX. Tactile : un doigt ne fait que des taps, deux
  // doigts déplacent la caméra (et annulent le tap en cours).

  private readonly onContextMenu = (ev: Event): void => ev.preventDefault();

  private readonly onWheel = (ev: WheelEvent): void => {
    ev.preventDefault();
    this.moveView((p, b) => zoomBy(p, Math.exp(ev.deltaY * 0.0015), b));
  };

  private readonly onPointerDown = (ev: PointerEvent): void => {
    if (ev.pointerType === 'mouse') {
      if (ev.button === 2) {
        this.rotating = { x: ev.clientX, y: ev.clientY };
        this.capture(ev.pointerId);
        return;
      }
      if (ev.button !== 0) return;
      this.pointerStart = { x: ev.clientX, y: ev.clientY, id: ev.pointerId };
      this.dragging = false;
      return;
    }
    this.touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    this.capture(ev.pointerId);
    if (this.touches.size === 1) {
      this.pointerStart = { x: ev.clientX, y: ev.clientY, id: ev.pointerId };
      this.dragging = false;
    } else {
      // Deuxième doigt : geste de caméra, plus de tap.
      this.pointerStart = null;
      this.gesture = this.touchPair();
    }
  };

  private readonly onPointerMove = (ev: PointerEvent): void => {
    if (ev.pointerType === 'mouse' && this.rotating) {
      const from = this.rotating;
      this.rotating = { x: ev.clientX, y: ev.clientY };
      this.moveView((p, b) => rotateBy(p, ev.clientX - from.x, ev.clientY - from.y, b));
      return;
    }
    if (ev.pointerType !== 'mouse') {
      if (!this.touches.has(ev.pointerId)) return;
      this.touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (this.gesture) {
        const now = this.touchPair();
        if (!now) return;
        const before = this.gesture;
        this.gesture = now;
        this.moveView((p, b) => twoFingerStep(p, before, now, b));
        return;
      }
      // Un seul doigt : au-delà du seuil, ce n'est plus un tap (et rien d'autre).
      const start = this.pointerStart;
      if (start && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > CLICK_SLOP_PX) {
        this.pointerStart = null;
      }
      return;
    }
    const start = this.pointerStart;
    if (!start || start.id !== ev.pointerId) return;
    if (!this.dragging) {
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) <= CLICK_SLOP_PX) return;
      if (!this.onDragStart(start.x, start.y)) {
        this.pointerStart = null; // glissement refusé : ni tap ni glisser
        return;
      }
      this.dragging = true;
      this.capture(ev.pointerId);
    }
    this.onDragMove(ev.clientX, ev.clientY);
  };

  private readonly onPointerCancel = (ev: PointerEvent): void => {
    if (this.dragging) this.onDragCancel();
    this.dragging = false;
    this.pointerStart = null;
    this.rotating = null;
    this.touches.delete(ev.pointerId);
    if (this.touches.size < 2) this.gesture = null;
  };

  private readonly onPointerUp = (ev: PointerEvent): void => {
    if (ev.pointerType === 'mouse' && ev.button === 2) {
      this.rotating = null;
      return;
    }
    const start = this.pointerStart;
    this.pointerStart = null;
    if (ev.pointerType !== 'mouse') {
      this.touches.delete(ev.pointerId);
      if (this.gesture) {
        // Fin du geste : le doigt restant ne produit pas de tap.
        if (this.touches.size < 2) this.gesture = null;
        return;
      }
    }
    if (!start || start.id !== ev.pointerId) return;
    if (this.dragging) {
      this.dragging = false;
      this.onDragEnd(ev.clientX, ev.clientY);
      return;
    }
    if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > CLICK_SLOP_PX) return;
    this.onTap(ev.clientX, ev.clientY);
  };

  private touchPair(): [Point, Point] | null {
    const [a, b] = [...this.touches.values()];
    return a && b ? [{ ...a }, { ...b }] : null;
  }

  private capture(pointerId: number): void {
    try {
      this.canvas.setPointerCapture(pointerId);
    } catch {
      // capture indisponible : le geste fonctionne tant que le pointeur reste sur le canvas
    }
  }

  /** Point du plan horizontal y = 0 sous un point de l'écran (null si hors du plan). */
  pointOnBoard(clientX: number, clientY: number): Vector3 | null {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster.ray.intersectPlane(BOARD_PLANE, new Vector3());
  }
}

const BOARD_PLANE = new Plane(new Vector3(0, 1, 0), 0);

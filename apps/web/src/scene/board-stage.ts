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
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { onThemeChange, sceneBackground } from '../ui/theme';
import { attachRenderer, getRenderer, reportAnimatedFrame } from './renderer';
import { TweenRunner, easeInOutCubic, easeOutCubic } from './tween';

/**
 * Socle commun des vues 3D (échecs, Ludo) : scène, caméra cadrée sur le plateau, boucle de rendu
 * à la demande, vue libre (« Bouger la vue »), détection des taps, transitions d'entrée et de
 * sortie de phase, mesure des FPS. Les vues n'y ajoutent que leur contenu et leurs animations.
 *
 * Caméra verrouillée par défaut : un tap sélectionne, il ne fait jamais tourner la vue.
 */

export interface StageOptions {
  /** Rayon (unités monde) à faire tenir dans le cadre, quel que soit le format d'écran. */
  boardRadius: number;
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
  /** Ombres portées actives (bureau) ; coupées sur mobile. */
  readonly shadows: boolean;
  reducedMotion: boolean;

  private readonly canvas: HTMLCanvasElement;
  private readonly raycaster = new Raycaster();
  private readonly detach: () => void;
  private readonly offTheme: () => void;
  private readonly options: StageOptions;
  private controls: OrbitControls | null = null;
  private radius = 20;
  private phi: number;
  private theta: number;
  /** Azimut voulu (orientation de jeu), appliqué au recadrage après une vue libre. */
  private homeTheta: number;
  private dirty = true;
  private disposed = false;
  private pointerStart: { x: number; y: number; id: number } | null = null;
  private dragging = false;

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
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
    renderer.setAnimationLoop(() => this.frame());
  }

  markDirty = (): void => {
    this.dirty = true;
  };

  get freeCamera(): boolean {
    return this.controls !== null;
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

  /** Tourne la caméra autour du plateau (orientation de jeu). Ignoré en vue libre, mémorisé. */
  setTheta(theta: number, durationMs: number): Promise<void> {
    this.homeTheta = theta;
    if (this.controls) return Promise.resolve();
    const from = this.theta;
    let to = theta;
    while (to - from > Math.PI) to -= Math.PI * 2;
    while (from - to > Math.PI) to += Math.PI * 2;
    return this.tweens.run(this.reducedMotion ? 0 : durationMs, (k) => {
      this.theta = from + (to - from) * k;
      this.placeCamera();
    });
  }

  /**
   * Vue libre (« Bouger la vue ») : orbite bornée (jamais sous le plateau, zoom limité), un doigt
   * pour tourner, deux pour zoomer. `false` recadre la vue par défaut et rend le tap au jeu.
   */
  setFreeCamera(enabled: boolean): void {
    if (enabled === (this.controls !== null)) return;
    if (enabled) {
      const c = new OrbitControls(this.camera, this.canvas);
      c.target.copy(this.options.target);
      c.enablePan = false;
      c.minDistance = this.radius * 0.5;
      c.maxDistance = this.radius * 1.5;
      c.minPolarAngle = 0.05;
      c.maxPolarAngle = 1.2;
      c.addEventListener('change', this.markDirty);
      this.controls = c;
      return;
    }
    if (!this.dropControls()) return;
    const s = new Spherical().setFromVector3(this.camera.position.clone().sub(this.options.target));
    void this.flyTo(
      { radius: s.radius, phi: s.phi, theta: s.theta },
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
    ]).then(() => undefined);
  }

  /** Transition de sortie : le plateau s'éloigne et s'efface. */
  outro(): Promise<void> {
    // Une entrée encore en cours est terminée d'un coup : la sortie part de la vue de jeu.
    this.tweens.finishAll();
    this.dropControls(); // pas de recadrage : la sortie part de la vue courante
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
    this.canvas.style.opacity = '';
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    this.controls?.dispose();
    this.controls = null;
    this.offTheme();
    this.detach();
    this.scene.clear();
  }

  // -------------------------------------------------------------------------

  /** Retire les contrôles de vue libre. Retourne false s'il n'y en avait pas. */
  private dropControls(): boolean {
    const c = this.controls;
    if (!c) return false;
    c.removeEventListener('change', this.markDirty);
    c.dispose();
    this.controls = null;
    return true;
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
    const animating = this.tweens.active;
    const now = performance.now();
    this.tweens.update(now);
    if (animating || this.dirty) {
      getRenderer().render(this.scene, this.camera);
      this.dirty = false;
      if (animating) reportAnimatedFrame(now);
    }
  }

  private resize(width: number, height: number): void {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (!this.controls && !this.tweens.active) {
      this.radius = this.fitRadius();
      this.placeCamera();
    }
    this.dirty = true;
    this.frame(); // évite une image étirée pendant le redimensionnement
  }

  /** Distance caméra pour que le plateau tienne dans le cadre, quel que soit le format. */
  private fitRadius(): number {
    const vfov = (this.camera.fov * Math.PI) / 180;
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);
    return this.options.boardRadius / Math.sin(Math.min(vfov, hfov) / 2);
  }

  private placeCamera(): void {
    const offset = new Vector3().setFromSphericalCoords(this.radius, this.phi, this.theta);
    this.camera.position.copy(this.options.target).add(offset);
    this.camera.lookAt(this.options.target);
    this.dirty = true;
  }

  // -------------------------------------------------------------------------
  // Entrées : tap (sélection) ou glisser-déposer. Un glissement ne commence qu'au-delà du seuil
  // CLICK_SLOP_PX (tolérance tactile) et seulement si la vue accepte de le prendre en charge.

  private readonly onPointerDown = (ev: PointerEvent): void => {
    if (ev.isPrimary) this.pointerStart = { x: ev.clientX, y: ev.clientY, id: ev.pointerId };
    this.dragging = false;
  };

  private readonly onPointerMove = (ev: PointerEvent): void => {
    const start = this.pointerStart;
    if (!start || start.id !== ev.pointerId || this.controls) return;
    if (!this.dragging) {
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) <= CLICK_SLOP_PX) return;
      if (!this.onDragStart(start.x, start.y)) {
        this.pointerStart = null; // glissement refusé : ni tap ni glisser
        return;
      }
      this.dragging = true;
      try {
        this.canvas.setPointerCapture(ev.pointerId);
      } catch {
        // capture indisponible : le glisser fonctionne tant que le pointeur reste sur le canvas
      }
    }
    this.onDragMove(ev.clientX, ev.clientY);
  };

  private readonly onPointerCancel = (): void => {
    if (this.dragging) this.onDragCancel();
    this.dragging = false;
    this.pointerStart = null;
  };

  private readonly onPointerUp = (ev: PointerEvent): void => {
    const start = this.pointerStart;
    this.pointerStart = null;
    if (!start || start.id !== ev.pointerId || this.controls) return;
    if (this.dragging) {
      this.dragging = false;
      this.onDragEnd(ev.clientX, ev.clientY);
      return;
    }
    if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > CLICK_SLOP_PX) return;
    this.onTap(ev.clientX, ev.clientY);
  };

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

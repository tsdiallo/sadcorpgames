import { noteTap } from './probe';
import { boardSkeleton, type BoardSkeleton, type SkeletonGame } from '../ui/board-skeleton';
import {
  OrthographicCamera,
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
import { onThemeChange } from '../ui/theme';
import {
  attachRenderer,
  getRenderer,
  pauseFrameMeasurement,
  reportAnimatedFrame,
  sceneBackdrop,
} from './renderer';
import { TweenRunner, easeInOutCubic, easeOutCubic } from './tween';
import { momentMs, shakeOffset } from './motion';
import {
  orthoFitRadius,
  orthoFrame,
  rotateBy,
  twoFingerStep,
  zoomBy,
  type CameraBounds,
  type CameraPose,
} from './camera-gestures';
import { getStudioStyle } from './studio-style';
import { PointerInput } from './pointer-input';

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
 *
 * Moments forts (Lot 4) : un appui sur le plateau pendant une animation la passe (avance rapide
 * jusqu'à ce que la vue ait fini sa file, voir `TweenRunner.skip`) ; `shake` fait trembler la
 * caméra (jamais en mode réduit) ; `overlay()` est un calque HTML au-dessus du canvas (tension,
 * bannières), qui ne capte aucun pointeur.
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
  steep?: boolean;
  /** Azimut initial (0 = caméra du côté +Z). */
  theta?: number;
  /** Point visé par la caméra. */
  target: Vector3;
  reducedMotion: boolean;
  /**
   * Squelette du plateau (damier ou croix en aplat + progression) montré jusqu'à la première vraie
   * image, à la place d'un canvas noir. Absent : pas de squelette (banc d'essai, vignettes).
   */
  skeleton?: SkeletonGame | undefined;
}

const INTRO_MS = 700;
const OUTRO_MS = 450;

type BoardCamera = PerspectiveCamera | OrthographicCamera;

export class BoardStage {
  readonly scene = new Scene();
  readonly camera: BoardCamera;
  readonly tweens = new TweenRunner();
  /** Tap / clic court sur le canvas, hors vue libre. */
  onTap: (clientX: number, clientY: number) => void = () => {};
  /** Souris qui survole le canvas sans bouton enfoncé (null : elle l'a quitté). */
  onHover: (point: { x: number; y: number } | null) => void = () => {};
  /** Début d'un glissement depuis ce point ; retourner true pour le prendre en charge. */
  onDragStart: (clientX: number, clientY: number) => boolean = () => false;
  onDragMove: (clientX: number, clientY: number) => void = () => {};
  onDragEnd: (clientX: number, clientY: number) => void = () => {};
  onDragCancel: () => void = () => {};
  /** Aperçu sous un point : survol à la souris, ou appui long au doigt. */
  onPreview: (clientX: number, clientY: number) => void = () => {};
  /** Fin de l'aperçu (souris sortie du plateau, doigt levé). */
  onPreviewEnd: () => void = () => {};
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
  /** Taps, glisser-déposer et gestes de caméra (logique testée à part). */
  private readonly input = new PointerInput({
    tap: (x, y) => {
      noteTap(this.lastUpAt);
      this.withDownCamera(() => this.onTap(x, y));
    },
    dragStart: (x, y) => this.withDownCamera(() => this.onDragStart(x, y)),
    dragMove: (x, y) => this.onDragMove(x, y),
    dragEnd: (x, y) => this.onDragEnd(x, y),
    dragCancel: () => this.onDragCancel(),
    rotate: (dx, dy) => this.moveView((p, b) => rotateBy(p, dx, dy, b)),
    twoFinger: (before, now) => this.moveView((p, b) => twoFingerStep(p, before, now, b)),
    capture: (id) => this.capture(id),
    preview: (x, y) => this.onPreview(x, y),
    previewEnd: () => this.onPreviewEnd(),
  });
  private radius = 20;
  private phi: number;
  private theta: number;
  /** Azimut voulu (orientation de jeu), appliqué au recadrage après une vue libre. */
  private homeTheta: number;
  private dirty = true;
  private disposed = false;
  /**
   * Animations continues (halo pulsé…) : la boucle rend une image tant qu'il y en a une. `every` :
   * cadence voulue en millisecondes (0 : chaque image) ; une animation au repos à 30 images par
   * seconde coûte moitié moins de batterie.
   */
  private readonly tickers = new Map<(now: number) => void, { every: number; last: number }>();
  private readonly container: HTMLElement;
  private overlayEl: HTMLElement | null = null;
  /** Tremblement en cours (décalage appliqué après le placement de la caméra). */
  private shakeK = 1;
  private shakeAmp = 0;
  private lastTweenAt = 0;
  /** Un appui a passé les animations (la vue reprend au bout de sa file). */
  onSkip: () => void = () => {};
  private readonly projected = new Vector3();
  /**
   * Caméra telle que le joueur la voyait à l'appui. Un appui passe les animations en cours : si la
   * caméra bougeait (travelling d'entrée, rotation), elle saute à sa pose finale AVANT le relâché.
   * Le tap est donc interprété avec la caméra de l'appui, celle de l'image que le joueur visait
   * (sinon le premier tap de la partie tombait sur une autre case, ou hors du plateau).
   */
  private readonly downCamera: BoardCamera;
  private downCameraValid = false;
  /** Caméra utilisée par les lancers de rayon (celle de l'appui pendant un tap). */
  private pickCamera: BoardCamera | null = null;
  /** Squelette affiché jusqu'à la première image (voir `StageOptions.skeleton`). */
  private skeleton: BoardSkeleton | null = null;

  constructor(container: HTMLElement, options: StageOptions) {
    const { angle } = getStudioStyle();
    if (angle === 'classic') {
      this.camera = new PerspectiveCamera(38, 1, 0.1, 200);
      this.options = options;
    } else {
      this.camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
      // En projection parallèle, la cible n'a pas besoin de compenser la perspective.
      this.options = { ...options, phi: ((options.steep ? 15 : angle) * Math.PI) / 180, target: new Vector3(0, 0.5, 0) };
    }
    this.downCamera = this.camera.clone();
    this.container = container;
    this.reducedMotion = options.reducedMotion;
    this.phi = this.options.phi;
    this.theta = options.theta ?? 0;
    this.homeTheta = this.theta;
    const renderer = getRenderer(); // peut lever RendererUnavailableError
    this.canvas = renderer.domElement;
    this.shadows = renderer.shadowMap.enabled;
    this.scene.background = sceneBackdrop();
    this.offTheme = onThemeChange(() => {
      this.scene.background = sceneBackdrop();
      this.dirty = true;
    });
    this.detach = attachRenderer(container, (w, hgt) => this.resize(w, hgt));
    // Taille connue tout de suite (le ResizeObserver ne répond qu'au rendu suivant) : l'entrée
    // en scène se cadre ainsi sur le vrai format de l'écran.
    if (container.clientWidth > 0 && container.clientHeight > 0) {
      renderer.setSize(container.clientWidth, container.clientHeight, false);
      this.resize(container.clientWidth, container.clientHeight);
    }
    if (options.skeleton) {
      // Canvas masqué : le squelette tient la place jusqu'à ce que l'entrée commence.
      this.skeleton = boardSkeleton(options.skeleton);
      this.canvas.style.opacity = '0';
      if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
      container.append(this.skeleton.element);
    }
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
    this.canvas.addEventListener('lostpointercapture', this.onLostCapture);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
    this.canvas.addEventListener('pointerleave', this.onPointerLeave);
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

  /** Point du monde en coordonnées client (fenêtre), pour la sonde de test. */
  clientPoint(x: number, y: number, z: number): { x: number; y: number } | null {
    const p = this.project(x, y, z);
    if (!p) return null;
    const rect = this.canvas.getBoundingClientRect();
    return { x: rect.left + p.x, y: rect.top + p.y };
  }

  /** Ajoute une animation continue (à chaque image, ou toutes les `everyMs`) ; la fonction retournée l'arrête. */
  addTicker(fn: (now: number) => void, everyMs = 0): () => void {
    this.tickers.set(fn, { every: everyMs, last: -Infinity });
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
    this.raycaster.setFromCamera(ndc, this.pickCamera ?? this.camera);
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
  async intro(): Promise<void> {
    await this.warmUp();
    if (this.disposed) return;
    const end = { radius: this.fitRadius(), phi: this.options.phi, theta: this.homeTheta };
    if (this.reducedMotion) return this.fade(0, 1, 200);
    const start = { radius: end.radius * 1.7, phi: 0.12, theta: end.theta + 0.6 };
    this.setPose(start);
    return Promise.all([
      this.flyTo(start, end, INTRO_MS, easeOutCubic),
      this.fade(0, 1, INTRO_MS * 0.45),
    ]).then(() => this.refit());
  }

  /**
   * Prépare les matériaux avant l'entrée (Lot 2a) : la compilation des shaders, plusieurs centaines
   * de millisecondes sur un téléphone, se fait sans figer la page (`compileAsync`, compilation en
   * parallèle quand le navigateur la propose) pendant que le squelette montre la progression.
   */
  private async warmUp(): Promise<void> {
    const skeleton = this.skeleton;
    if (!skeleton) return;
    skeleton.step('Préparation des pièces…', 0.6);
    // Deux images : le squelette et son étape sont peints avant tout travail du GPU.
    await nextFrame();
    await nextFrame();
    if (this.disposed) return;
    try {
      await getRenderer().compileAsync(this.scene, this.camera);
    } catch {
      // Compilation anticipée impossible : elle se fera à la première image, comme avant.
    }
    if (this.disposed) return;
    skeleton.step('C’est parti !', 1);
    this.dirty = true;
    this.frame(); // première vraie image prête sous le squelette
    this.skeleton = null;
    skeleton.done();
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

  /**
   * Passe les animations en cours (un tap) : état final appliqué tout de suite, et la file de la vue
   * se vide sans attendre. Purement local : la partie et les autres joueurs n'en savent rien.
   */
  skipAnimations(): void {
    if (!this.tweens.active) return;
    this.tweens.skip();
    this.shakeK = 1;
    this.placeCamera();
    this.onSkip();
  }

  /**
   * Léger tremblement de caméra (échec au roi). Coupé en mode réduit ; `amplitude` en unités monde
   * (une case = 1), durée plafonnée à celle d'un moment.
   */
  shake(amplitude = 0.05, ms = 360): void {
    if (this.reducedMotion || this.tweens.skipped) return;
    this.shakeAmp = amplitude;
    void this.tweens.run(
      momentMs(ms),
      (k) => {
        this.shakeK = k;
        this.placeCamera();
      },
      (t) => t,
    );
  }

  /** Calque HTML au-dessus du plateau (tension, bannières) : ne capte aucun pointeur. */
  overlay(): HTMLElement {
    if (this.overlayEl) return this.overlayEl;
    const el = document.createElement('div');
    el.className = 'stage-overlay';
    el.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden';
    if (getComputedStyle(this.container).position === 'static') {
      this.container.style.position = 'relative';
    }
    this.container.append(el);
    this.overlayEl = el;
    return el;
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
    this.overlayEl?.remove();
    this.skeleton?.element.remove();
    this.skeleton = null;
    this.canvas.style.opacity = '';
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    this.canvas.removeEventListener('lostpointercapture', this.onLostCapture);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.endGestures();
    this.offTheme();
    this.detach();
    this.scene.clear();
  }

  // -------------------------------------------------------------------------

  private endGestures(): void {
    this.input.reset();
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
    const now = performance.now();
    let due = false;
    let fullSpeed = this.tweens.active;
    for (const [tick, cadence] of this.tickers) {
      if (now - cadence.last < cadence.every) continue;
      cadence.last = now;
      if (cadence.every === 0) fullSpeed = true;
      tick(now);
      due = true;
    }
    const animating = this.tweens.active || due;
    this.tweens.update(now);
    // Filet de sécurité : une avance rapide oubliée par la vue s'arrête d'elle-même.
    if (this.tweens.active) this.lastTweenAt = now;
    else if (this.tweens.skipped && now - this.lastTweenAt > 800) this.tweens.resume();
    if (fullSpeed) reportAnimatedFrame(now);
    else pauseFrameMeasurement();
    if (animating || this.dirty) {
      getRenderer().render(this.scene, this.camera);
      this.dirty = false;
    }
  }

  private resize(width: number, height: number): void {
    this.size = { width, height };
    this.applyInset();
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

  /** Taille du canvas (pixels CSS) et bande du bas réservée à un panneau (fin de partie). */
  private size = { width: 1, height: 1 };
  private bottomInset = 0;
  private frameHeight = 1;

  /**
   * Cadre virtuel plus court que le canvas (Lot 2c) : le plateau se cadre dans la zone libre
   * au-dessus d'une bande de `bottomInset` pixels, que le panneau de fin occupe sans le cacher.
   * La caméra garde tout le canvas (`setViewOffset`) : rayons et projections restent justes.
   */
  private applyInset(): void {
    const { width, height } = this.size;
    // Jamais plus de 55 % de la hauteur : le plateau garde une taille jouable.
    const inset = Math.min(this.bottomInset, height * 0.55);
    const frame = Math.max(1, height - inset);
    this.frameHeight = frame;
    if (this.camera instanceof OrthographicCamera) {
      this.updateOrthoFrame(this.camera);
      return;
    }
    this.camera.aspect = width / frame;
    if (inset > 0) this.camera.setViewOffset(width, frame, 0, 0, width, height);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  /**
   * Réserve une bande en bas du plateau (panneau de fin de partie) : le plateau glisse au-dessus,
   * en douceur (immédiat en mode réduit). 0 : tout le canvas.
   */
  setBottomInset(px: number): void {
    const target = Math.max(0, Math.round(px));
    if (target === this.bottomInset) return;
    const from = this.bottomInset;
    void this.tweens.run(this.reducedMotion ? 0 : 320, (k) => {
      this.bottomInset = from + (target - from) * k;
      this.applyInset();
      if (!this.userView) this.radius = this.fitRadius();
      this.placeCamera();
    });
  }

  private updateOrthoFrame(camera: OrthographicCamera): void {
    const { width, height } = this.size;
    Object.assign(camera, orthoFrame(this.radius, width, height, this.frameHeight));
    camera.far = Math.max(200, this.radius + 32);
    camera.updateProjectionMatrix();
  }

  /** Distance caméra pour que le plateau tienne dans le cadre, quel que soit le format. */
  private fitRadius(): number {
    if (this.camera instanceof OrthographicCamera) {
      return orthoFitRadius(
        this.options.halfExtent ?? this.options.boardRadius,
        this.options.phi,
        this.size.width / this.frameHeight,
      );
    }
    const vfov = (this.camera.fov * Math.PI) / 180;
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);
    const sphere = this.options.boardRadius / Math.sin(Math.min(vfov, hfov) / 2);
    const half = this.options.halfExtent;
    if (!half) return sphere;
    // Recul jusqu'à ce que les quatre coins tiennent dans le cadre (marge de 4 %).
    const probe = this.camera.clone();
    // Cadre de jeu seul (sans la bande réservée en bas, voir `applyInset`).
    probe.clearViewOffset();
    probe.updateProjectionMatrix();
    const corner = new Vector3();
    const fits = (r: number): boolean => {
      const target = this.targetFor(this.homeTheta);
      probe.position.setFromSphericalCoords(r, this.options.phi, this.homeTheta).add(target);
      probe.lookAt(target);
      probe.updateMatrixWorld();
      for (const [x, z] of [
        [-half, -half],
        [half, -half],
        [half, half],
        [-half, half],
      ] as const) {
        corner.set(target.x + x, 0, target.z + z).project(probe);
        if (Math.abs(corner.x) > 0.96 || Math.abs(corner.y) > 0.96) return false;
      }
      return true;
    };
    let r = sphere;
    for (let i = 0; i < 40 && !fits(r); i++) r *= 1.04;
    return r;
  }

  /**
   * Point visé pour un azimut : la cible des options tourne avec la caméra autour de l'axe
   * vertical (un plateau vu d'un autre côté reste cadré de la même façon).
   */
  private targetFor(theta: number): Vector3 {
    const a = theta - (this.options.theta ?? 0);
    const { x, y, z } = this.options.target;
    return new Vector3(x * Math.cos(a) + z * Math.sin(a), y, -x * Math.sin(a) + z * Math.cos(a));
  }

  private placeCamera(): void {
    if (this.camera instanceof OrthographicCamera) this.updateOrthoFrame(this.camera);
    const offset = new Vector3().setFromSphericalCoords(this.radius, this.phi, this.theta);
    const target = this.targetFor(this.theta);
    this.camera.position.copy(target).add(offset);
    this.camera.lookAt(target);
    if (this.shakeK < 1) {
      const o = shakeOffset(this.shakeK, this.shakeAmp);
      this.camera.translateX(o.x);
      this.camera.translateY(o.y);
    }
    this.camera.updateMatrixWorld();
    this.dirty = true;
    this.onCameraChange();
  }

  // -------------------------------------------------------------------------
  // Entrées : interprétées par PointerInput (taps, glisser-déposer, gestes de caméra).

  private readonly onContextMenu = (ev: Event): void => ev.preventDefault();

  private readonly onPointerLeave = (ev: PointerEvent): void => {
    if (ev.pointerType === 'mouse') {
      this.onPreviewEnd();
      this.onHover(null);
    }
  };

  private readonly onWheel = (ev: WheelEvent): void => {
    ev.preventDefault();
    this.moveView((p, b) => zoomBy(p, Math.exp(ev.deltaY * 0.0015), b));
  };

  private readonly onPointerDown = (ev: PointerEvent): void => {
    // La caméra vue à l'appui sert à interpréter le tap (voir `downCamera`).
    if (ev.isPrimary) {
      if (this.downCamera instanceof OrthographicCamera && this.camera instanceof OrthographicCamera) {
        this.downCamera.copy(this.camera);
      } else if (this.downCamera instanceof PerspectiveCamera && this.camera instanceof PerspectiveCamera) {
        this.downCamera.copy(this.camera);
      }
      this.downCamera.updateMatrixWorld();
      this.downCameraValid = true;
    }
    // Un appui pendant une animation la passe ; il compte aussi pour la suite (tap, glisser).
    this.skipAnimations();
    this.input.down(ev);
  };
  private readonly onPointerMove = (ev: PointerEvent): void => {
    this.input.move(ev);
    if (ev.pointerType === 'mouse' && ev.buttons === 0)
      this.onHover({ x: ev.clientX, y: ev.clientY });
  };
  /** Heure du dernier relâché (sonde de réactivité). */
  private lastUpAt = 0;
  private readonly onPointerUp = (ev: PointerEvent): void => {
    this.lastUpAt = ev.timeStamp || performance.now();
    this.input.up(ev);
  };
  private readonly onPointerCancel = (ev: PointerEvent): void => this.input.cancel(ev);
  private readonly onLostCapture = (ev: PointerEvent): void => this.input.lost(ev);

  /** Exécute `fn` avec la caméra de l'appui pour les lancers de rayon. */
  private withDownCamera<T>(fn: () => T): T {
    this.pickCamera = this.downCameraValid ? this.downCamera : null;
    try {
      return fn();
    } finally {
      this.pickCamera = null;
    }
  }

  /**
   * Change l'angle de jeu (vue plus ou moins plongeante), animé sauf en mode réduit. Une vue
   * déplacée par le joueur garde sa pose : l'angle s'applique au prochain recentrage.
   */
  setBasePhi(phi: number, steep = false): void {
    if (this.camera instanceof OrthographicCamera) {
      const angle = getStudioStyle().angle;
      phi = ((steep ? 15 : angle === 'classic' ? 32 : angle) * Math.PI) / 180;
    }
    if (phi === this.options.phi) return;
    this.options.phi = phi;
    if (this.userView) return;
    void this.flyTo(
      { radius: this.radius, phi: this.phi, theta: this.theta },
      { radius: this.fitRadius(), phi, theta: this.homeTheta },
      this.reducedMotion ? 0 : 350,
      easeInOutCubic,
    );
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
    this.raycaster.setFromCamera(ndc, this.pickCamera ?? this.camera);
    return this.raycaster.ray.intersectPlane(BOARD_PLANE, new Vector3());
  }
}

const BOARD_PLANE = new Plane(new Vector3(0, 1, 0), 0);

/** Prochaine image du navigateur (repli sur un délai court sans requestAnimationFrame). */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
    else setTimeout(resolve, 16);
  });
}

import {
  BoxGeometry,
  CanvasTexture,
  CircleGeometry,
  Color as ThreeColor,
  DirectionalLight,
  Group,
  HemisphereLight,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Raycaster,
  RingGeometry,
  SRGBColorSpace,
  Scene,
  Spherical,
  Vector2,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  COLORS,
  type LudoColor,
  type LudoEvent,
  type LudoGameState,
  type TokenPosition,
  type TokenRef,
} from '@jeux/ludo-core';
import { attachRenderer, getRenderer } from '../scene/renderer';
import { TweenRunner, easeOutCubic } from '../scene/tween';
import {
  LUDO_COLORS,
  LUDO_COLORS_ACTIVE,
  drawDieFace,
  drawLudoBoard,
  drawTokenLabel,
} from './board-texture';
import { GRID, YARD_ORIGIN, cellKey, gridPointOf, toWorld } from './layout';

/**
 * Vue 3D du Ludo. Elle n'applique aucune règle : elle consomme la file `events` d'un état déjà
 * validé par ludo-core (lancer, sortie, déplacement, prise), anime chaque événement dans l'ordre,
 * puis recale tous les pions sur l'état. L'animation est un état d'UI (`busy`), jamais une phase
 * du moteur de règles.
 *
 * Étape C : animations courtes (le dé tourne puis montre la valeur tirée ; un pion saute de sa
 * case de départ à sa case d'arrivée). Le déplacement case par case est l'objet de l'étape D.
 */

export interface LudoViewOptions {
  present: readonly LudoColor[];
  reducedMotion: boolean;
}

interface TokenMesh {
  group: Group;
  body: Mesh;
  ref: TokenRef;
}

const BOARD_EXTENT = GRID + 1.2;
const DEFAULT_PHI = 0.62;
const DIE_SIZE = 0.8;
/** Durée d'un lancer (vol, trois rebonds, arrêt). Animation fonctionnelle : elle révèle le résultat. */
const DIE_ROLL_MS = 1050;
const CLICK_SLOP_PX = 10;

/** Faces du dé dans l'ordre des matériaux de BoxGeometry : +x, -x, +y, -y, +z, -z. */
const DIE_FACES: readonly { value: number; normal: Vector3 }[] = [
  { value: 3, normal: new Vector3(1, 0, 0) },
  { value: 4, normal: new Vector3(-1, 0, 0) },
  { value: 1, normal: new Vector3(0, 1, 0) },
  { value: 6, normal: new Vector3(0, -1, 0) },
  { value: 2, normal: new Vector3(0, 0, 1) },
  { value: 5, normal: new Vector3(0, 0, -1) },
];

export class LudoView {
  onTokenClick: (ref: TokenRef) => void = () => {};
  onDieClick: () => void = () => {};

  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(38, 1, 0.1, 200);
  private readonly tweens = new TweenRunner();
  private readonly raycaster = new Raycaster();
  private readonly tokens = new Map<string, TokenMesh>();
  private readonly markers = new Group();
  private readonly owned: { dispose(): void }[] = [];
  private readonly die: Mesh;
  private readonly dieShadow: Mesh;
  private readonly present: readonly LudoColor[];
  private readonly boardCanvas = document.createElement('canvas');
  private readonly boardTexture: CanvasTexture;
  private readonly tokenMaterials = new Map<LudoColor, MeshStandardMaterial>();
  /** Joueur mis en avant (couleur intense) ; undefined = pas encore appliqué. */
  private active: LudoColor | null | undefined = undefined;
  private readonly detach: () => void;
  private readonly canvas: HTMLCanvasElement;
  private readonly markerGeo: BufferGeometry;
  private readonly markerMat: MeshBasicMaterial;
  private readonly fadeMaterials = new Set<Material>();

  private controls: OrbitControls | null = null;
  private queue: Promise<void> = Promise.resolve();
  private pending = 0;
  private lastSeq: number;
  private reducedMotion: boolean;
  private radius = 20;
  private phi = DEFAULT_PHI;
  private theta = 0;
  private dirty = true;
  private disposed = false;
  private pointerStart: { x: number; y: number; id: number } | null = null;
  /** Valeur actuellement montrée par le dé. */
  private dieValue: number | null = null;

  constructor(container: HTMLElement, initial: LudoGameState, options: LudoViewOptions) {
    this.reducedMotion = options.reducedMotion;
    this.lastSeq = initial.nextSeq - 1; // on n'anime pas l'historique d'une partie reprise
    const renderer = getRenderer();
    this.canvas = renderer.domElement;
    this.scene.background = new ThreeColor('#121419');

    this.scene.add(new HemisphereLight(0xfff6e8, 0x1a1c22, 1.6));
    const key = new DirectionalLight(0xffffff, 2);
    key.position.set(6, 14, 9);
    this.scene.add(key);

    // Plateau : plan texturé posé sur un socle.
    this.present = options.present;
    const boardCanvas = this.boardCanvas;
    drawLudoBoard(boardCanvas, options.present);
    const boardTex = this.texture(boardCanvas);
    this.boardTexture = boardTex;
    boardTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const topGeo = new PlaneGeometry(GRID, GRID).rotateX(-Math.PI / 2);
    const topMat = new MeshStandardMaterial({ map: boardTex, roughness: 0.8 });
    const baseGeo = new BoxGeometry(BOARD_EXTENT, 0.4, BOARD_EXTENT).translate(0, -0.22, 0);
    const baseMat = new MeshStandardMaterial({ color: 0x3a2a1f, roughness: 0.8 });
    this.scene.add(new Mesh(topGeo, topMat), new Mesh(baseGeo, baseMat));
    this.owned.push(topGeo, topMat, baseGeo, baseMat);

    // Pions : silhouette commune, couleur + lettre sur le dessus.
    const bodyGeo = new LatheGeometry(
      [
        [0, 0],
        [0.3, 0],
        [0.3, 0.06],
        [0.22, 0.12],
        [0.14, 0.3],
        [0.12, 0.42],
        [0.21, 0.5],
        [0.21, 0.56],
        [0, 0.56],
      ].map(([r, y]) => new Vector2(r, y)),
      24,
    );
    const labelGeo = new CircleGeometry(0.19, 24).rotateX(-Math.PI / 2).translate(0, 0.562, 0);
    this.owned.push(bodyGeo, labelGeo);
    for (const color of options.present) {
      const bodyMat = new MeshStandardMaterial({ color: LUDO_COLORS[color], roughness: 0.45 });
      this.tokenMaterials.set(color, bodyMat);
      const labelCanvas = document.createElement('canvas');
      drawTokenLabel(labelCanvas, color);
      const labelMat = new MeshBasicMaterial({ map: this.texture(labelCanvas) });
      this.owned.push(bodyMat, labelMat);
      for (let token = 0; token < 4; token++) {
        const group = new Group();
        const body = new Mesh(bodyGeo, bodyMat);
        body.userData = { color, token };
        group.add(body, new Mesh(labelGeo, labelMat));
        this.scene.add(group);
        this.tokens.set(`${color}:${token}`, { group, body, ref: { color, token } });
      }
    }

    // Marqueurs des pions jouables : anneau (forme), pas seulement une couleur.
    this.markerGeo = new RingGeometry(0.34, 0.44, 32).rotateX(-Math.PI / 2);
    this.markerMat = new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95 });
    this.owned.push(this.markerGeo, this.markerMat);
    this.scene.add(this.markers);

    // Dé au centre du plateau.
    const dieGeo = new BoxGeometry(DIE_SIZE, DIE_SIZE, DIE_SIZE);
    const dieMats = DIE_FACES.map((f) => {
      const c = document.createElement('canvas');
      drawDieFace(c, f.value);
      return new MeshStandardMaterial({ map: this.texture(c), roughness: 0.5 });
    });
    this.die = new Mesh(dieGeo, dieMats);
    this.die.position.set(0, DIE_SIZE / 2 + 0.02, 0);
    this.dieValue = initial.dice.value ?? 6;
    this.die.quaternion.copy(dieQuaternion(this.dieValue, 0.4));
    this.scene.add(this.die);
    this.owned.push(dieGeo, ...dieMats);
    const shadowGeo = new CircleGeometry(0.5, 32).rotateX(-Math.PI / 2);
    const shadowMat = new MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
    });
    this.dieShadow = new Mesh(shadowGeo, shadowMat);
    this.dieShadow.renderOrder = 1;
    this.scene.add(this.dieShadow);
    this.owned.push(shadowGeo, shadowMat);
    this.placeShadow(0);

    this.sync(initial);

    this.detach = attachRenderer(container, (w, hgt) => this.resize(w, hgt));
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
    renderer.setAnimationLoop(() => this.frame());
  }

  // -------------------------------------------------------------------------
  // API

  /** Une animation est en cours (état d'UI : les entrées sont alors ignorées). */
  get busy(): boolean {
    return this.pending > 0;
  }

  /** Résolue quand toutes les animations en file sont terminées. */
  idle(): Promise<void> {
    return this.queue;
  }

  /** Affiche un nouvel état : anime les événements nouveaux, dans l'ordre, puis recale. */
  update(state: LudoGameState): void {
    const fresh = state.events.filter((e) => e.seq > this.lastSeq);
    this.lastSeq = Math.max(this.lastSeq, state.nextSeq - 1);
    this.pending++;
    this.queue = this.queue
      .then(async () => {
        for (const event of fresh) {
          if (this.disposed) return;
          await this.animate(event, state);
        }
        if (!this.disposed) this.sync(state);
      })
      .catch((err: unknown) => {
        console.error(err);
        if (!this.disposed) this.sync(state);
      })
      .finally(() => {
        this.pending--;
      });
  }

  /** Met en évidence les pions jouables (anneau blanc sous le pion). */
  setSelectable(refs: TokenRef[]): void {
    this.markers.clear();
    for (const ref of refs) {
      const t = this.tokens.get(`${ref.color}:${ref.token}`);
      if (!t) continue;
      const ring = new Mesh(this.markerGeo, this.markerMat);
      ring.position.set(t.group.position.x, 0.012, t.group.position.z);
      ring.renderOrder = 1;
      this.markers.add(ring);
    }
    this.dirty = true;
  }

  /**
   * Met en avant le joueur qui a la main : sa couleur devient intense et lumineuse sur le
   * plateau, avec un contour brillant autour de son écurie, et ses pions s'illuminent.
   * Les autres couleurs sont atténuées. Null : couleurs normales.
   */
  setActivePlayer(color: LudoColor | null): void {
    if (color === this.active) return;
    this.active = color;
    drawLudoBoard(this.boardCanvas, this.present, color);
    this.boardTexture.needsUpdate = true;
    for (const [c, mat] of this.tokenMaterials) {
      const on = c === color;
      mat.color.set(on ? LUDO_COLORS_ACTIVE[c] : LUDO_COLORS[c]);
      mat.emissive.set(on ? LUDO_COLORS_ACTIVE[c] : '#000000');
      mat.emissiveIntensity = on ? 0.45 : 0;
    }
    this.dirty = true;
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  /** Vue libre (« Bouger la vue ») : orbite bornée ; false recadre et rend le tap au jeu. */
  setFreeCamera(enabled: boolean): void {
    if (enabled === (this.controls !== null)) return;
    if (enabled) {
      const c = new OrbitControls(this.camera, this.canvas);
      c.enablePan = false;
      c.minDistance = this.radius * 0.5;
      c.maxDistance = this.radius * 1.4;
      c.minPolarAngle = 0.05;
      c.maxPolarAngle = 1.2;
      c.addEventListener('change', this.markDirty);
      this.controls = c;
      return;
    }
    const c = this.controls;
    if (!c) return;
    c.removeEventListener('change', this.markDirty);
    c.dispose();
    this.controls = null;
    const s = new Spherical().setFromVector3(this.camera.position);
    let theta = s.theta;
    while (theta > Math.PI) theta -= Math.PI * 2;
    while (theta < -Math.PI) theta += Math.PI * 2;
    const start = { r: s.radius, phi: s.phi, theta };
    const end = { r: this.fitRadius(), phi: DEFAULT_PHI, theta: 0 };
    void this.tweens.run(this.reducedMotion ? 0 : 450, (k) => {
      this.radius = start.r + (end.r - start.r) * k;
      this.phi = start.phi + (end.phi - start.phi) * k;
      this.theta = start.theta + (end.theta - start.theta) * k;
      this.placeCamera();
    });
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
    for (const m of this.fadeMaterials) m.dispose();
    for (const o of this.owned) o.dispose();
    this.tokens.clear();
  }

  // -------------------------------------------------------------------------
  // Animations d'événements

  private async animate(event: LudoEvent, state: LudoGameState): Promise<void> {
    switch (event.type) {
      case 'roll':
        await this.rollDie(event.color, event.value);
        return;
      case 'enter':
      case 'move': {
        const t = this.tokens.get(`${event.color}:${event.token}`);
        if (!t) return;
        const target = this.targetOf(state, event.color, event.token);
        await this.hop(t, target);
        return;
      }
      case 'capture':
        await Promise.all(
          event.captured.map((c) => {
            const t = this.tokens.get(`${c.color}:${c.token}`);
            return t ? this.vanish(t) : Promise.resolve();
          }),
        );
        return;
      default:
        return;
    }
  }

  /**
   * Lancer du dé (animation scriptée, pas de moteur physique) : le dé part du côté du joueur,
   * tombe en roulant dans le sens de sa trajectoire, rebondit trois fois en perdant de la hauteur,
   * glisse et s'immobilise à un endroit et sous un angle différents à chaque lancer.
   * La valeur a été tirée AVANT par ludo-core : l'orientation finale est calculée pour la montrer,
   * jamais l'inverse.
   */
  private async rollDie(color: LudoColor, value: number): Promise<void> {
    const up = new Vector3(0, 1, 0);
    // Arrivée aléatoire au centre, sans recouvrir les pions arrivés sur les triangles.
    const end = new Vector3((Math.random() - 0.5) * 0.7, 0, (Math.random() - 0.5) * 0.7);
    // Départ : au-dessus du plateau, entre l'écurie du joueur et le centre.
    const [ox, oy] = YARD_ORIGIN[color];
    const yard = toWorld({ x: ox + 3, y: oy + 3 });
    const start = new Vector3(yard.x * 0.5, 0, yard.z * 0.5);
    const dir = new Vector3(end.x - start.x, 0, end.z - start.z).normalize();
    // Rouler « vers l'avant » : rotation autour de l'axe horizontal perpendiculaire au trajet.
    const rollAxis = new Vector3().crossVectors(up, dir).normalize();
    const wobbleAxis = new Vector3(
      Math.random() - 0.5,
      Math.random() - 0.5,
      Math.random() - 0.5,
    ).normalize();
    const rollAngle = Math.PI * 2 * (2 + Math.random() * 1.5);
    const wobbleAngle = (Math.random() - 0.5) * Math.PI * 2;
    const target = dieQuaternion(value, Math.random() * Math.PI * 2);
    const qRoll = new Quaternion();
    const qWobble = new Quaternion();

    await this.tweens.run(
      this.reducedMotion ? 0 : DIE_ROLL_MS,
      (t) => {
        // Rotation de plus en plus lente, nulle à l'arrêt (le dé montre alors `value`).
        const remaining = (1 - t) ** 3;
        qRoll.setFromAxisAngle(rollAxis, rollAngle * remaining);
        qWobble.setFromAxisAngle(wobbleAxis, wobbleAngle * remaining);
        this.die.quaternion.copy(qRoll).multiply(qWobble).multiply(target);
        // Trajet horizontal freiné, terminé un peu avant la fin (le dé glisse puis s'arrête).
        const travel = easeOutCubic(Math.min(1, t / 0.9));
        const height = bounceHeight(t);
        this.die.position.set(
          start.x + (end.x - start.x) * travel,
          restHeight(this.die.quaternion) + height,
          start.z + (end.z - start.z) * travel,
        );
        this.placeShadow(height);
      },
      (t) => t,
    );
    this.dieValue = value;
    this.placeShadow(0);
  }

  /** Ombre portée simulée : un disque sombre sous le dé, plus petit et plus net au sol. */
  private placeShadow(height: number): void {
    this.dieShadow.position.set(this.die.position.x, 0.015, this.die.position.z);
    this.dieShadow.scale.setScalar(1 + height * 0.35);
    (this.dieShadow.material as MeshBasicMaterial).opacity = 0.4 * Math.max(0.15, 1 - height / 2.6);
  }

  /** Saut court d'un pion vers sa case d'arrivée (le trajet case par case vient à l'étape D). */
  private hop(t: TokenMesh, to: { x: number; z: number; scale: number }): Promise<void> {
    const from = t.group.position.clone();
    const scale0 = t.group.scale.x;
    return this.tweens.run(this.reducedMotion ? 0 : 320, (k) => {
      t.group.position.set(
        from.x + (to.x - from.x) * k,
        Math.sin(Math.PI * k) * 0.8,
        from.z + (to.z - from.z) * k,
      );
      t.group.scale.setScalar(scale0 + (to.scale - scale0) * k);
    });
  }

  /** Pion pris : il s'élève et s'efface, puis le recalage le replace dans son écurie. */
  private async vanish(t: TokenMesh): Promise<void> {
    const original = t.body.material as MeshStandardMaterial;
    const fading = original.clone();
    fading.transparent = true;
    this.fadeMaterials.add(fading);
    t.body.material = fading;
    const y0 = t.group.position.y;
    await this.tweens.run(this.reducedMotion ? 0 : 320, (k) => {
      fading.opacity = 1 - k;
      t.group.position.y = y0 + k * 0.6;
    });
    t.body.material = original;
    this.fadeMaterials.delete(fading);
    fading.dispose();
  }

  // -------------------------------------------------------------------------
  // Placement

  /** Position monde d'un pion dans l'état, en tenant compte de l'empilement sur une case. */
  private targetOf(
    state: LudoGameState,
    color: LudoColor,
    token: number,
  ): { x: number; z: number; scale: number } {
    const layout = this.layout(state);
    return layout.get(`${color}:${token}`) ?? { x: 0, z: 0, scale: 1 };
  }

  private layout(state: LudoGameState): Map<string, { x: number; z: number; scale: number }> {
    const groups = new Map<string, { color: LudoColor; token: number; pos: TokenPosition }[]>();
    for (const color of COLORS) {
      (state.tokens[color] ?? []).forEach((pos, token) => {
        const k = cellKey(color, token, pos);
        const list = groups.get(k) ?? [];
        list.push({ color, token, pos });
        groups.set(k, list);
      });
    }
    const out = new Map<string, { x: number; z: number; scale: number }>();
    for (const list of groups.values()) {
      list.forEach((item, i) => {
        const base = toWorld(gridPointOf(item.color, item.token, item.pos));
        const n = list.length;
        let dx = 0;
        let dz = 0;
        if (n > 1) {
          const a = (i / n) * Math.PI * 2 + Math.PI / 4;
          dx = Math.cos(a) * 0.2;
          dz = Math.sin(a) * 0.2;
        }
        out.set(`${item.color}:${item.token}`, {
          x: base.x + dx,
          z: base.z + dz,
          scale: n > 1 ? 0.72 : 1,
        });
      });
    }
    return out;
  }

  /** Recale tous les pions et le dé sur l'état validé (aucun état final caché). */
  private sync(state: LudoGameState): void {
    const layout = this.layout(state);
    for (const [key, t] of this.tokens) {
      const target = layout.get(key);
      if (!target) continue;
      t.group.position.set(target.x, 0, target.z);
      t.group.scale.setScalar(target.scale);
      t.group.visible = true;
    }
    // Le dé affiché est toujours la valeur appliquée par ludo-core.
    if (state.dice.value !== null && state.dice.value !== this.dieValue) {
      this.die.quaternion.copy(dieQuaternion(state.dice.value, 0.4));
      this.dieValue = state.dice.value;
    }
    // Le dé reste là où il s'est arrêté ; seule sa hauteur est recalée (posé à plat).
    this.die.position.y = restHeight(this.die.quaternion);
    this.placeShadow(0);
    this.dirty = true;
  }

  // -------------------------------------------------------------------------
  // Rendu

  private texture(canvas: HTMLCanvasElement): CanvasTexture {
    const t = new CanvasTexture(canvas);
    t.colorSpace = SRGBColorSpace;
    this.owned.push(t);
    return t;
  }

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
    this.frame();
  }

  private fitRadius(): number {
    const vfov = (this.camera.fov * Math.PI) / 180;
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);
    return 9.4 / Math.sin(Math.min(vfov, hfov) / 2);
  }

  private placeCamera(): void {
    this.camera.position.copy(
      new Vector3().setFromSphericalCoords(this.radius, this.phi, this.theta),
    );
    this.camera.lookAt(0, -0.6, 0.3);
    this.dirty = true;
  }

  // -------------------------------------------------------------------------
  // Entrées : un tap / clic court joue ; un glissement est ignoré.

  private readonly onPointerDown = (ev: PointerEvent): void => {
    if (ev.isPrimary) this.pointerStart = { x: ev.clientX, y: ev.clientY, id: ev.pointerId };
  };

  private readonly onPointerCancel = (): void => {
    this.pointerStart = null;
  };

  private readonly onPointerUp = (ev: PointerEvent): void => {
    const start = this.pointerStart;
    this.pointerStart = null;
    if (!start || start.id !== ev.pointerId || this.controls) return;
    if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > CLICK_SLOP_PX) return;
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new Vector2(
      ((ev.clientX - rect.left) / rect.width) * 2 - 1,
      -((ev.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const bodies = [...this.tokens.values()].map((t) => t.body);
    const hit = this.raycaster.intersectObjects([this.die, ...bodies], false)[0];
    if (!hit) return;
    if (hit.object === this.die) this.onDieClick();
    else this.onTokenClick(hit.object.userData as TokenRef);
  };
}

/**
 * Hauteur au-dessus du point de contact pendant le lancer : une chute depuis la main, puis trois
 * rebonds de plus en plus bas (paraboles), puis le dé reste au sol.
 */
function bounceHeight(t: number): number {
  const arcs: [start: number, end: number, peak: number][] = [
    [0.36, 0.62, 0.55],
    [0.62, 0.8, 0.2],
    [0.8, 0.9, 0.06],
  ];
  if (t < 0.36) return 2.2 * (1 - (t / 0.36) ** 2);
  for (const [a, b, peak] of arcs) {
    if (t < b) {
      const u = (t - a) / (b - a);
      return 4 * peak * u * (1 - u);
    }
  }
  return 0;
}

const rotation = new Matrix4();

/** Hauteur du centre du dé pour que son coin le plus bas touche le plateau, quelle que soit l'orientation. */
function restHeight(q: Quaternion): number {
  const e = rotation.makeRotationFromQuaternion(q).elements;
  const halfExtentY =
    (DIE_SIZE / 2) * (Math.abs(e[1] ?? 0) + Math.abs(e[5] ?? 0) + Math.abs(e[9] ?? 0));
  return halfExtentY + 0.02;
}

/** Orientation du dé montrant `value` sur la face du dessus, tournée de `yaw` autour de la verticale. */
function dieQuaternion(value: number, yaw: number): Quaternion {
  const face = DIE_FACES.find((f) => f.value === value) ?? DIE_FACES[2];
  const up = new Vector3(0, 1, 0);
  const align = new Quaternion().setFromUnitVectors(face?.normal ?? up, up);
  return new Quaternion().setFromAxisAngle(up, yaw).multiply(align);
}

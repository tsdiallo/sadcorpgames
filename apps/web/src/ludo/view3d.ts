import {
  AdditiveBlending,
  BoxGeometry,
  CanvasTexture,
  CircleGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  RingGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three';
import {
  COLORS,
  type LudoColor,
  type LudoEvent,
  type LudoGameState,
  type TokenPosition,
  type TokenRef,
} from '@jeux/ludo-core';
import type { MatStyle, ParticleStyle } from '../cosmetics/store';
import { BoardStage } from '../scene/board-stage';
import { FxLayer } from '../scene/effects';
import { getRenderer } from '../scene/renderer';
import { easeOutCubic } from '../scene/tween';
import { play } from '../ui/sound';
import {
  LUDO_COLORS,
  LUDO_COLORS_ACTIVE,
  drawDieFace,
  drawLudoBoard,
  drawTokenLabel,
} from './board-texture';
import { GRID, YARD_ORIGIN, cellKey, gridPointOf, toWorld } from './layout';
import { NORMAL_TIMINGS, type LudoTimings } from './timing';

/**
 * Vue 3D du Ludo. Elle n'applique aucune règle : elle consomme la file `events` d'un état déjà
 * validé par ludo-core (lancer, sortie, déplacement, prise), anime chaque événement dans l'ordre,
 * puis recale tous les pions sur l'état. L'animation est un état d'UI (`busy`), jamais une phase
 * du moteur de règles.
 *
 * Un pion avance case par case le long du chemin fourni par l'événement `move` (on peut compter
 * les cases) ; un pion pris s'élève, s'efface puis réapparaît dans son écurie.
 */

export interface LudoViewOptions {
  present: readonly LudoColor[];
  reducedMotion: boolean;
  /** G7 : apparence équipée (cosmétique, sans incidence sur les règles). */
  look?: LudoLook;
}

/**
 * Apparence (G7) : plateau et dé de CE joueur, pions de chaque couleur (le matériau ; la couleur
 * du joueur reste toujours celle de sa couleur, pour la lisibilité). Effets (aura, traînée,
 * finisher) : seulement pour les pions de `ownColors`.
 */
export interface LudoLook {
  board?: { paper: string; base: string } | null;
  tokens?: Partial<Record<LudoColor, MatStyle | null>>;
  dice?: { body: string; pip: string; edge?: string; glow?: string } | null;
  ownColors: LudoColor[];
  aura?: ParticleStyle | null;
  trail?: ParticleStyle | null;
  finisher?: ParticleStyle | null;
}

interface TokenMesh {
  group: Group;
  body: Mesh;
  ref: TokenRef;
}

const BOARD_EXTENT = GRID + 1.2;
const DEFAULT_PHI = 0.62;
const DIE_SIZE = 0.8;
const STEP_LIFT = 0.35;
/** Du centre d'une écurie (à 4,5 du centre) jusqu'au-delà du cadre du plateau (bord à 8,1). */
const DIE_ANCHOR_OFFSET = 4.6;
/** Halo de l'écurie active : cadre carré net, et un cadre plus large et plus pâle (lueur). */
const HALO_FRAMES: readonly { inner: number; outer: number; opacity: number }[] = [
  { inner: 2.62, outer: 2.92, opacity: 0.95 },
  { inner: 2.3, outer: 2.62, opacity: 0.35 },
];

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

  private readonly stage: BoardStage;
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
  private readonly markerGeo: BufferGeometry;
  private readonly markerMat: MeshBasicMaterial;
  private readonly halo = new Group();
  private readonly haloMats: MeshBasicMaterial[] = [];
  /** Durées des animations (normales, ou réduites par « Animations rapides »). */
  private t: Readonly<LudoTimings> = NORMAL_TIMINGS;
  private readonly fadeMaterials = new Set<Material>();

  private queue: Promise<void> = Promise.resolve();
  private pending = 0;
  private lastSeq: number;
  private disposed = false;
  /** Valeur actuellement montrée par le dé. */
  private dieValue: number | null = null;
  private readonly look: LudoLook;
  private readonly fx: FxLayer;
  private benchTimer: number | undefined;

  constructor(container: HTMLElement, initial: LudoGameState, options: LudoViewOptions) {
    this.lastSeq = initial.nextSeq - 1; // on n'anime pas l'historique d'une partie reprise
    this.look = options.look ?? { ownColors: [] };
    // Peut lever RendererUnavailableError (WebGL indisponible).
    this.stage = new BoardStage(container, {
      boardRadius: 9.4,
      halfExtent: BOARD_EXTENT / 2,
      phi: DEFAULT_PHI,
      target: new Vector3(0, -0.6, 0.3),
      reducedMotion: options.reducedMotion,
    });
    this.stage.onTap = (x, y) => this.onTap(x, y);
    this.fx = new FxLayer(this.stage.scene, this.stage.tweens, () => this.stage.reducedMotion);
    const renderer = getRenderer();

    this.stage.scene.add(new HemisphereLight(0xfff6e8, 0x1a1c22, 1.6));
    const key = new DirectionalLight(0xffffff, 2);
    key.position.set(6, 14, 9);
    if (this.stage.shadows) {
      // Ombres portées douces (bonus, bureau uniquement) : cadrées sur le plateau.
      key.castShadow = true;
      key.shadow.mapSize.set(2048, 2048);
      key.shadow.camera.left = -9;
      key.shadow.camera.right = 9;
      key.shadow.camera.top = 9;
      key.shadow.camera.bottom = -9;
      key.shadow.camera.near = 1;
      key.shadow.camera.far = 40;
      key.shadow.bias = -0.0005;
      key.shadow.normalBias = 0.02;
    }
    this.stage.scene.add(key);

    // Plateau : plan texturé posé sur un socle.
    this.present = options.present;
    const boardCanvas = this.boardCanvas;
    drawLudoBoard(boardCanvas, options.present, null, this.paper);
    const boardTex = this.texture(boardCanvas);
    this.boardTexture = boardTex;
    boardTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const topGeo = new PlaneGeometry(GRID, GRID).rotateX(-Math.PI / 2);
    const topMat = new MeshStandardMaterial({ map: boardTex, roughness: 0.8 });
    const baseGeo = new BoxGeometry(BOARD_EXTENT, 0.4, BOARD_EXTENT).translate(0, -0.22, 0);
    const baseMat = new MeshStandardMaterial({
      color: this.look.board?.base ?? 0x3a2a1f,
      roughness: 0.8,
    });
    const top = new Mesh(topGeo, topMat);
    top.receiveShadow = this.stage.shadows;
    this.stage.scene.add(top, new Mesh(baseGeo, baseMat));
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
      const st = this.look.tokens?.[color];
      const bodyMat = new MeshStandardMaterial({
        color: LUDO_COLORS[color],
        roughness: st?.roughness ?? 0.45,
        metalness: st?.metalness ?? 0,
      });
      this.restEmissive(bodyMat, color);
      this.tokenMaterials.set(color, bodyMat);
      const labelCanvas = document.createElement('canvas');
      drawTokenLabel(labelCanvas, color);
      const labelMat = new MeshBasicMaterial({ map: this.texture(labelCanvas) });
      this.owned.push(bodyMat, labelMat);
      for (let token = 0; token < 4; token++) {
        const group = new Group();
        const body = new Mesh(bodyGeo, bodyMat);
        body.userData = { color, token };
        body.castShadow = this.stage.shadows;
        group.add(body, new Mesh(labelGeo, labelMat));
        this.stage.scene.add(group);
        this.tokens.set(`${color}:${token}`, { group, body, ref: { color, token } });
      }
    }

    // Marqueurs des pions jouables : anneau (forme), pas seulement une couleur.
    this.markerGeo = new RingGeometry(0.34, 0.44, 32).rotateX(-Math.PI / 2);
    this.markerMat = new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95 });
    this.owned.push(this.markerGeo, this.markerMat);
    this.stage.scene.add(this.markers);

    // Halo de l'écurie du joueur actif : un anneau lumineux carré, dans sa couleur.
    for (const f of HALO_FRAMES) {
      // Un anneau à 4 segments tourné de 45° est un cadre carré ; rayon = demi-côté × √2.
      const geo = new RingGeometry(
        f.inner * Math.SQRT2,
        f.outer * Math.SQRT2,
        4,
        1,
        Math.PI / 4,
      ).rotateX(-Math.PI / 2);
      const mat = new MeshBasicMaterial({
        transparent: true,
        opacity: f.opacity,
        blending: AdditiveBlending,
        depthWrite: false,
      });
      const frame = new Mesh(geo, mat);
      frame.renderOrder = 1;
      this.halo.add(frame);
      this.haloMats.push(mat);
      this.owned.push(geo, mat);
    }
    this.halo.position.y = 0.014;
    this.halo.visible = false;
    this.stage.scene.add(this.halo);

    // Dé au centre du plateau.
    const dieGeo = new BoxGeometry(DIE_SIZE, DIE_SIZE, DIE_SIZE);
    const dieMats = DIE_FACES.map((f) => {
      const c = document.createElement('canvas');
      drawDieFace(c, f.value, this.look.dice ?? null);
      return new MeshStandardMaterial({ map: this.texture(c), roughness: 0.5 });
    });
    this.die = new Mesh(dieGeo, dieMats);
    this.die.position.set(0, DIE_SIZE / 2 + 0.02, 0);
    this.die.castShadow = this.stage.shadows;
    this.dieValue = initial.dice.value ?? 6;
    this.die.quaternion.copy(dieQuaternion(this.dieValue, 0.4));
    this.stage.scene.add(this.die);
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
    // Avec les vraies ombres (bureau), le disque simulé est inutile.
    this.dieShadow.visible = !this.stage.shadows;
    this.stage.scene.add(this.dieShadow);
    this.owned.push(shadowGeo, shadowMat);
    this.placeShadow(0);

    this.sync(initial);
  }

  /** Transition d'entrée de phase (travelling + fondu). */
  intro(): Promise<void> {
    return this.stage.intro();
  }

  /** Transition de sortie de phase (le plateau s'éloigne et s'efface). */
  outro(): Promise<void> {
    return this.stage.outro();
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
    this.stage.markDirty();
  }

  /**
   * Met en avant le joueur qui a la main : sa couleur devient intense et lumineuse sur le
   * plateau, avec un contour brillant autour de son écurie, et ses pions s'illuminent.
   * Les autres couleurs sont atténuées. Null : couleurs normales.
   */
  setActivePlayer(color: LudoColor | null): void {
    if (color === this.active) return;
    this.active = color;
    drawLudoBoard(this.boardCanvas, this.present, color, this.paper);
    this.boardTexture.needsUpdate = true;
    this.halo.visible = color !== null && this.present.includes(color);
    if (color) {
      const center = yardCenter(color);
      this.halo.position.x = center.x;
      this.halo.position.z = center.z;
      for (const m of this.haloMats) m.color.set(LUDO_COLORS_ACTIVE[color]);
    }
    for (const [c, mat] of this.tokenMaterials) {
      const on = c === color;
      mat.color.set(on ? LUDO_COLORS_ACTIVE[c] : LUDO_COLORS[c]);
      if (on) {
        mat.emissive.set(LUDO_COLORS_ACTIVE[c]);
        mat.emissiveIntensity = 0.45;
      } else {
        this.restEmissive(mat, c);
      }
    }
    this.stage.markDirty();
  }

  private get paper(): string | undefined {
    return this.look.board?.paper;
  }

  /** Lueur « au repos » d'un pion : celle de son skin, sinon aucune. */
  private restEmissive(mat: MeshStandardMaterial, color: LudoColor): void {
    const st = this.look.tokens?.[color];
    mat.emissive.set(st?.emissive ?? '#000000');
    mat.emissiveIntensity = st?.emissive ? (st.emissiveIntensity ?? 0.2) : 0;
  }

  setReducedMotion(reduced: boolean): void {
    this.stage.reducedMotion = reduced;
  }

  /** Rythme des animations (option « Animations rapides ») : vaut pour les prochains événements. */
  setTimings(timings: Readonly<LudoTimings>): void {
    this.t = timings;
  }

  /**
   * Point juste au-delà du bord du plateau, en face de l'écurie d'une couleur, en pixels sur le
   * plateau : là où flotte le bouton du dé, sans cacher les pions. `outward` choisit le bord :
   * haut ou bas (`z`, portrait), gauche ou droite (`x`, paysage).
   */
  yardScreenPoint(color: LudoColor, outward: 'x' | 'z'): { x: number; y: number } | null {
    const c = yardCenter(color);
    const x = outward === 'x' ? c.x + Math.sign(c.x) * DIE_ANCHOR_OFFSET : c.x;
    const z = outward === 'z' ? c.z + Math.sign(c.z) * DIE_ANCHOR_OFFSET : c.z;
    return this.stage.project(x, 0, z);
  }

  set onCameraChange(fn: () => void) {
    this.stage.onCameraChange = fn;
  }

  /** Ramène la caméra à la vue de jeu ; `onViewChange` signale une vue déplacée ou recentrée. */
  recenter(): void {
    this.stage.recenter();
  }

  set onViewChange(fn: (moved: boolean) => void) {
    this.stage.onViewChange = fn;
  }

  /** Banc d'essai (`?fxbench=legendary`) : effets en boucle sur les pions, voir ChessView. */
  startFxBench(): void {
    if (this.benchTimer !== undefined) return;
    let tick = 0;
    const all = [...this.tokens.values()];
    this.benchTimer = window.setInterval(() => {
      tick++;
      const t = all[tick % all.length];
      if (!t) return;
      const p = t.group.position;
      const runner = new Vector3(p.x, 0, p.z);
      this.fx.trail(() => runner.set(runner.x + 0.04, 0, runner.z), this.look.trail ?? null, 600);
      this.fx.burst(
        { x: p.x, y: 0, z: p.z },
        (tick % 3 === 0 ? this.look.finisher : this.look.aura) ?? null,
      );
      this.stage.markDirty();
    }, 250);
  }

  dispose(): void {
    if (this.benchTimer !== undefined) window.clearInterval(this.benchTimer);
    if (this.disposed) return;
    this.disposed = true;
    this.stage.dispose();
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
      case 'enter': {
        const t = this.tokens.get(`${event.color}:${event.token}`);
        if (!t) return;
        await this.hop(t, this.targetOf(state, event.color, event.token), this.t.enterMs, 0.8);
        play('place');
        return;
      }
      case 'move': {
        const t = this.tokens.get(`${event.color}:${event.token}`);
        if (!t) return;
        if (this.mine(event.color)) {
          // Traînée (cosmétique) derrière MES pions.
          const ms = event.path.length * this.t.stepMs;
          this.fx.trail(() => t.group.position.clone(), this.look.trail ?? null, ms);
        }
        await this.walk(t, event.color, event.token, event.path, state);
        return;
      }
      case 'capture':
        if (this.mine(event.color)) {
          // Aura de prise (cosmétique) : la règle de prise, elle, est inchangée.
          const at = this.tokens.get(`${event.color}:${event.token}`)?.group.position;
          if (at) this.fx.burst({ x: at.x, y: 0, z: at.z }, this.look.aura ?? null);
        }
        play('capture');
        await Promise.all(
          event.captured.map(async (c) => {
            const t = this.tokens.get(`${c.color}:${c.token}`);
            if (!t) return;
            await this.vanish(t);
            await this.appear(t, this.targetOf(state, c.color, c.token));
          }),
        );
        return;
      case 'finish': {
        play('finish');
        const t = this.tokens.get(`${event.color}:${event.token}`);
        if (t && this.mine(event.color)) {
          // Finisher (cosmétique) à l'arrivée d'un pion : rien n'attend sa fin.
          const p = t.group.position;
          this.fx.burst({ x: p.x, y: 0.2, z: p.z }, this.look.finisher ?? null);
        }
        return;
      }
      default:
        return;
    }
  }

  private mine(color: LudoColor): boolean {
    return this.look.ownColors.includes(color);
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
    if (!this.stage.reducedMotion) play('dice');

    await this.stage.tweens.run(
      this.stage.reducedMotion ? 0 : this.t.dieRollMs,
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

  /** Saut d'un pion vers un point (arc vertical), avec mise à l'échelle d'empilement. */
  private hop(
    t: TokenMesh,
    to: { x: number; z: number; scale: number },
    ms: number,
    lift: number,
  ): Promise<void> {
    const from = t.group.position.clone();
    const scale0 = t.group.scale.x;
    return this.stage.tweens.run(ms, (k) => {
      t.group.position.set(
        from.x + (to.x - from.x) * k,
        Math.sin(Math.PI * k) * lift,
        from.z + (to.z - from.z) * k,
      );
      t.group.scale.setScalar(scale0 + (to.scale - scale0) * k);
    });
  }

  /**
   * Marche case par case le long du chemin validé par ludo-core (un petit saut par case, on peut
   * compter les cases). Le trajet n'est jamais interrompu. Avec « réduire les animations » :
   * le pion s'efface et réapparaît directement à l'arrivée.
   */
  private async walk(
    t: TokenMesh,
    color: LudoColor,
    token: number,
    path: TokenPosition[],
    state: LudoGameState,
  ): Promise<void> {
    const final = this.targetOf(state, color, token);
    if (this.stage.reducedMotion) {
      await this.pop(t, 1, 0.05, 120);
      t.group.position.set(final.x, 0, final.z);
      await this.pop(t, 0.05, final.scale, 120);
      play('place');
      return;
    }
    for (let i = 0; i < path.length; i++) {
      const pos = path[i] as TokenPosition;
      const last = i === path.length - 1;
      const step = last ? final : { ...toWorld(gridPointOf(color, token, pos)), scale: 1 };
      await this.hop(t, step, this.t.stepMs, STEP_LIFT);
      play('step');
    }
  }

  /** Changement d'échelle court (apparition / disparition). */
  private pop(t: TokenMesh, from: number, to: number, ms: number): Promise<void> {
    return this.stage.tweens.run(ms, (k) => t.group.scale.setScalar(from + (to - from) * k));
  }

  /** Retour d'un pion pris dans son écurie : il réapparaît en grandissant à sa place. */
  private async appear(t: TokenMesh, at: { x: number; z: number; scale: number }): Promise<void> {
    t.group.position.set(at.x, 0, at.z);
    t.group.scale.setScalar(0.05);
    await this.stage.tweens.run(
      this.stage.reducedMotion ? 0 : this.t.appearMs,
      (k) => t.group.scale.setScalar(0.05 + (at.scale - 0.05) * k),
      easeOutCubic,
    );
  }

  /** Pion pris : il s'élève et s'efface, puis le recalage le replace dans son écurie. */
  private async vanish(t: TokenMesh): Promise<void> {
    const original = t.body.material as MeshStandardMaterial;
    const fading = original.clone();
    fading.transparent = true;
    this.fadeMaterials.add(fading);
    t.body.material = fading;
    const y0 = t.group.position.y;
    await this.stage.tweens.run(this.stage.reducedMotion ? 0 : this.t.vanishMs, (k) => {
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
    this.stage.markDirty();
  }

  // -------------------------------------------------------------------------
  // Rendu

  private texture(canvas: HTMLCanvasElement): CanvasTexture {
    const t = new CanvasTexture(canvas);
    t.colorSpace = SRGBColorSpace;
    this.owned.push(t);
    return t;
  }

  // -------------------------------------------------------------------------
  // Entrées : le stage détecte les taps (un glissement est ignoré) ; dé ou pion touché.

  private onTap(clientX: number, clientY: number): void {
    const bodies = [...this.tokens.values()].map((t) => t.body);
    const hit = this.stage.raycast(clientX, clientY, [this.die, ...bodies]);
    if (!hit) return;
    if (hit.object === this.die) this.onDieClick();
    else this.onTokenClick(hit.object.userData as TokenRef);
  }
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

/** Centre (monde) du quartier 6 × 6 d'une écurie. */
function yardCenter(color: LudoColor): { x: number; z: number } {
  const [ox, oy] = YARD_ORIGIN[color];
  return toWorld({ x: ox + 3, y: oy + 3 });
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

import { getStudioStyle } from '../scene/studio-style';
import { studioDie } from './studio-die';
import { studioToken } from './studio-token';
import { palettes } from './studio-yard';
import { SOFT } from '../scene/soft-light';
import {
  Color,
  AdditiveBlending,
  BoxGeometry,
  CanvasTexture,
  CircleGeometry,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  RingGeometry,
  SRGBColorSpace,
  Sprite,
  SpriteMaterial,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three';
import { dieFlight, captureHeight } from './trajectory';
import { createTokenBodyGeometry, tokenProfile } from './token-body';
import { skinMaterial, tinted } from '../scene/skin-material';
import {
  COLORS,
  finishedCount,
  hunterRank,
  type LudoColor,
  type LudoEvent,
  type LudoGameState,
  type TokenPosition,
  type TokenRef,
} from '@jeux/ludo-core';
import type { BoardMotif, HunterStyle, MatStyle, ParticleStyle } from '../cosmetics/store';
import { boardMaterial } from '../scene/board-motif';
import { HunterMarks, hunterTrail, rankLossBurst } from './hunter-marks';
import { haptic } from '../ui/haptics';
import { BoardStage } from '../scene/board-stage';
import { cancelEffect, noteEffect, noteTap, setProbeTarget } from '../scene/probe';
import { FxLayer, type FxOwner } from '../scene/effects';
import { showMomentBanner } from '../scene/moment-banner';
import { punch } from '../scene/motion';
import { StageTension } from '../scene/tension';
import {
  ComboTracker,
  comboLabel,
  finishLabel,
  fireworkStyle,
  shardsStyle,
  tenseColors,
  victoryStyle,
  winLabel,
} from './moments';
import { getRenderer } from '../scene/renderer';
import { easeInOutCubic } from '../scene/tween';
import { play } from '../ui/sound';
import {
  LUDO_COLORS,
  LUDO_COLORS_ACTIVE,
  LUDO_PAPER,
  drawDieFace,
  drawImpactIcon,
  drawLudoBoard,
  drawStackBadge,
  drawTokenLabel,
} from './board-texture';
import { GRID, YARD_ORIGIN, cellKey, gridPointOf, toWorld } from './layout';
import { NORMAL_TIMINGS, enterMs, walkMs, type LudoTimings } from './timing';

/**
 * Vue 3D du Ludo. Elle n'applique aucune règle : elle consomme la file `events` d'un état déjà
 * validé par ludo-core (lancer, sortie, déplacement, prise), anime chaque événement dans l'ordre,
 * puis recale tous les pions sur l'état. L'animation est un état d'UI (`busy`), jamais une phase
 * du moteur de règles.
 *
 * Un pion avance case par case le long du chemin fourni par l'événement `move` (on peut compter
 * les cases) ; un pion pris rejoint son écurie en un saut.
 */

export interface LudoViewOptions {
  /** Squelette du plateau jusqu'à la première image (false : aucun, pour le banc d'essai). */
  skeleton?: boolean;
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
  board?: { paper: string; base: string; motif?: BoardMotif } | null;
  tokens?: Partial<Record<LudoColor, MatStyle | null>>;
  dice?: { body: string; pip: string; edge?: string; glow?: string } | null;
  ownColors: LudoColor[];
  aura?: ParticleStyle | null;
  trail?: ParticleStyle | null;
  finisher?: ParticleStyle | null;
  /** Rang de chasseur (Lot 3) : forme évoluée des pions de chaque couleur (skin équipé). */
  hunters?: Partial<Record<LudoColor, HunterStyle | null>>;
}

interface TokenMesh {
  group: Group;
  body: Mesh;
  /** Zone tactile agrandie (invisible) : viser au doigt sur la vue inclinée. */
  hit: Mesh;
  ref: TokenRef;
}

/** Pion jouable : où il irait (cases traversées) et s'il prendrait un pion (aperçu du trajet). */
export interface SelectableToken {
  ref: TokenRef;
  path: TokenPosition[];
  captures: boolean;
}

/**
 * Azimut de la caméra qui met l'écurie d'une couleur en bas à gauche, juste devant le joueur
 * (0 : vue d'origine, Bleu devant). Rotation côté client seulement.
 */
export const FACING_THETA: Readonly<Record<LudoColor, number>> = {
  blue: 0,
  red: -Math.PI / 2,
  green: Math.PI,
  yellow: Math.PI / 2,
};

/** Générateur pseudo-aléatoire déterministe (mulberry32) : même graine, même lancer partout. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const BOARD_EXTENT = GRID + 1.2;
const DEFAULT_PHI = 0.62;
export const DIE_SIZE = 0.8;
const STEP_LIFT = 0.35;
/** Du centre d'une écurie (à 4,5 du centre) jusqu'au-delà du cadre du plateau (bord à 8,1). */
const DIE_ANCHOR_OFFSET = 4.6;
/** Halo de l'écurie active : cadre carré net, et un cadre plus large et plus pâle (lueur). */
const HALO_FRAMES: readonly { inner: number; outer: number; opacity: number }[] = [
  { inner: 2.62, outer: 2.92, opacity: 0.95 },
  { inner: 2.3, outer: 2.62, opacity: 0.35 },
];

/** Faces du dé dans l'ordre des matériaux de BoxGeometry : +x, -x, +y, -y, +z, -z. */
export const DIE_FACES: readonly { value: number; normal: Vector3 }[] = [
  { value: 3, normal: new Vector3(1, 0, 0) },
  { value: 4, normal: new Vector3(-1, 0, 0) },
  { value: 1, normal: new Vector3(0, 1, 0) },
  { value: 6, normal: new Vector3(0, -1, 0) },
  { value: 2, normal: new Vector3(0, 0, 1) },
  { value: 5, normal: new Vector3(0, 0, -1) },
];

export class LudoView {
  /** Pion touché ; true si le tap est pris en compte (le pion va jouer). */
  onTokenClick: (ref: TokenRef) => boolean = () => false;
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
  private readonly glowGeo: BufferGeometry;
  private readonly glowMat: MeshBasicMaterial;
  private selectable: SelectableToken[] = [];
  private stopPulse: (() => void) | null = null;
  /** Pions empilés : pastille « ×2 », « ×3 » au-dessus de la case. */
  private readonly badges = new Group();
  private readonly badgeMats = new Map<number, SpriteMaterial>();
  /** Aperçu du trajet d'un pion jouable (survol, appui long, focus clavier). */
  private readonly previewGroup = new Group();
  private readonly dotGeo: BufferGeometry;
  private readonly dotMat: MeshBasicMaterial;
  private readonly impactMat: SpriteMaterial;
  private previewed: string | null = null;
  /** Azimut de la vue (plateau tourné vers un joueur). */
  private theta = 0;
  private readonly halo = new Group();
  private readonly haloMats: MeshBasicMaterial[] = [];
  /** Durées des animations (normales, ou réduites par « Animations rapides »). */
  private t: Readonly<LudoTimings> = NORMAL_TIMINGS;
  private readonly fadeMaterials = new Set<Material>();

  private queue: Promise<void> = Promise.resolve();
  private pending = 0;
  /** Doigt posé sur le plateau (tactile). */
  private touchDown = false;
  /** Pion jouable montré par un appui long : lever le doigt dessus le joue (un seul geste). */
  private pressed: TokenRef | null = null;
  private readonly container: HTMLElement;
  private lastSeq: number;
  /** Dernier état recalé à l'écran (éventail des piles). */
  private synced: LudoGameState | null = null;
  /**
   * Pile ouverte en éventail (clé de case) : un tap sur une pile mêlant un pion jouable et
   * d'autres pions l'écarte, pour que le tap suivant vise le bon pion (Lot 2a).
   */
  private fanned: string | null = null;
  private fanTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  /** Valeur actuellement montrée par le dé. */
  private dieValue: number | null = null;
  private readonly look: LudoLook;
  private readonly fx: FxLayer;
  private benchTimer: number | undefined;
  /** Rang de chasseur : marques des pions (lueur, aura, forme évoluée, pastille). */
  private readonly hunters: HunterMarks;
  private stopHunterTicker: (() => void) | null = null;
  /** Moments forts (Lot 4) : séries de prises, tension du dernier pion. */
  private readonly combo = new ComboTracker();
  private banner?: HTMLElement;
  private readonly tension: StageTension;
  private tense: LudoColor[] = [];

  constructor(container: HTMLElement, initial: LudoGameState, options: LudoViewOptions) {
    this.lastSeq = initial.nextSeq - 1; // on n'anime pas l'historique d'une partie reprise
    this.look = options.look ?? { ownColors: [] };
    this.container = container;
    // Peut lever RendererUnavailableError (WebGL indisponible).
    this.stage = new BoardStage(container, {
      boardRadius: 9.4,
      halfExtent: BOARD_EXTENT / 2,
      phi: DEFAULT_PHI,
      target: new Vector3(0, -0.6, 0.3),
      reducedMotion: options.reducedMotion,
      skeleton: options.skeleton === false ? undefined : 'ludo',
    });
    this.stage.onTap = (x, y) => this.onTap(x, y);
    this.fx = new FxLayer(this.stage.scene, this.stage.tweens, () => this.stage.reducedMotion);
    this.hunters = new HunterMarks((c) => this.look.hunters?.[c]);
    const renderer = getRenderer();

    const hemi = new HemisphereLight(0xfff6e8, 0x1a1c22, SOFT.ambient);
    this.stage.scene.add(hemi);
    const key = new DirectionalLight(0xffffff, SOFT.key);
    this.tension = new StageTension(this.stage, [
      { light: hemi, base: SOFT.ambient },
      { light: key, base: SOFT.key },
    ]);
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
    // Lot 4 : motif du plateau équipé (wax…) imprimé par le shader sur le papier des écuries.
    const topMat = boardMaterial(
      boardTex,
      0.8,
      this.look.board?.motif,
      'ludo',
      { extent: GRID },
      this.paper ?? LUDO_PAPER,
    );
    const baseGeo = new BoxGeometry(BOARD_EXTENT, 0.4, BOARD_EXTENT).translate(0, -0.22, 0);
    const studio = getStudioStyle();
    const baseMat = new MeshStandardMaterial({
      color: this.look.board?.base ?? (studio.ludo === 'catalogue' ? 0x3a2a1f : palettes[studio.ludo].frame),
      roughness: 0.8,
    });
    const top = new Mesh(topGeo, topMat);
    top.receiveShadow = this.stage.shadows;
    this.stage.scene.add(top, new Mesh(baseGeo, baseMat));
    this.owned.push(topGeo, topMat, baseGeo, baseMat);

    // Pions : une géométrie par silhouette, une étiquette par pion.
    const model = studio.token !== 'catalogue' && options.present.some((c) => !this.look.tokens?.[c])
      ? studioToken(studio.token) : null;
    if (model) this.owned.push(model.body, model.trim, model.material);
    const bodies = new Map<string, BufferGeometry>();
    const labelGeo = createTokenLabelGeometry();
    // Zone tactile : un cylindre invisible plus large et plus haut que le pion.
    const hitGeo = new CylinderGeometry(0.46, 0.46, 1.1, 12).translate(0, 0.55, 0);
    const hitMat = new MeshBasicMaterial({ visible: false });
    this.owned.push(labelGeo, hitGeo, hitMat);
    for (const color of options.present) {
      const st = this.look.tokens?.[color];
      const custom = st ? null : model;
      const profile = tokenProfile(st);
      let bodyGeo = custom?.body ?? bodies.get(profile);
      if (!bodyGeo) {
        bodyGeo = createTokenBodyGeometry(st);
        bodies.set(profile, bodyGeo);
        this.owned.push(bodyGeo);
      }
      const bodyMat = skinMaterial(st, LUDO_COLORS[color], { roughness: 0.45, metalness: 0 });
      this.restEmissive(bodyMat, color);
      this.tokenMaterials.set(color, bodyMat);
      this.owned.push(bodyMat);
      for (let token = 0; token < 4; token++) {
        // Lettre et numéro sur le dessus (R1…R4), comme dans la liste des pions jouables.
        const labelCanvas = document.createElement('canvas');
        drawTokenLabel(labelCanvas, color, token);
        const labelMat = new MeshBasicMaterial({ map: this.texture(labelCanvas) });
        this.owned.push(labelMat);
        const group = new Group();
        const body = new Mesh(bodyGeo, bodyMat);
        body.userData = { color, token };
        body.castShadow = this.stage.shadows;
        const hit = new Mesh(hitGeo, hitMat);
        hit.userData = { color, token };
        const label = new Mesh(labelGeo, labelMat);
        if (custom) {
          const trim = new Mesh(custom.trim, custom.material);
          trim.castShadow = this.stage.shadows;
          group.add(trim);
          label.scale.setScalar(0.82);
          label.position.set(0.286, -0.235, 0.301);
        }
        group.add(body, label, hit);
        this.stage.scene.add(group);
        this.tokens.set(`${color}:${token}`, { group, body, hit, ref: { color, token } });
      }
    }

    // Marqueurs des pions jouables : anneau blanc (forme, pas seulement une couleur) sur un halo
    // lumineux de la couleur du joueur, qui pulse doucement.
    this.markerGeo = new RingGeometry(0.36, 0.47, 32).rotateX(-Math.PI / 2);
    this.markerMat = new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95 });
    this.glowGeo = new CircleGeometry(0.62, 32).rotateX(-Math.PI / 2);
    this.glowMat = new MeshBasicMaterial({
      transparent: true,
      opacity: 0.55,
      blending: AdditiveBlending,
      depthWrite: false,
    });
    this.owned.push(this.markerGeo, this.markerMat, this.glowGeo, this.glowMat);
    this.stage.scene.add(this.markers);

    // Aperçu du trajet : points lumineux sur les cases traversées, anneau à l'arrivée.
    this.dotGeo = new CircleGeometry(0.16, 20).rotateX(-Math.PI / 2);
    this.dotMat = new MeshBasicMaterial({
      color: 0xfff3b0,
      transparent: true,
      opacity: 0.9,
      blending: AdditiveBlending,
      depthWrite: false,
    });
    const impactCanvas = document.createElement('canvas');
    drawImpactIcon(impactCanvas);
    this.impactMat = new SpriteMaterial({ map: this.texture(impactCanvas), depthTest: false });
    this.owned.push(this.dotGeo, this.dotMat, this.impactMat);
    this.stage.scene.add(this.previewGroup, this.badges);
    this.stage.onPreview = (x, y) => this.onPointerPreview(x, y);
    this.stage.onPreviewEnd = () => this.preview(null);
    // Phase de capture : vu avant le stage, qui efface l'aperçu au relâché d'un appui long.
    container.addEventListener('pointerdown', this.onTouchDown, true);
    container.addEventListener('pointerup', this.onTouchUp, true);
    container.addEventListener('pointercancel', this.onTouchCancel, true);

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

    // Le dé équipé ou en essai garde sa texture. Le studio utilise le même pivot.
    const dieModel =
      !this.look.dice && studio.die !== 'catalogue' ? studioDie(studio.die, DIE_SIZE) : null;
    const dieGeo = dieModel?.geometry ?? new BoxGeometry(DIE_SIZE, DIE_SIZE, DIE_SIZE);
    const dieMats =
      dieModel?.materials ??
      DIE_FACES.map((f) => {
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
    // Sonde de réactivité : point écran d'un pion (« red-0 » : couleur-numéro) pour les tests.
    setProbeTarget({ point: (key) => this.tokenClientPoint(key) });
  }

  /** Point client (fenêtre) du dessus d'un pion, clé « couleur-numéro » (null si inconnu). */
  tokenClientPoint(key: string): { x: number; y: number } | null {
    const t = this.tokens.get(key.replace('-', ':'));
    if (!t) return null;
    const p = t.group.position;
    return this.stage.clientPoint(p.x, p.y + 0.3 * t.group.scale.y, p.z);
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

  /**
   * Affiche un nouvel état : anime les événements nouveaux, dans l'ordre, puis recale.
   * `live` faux (rattrapage décidé par le bus d'événements : reconnexion, arrière-plan) : recale
   * directement, sans animation, son ni effet.
   */
  update(state: LudoGameState, live = true): void {
    const fresh = live ? state.events.filter((e) => e.seq > this.lastSeq) : [];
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
        // File vide : un tap qui a passé les animations ne s'applique pas au coup suivant.
        if (this.pending === 0) this.stage.tweens.resume();
      });
  }

  /**
   * Met en évidence les pions jouables : halo de la couleur du joueur, anneau blanc, léger rebond
   * (immobiles si « Réduire les mouvements »). Chaque pion porte son trajet pour l'aperçu.
   */
  setSelectable(items: SelectableToken[]): void {
    this.stopPulse?.();
    this.stopPulse = null;
    for (const t of this.tokens.values()) t.group.position.y = 0;
    this.selectable = items;
    this.preview(null);
    this.markers.clear();
    const color = items[0]?.ref.color;
    if (color) this.glowMat.color.set(LUDO_COLORS_ACTIVE[color]);
    const moving: TokenMesh[] = [];
    // Prise possible (Lot 2a) : l'icône d'impact reste sur la case d'arrivée pendant tout le
    // choix, sans attendre le survol ou l'appui long.
    for (const item of items) {
      const landing = item.path.at(-1);
      if (!item.captures || landing === undefined) continue;
      const at = toWorld(gridPointOf(item.ref.color, item.ref.token, landing));
      const icon = new Sprite(this.impactMat);
      icon.position.set(at.x, 1.15, at.z);
      icon.scale.setScalar(0.6);
      icon.renderOrder = 3;
      this.markers.add(icon);
    }
    for (const { ref } of items) {
      const t = this.tokens.get(`${ref.color}:${ref.token}`);
      if (!t) continue;
      moving.push(t);
      const glow = new Mesh(this.glowGeo, this.glowMat);
      const ring = new Mesh(this.markerGeo, this.markerMat);
      for (const m of [glow, ring]) {
        m.position.set(t.group.position.x, 0.012, t.group.position.z);
        m.renderOrder = 1;
        this.markers.add(m);
      }
    }
    if (moving.length > 0 && !this.stage.reducedMotion) {
      const t0 = performance.now();
      this.stopPulse = this.stage.addTicker((now) => {
        const k = (now - t0) / 1000;
        // Rebond léger (un saut par seconde environ), décalé d'un pion à l'autre.
        moving.forEach((t, i) => {
          t.group.position.y = 0.14 * Math.abs(Math.sin(k * Math.PI * 1.1 + i * 0.7));
        });
        this.glowMat.opacity = 0.4 + 0.25 * Math.sin(k * Math.PI * 2);
      });
    } else {
      this.glowMat.opacity = 0.55;
    }
    this.stage.markDirty();
  }

  /**
   * Aperçu du trajet d'un pion jouable (null : rien) : points sur les cases traversées, anneau à
   * l'arrivée, et icône d'impact si le coup prend un pion.
   */
  preview(ref: TokenRef | null): void {
    const key = ref ? `${ref.color}:${ref.token}` : null;
    if (key === this.previewed) return;
    this.previewed = key;
    this.previewGroup.clear();
    const item = ref
      ? this.selectable.find((s) => s.ref.color === ref.color && s.ref.token === ref.token)
      : undefined;
    if (item) {
      const { color, token } = item.ref;
      item.path.forEach((pos, i) => {
        const at = toWorld(gridPointOf(color, token, pos));
        const last = i === item.path.length - 1;
        const m = new Mesh(
          last ? this.markerGeo : this.dotGeo,
          last ? this.markerMat : this.dotMat,
        );
        m.position.set(at.x, 0.016, at.z);
        m.renderOrder = 2;
        this.previewGroup.add(m);
        if (last && item.captures) {
          const icon = new Sprite(this.impactMat);
          icon.position.set(at.x, 1.15, at.z);
          icon.scale.setScalar(0.7);
          icon.renderOrder = 3;
          this.previewGroup.add(icon);
        }
      });
    }
    this.stage.markDirty();
  }

  /** Oriente le plateau : l'écurie de `color` en bas, devant le joueur (null : vue d'origine). */
  setOrientation(color: LudoColor | null, animate: boolean): Promise<void> {
    const theta = color ? FACING_THETA[color] : 0;
    if (theta === this.theta) return Promise.resolve();
    this.theta = theta;
    // Les lettres (écuries, dessus des pions) restent droites pour ce joueur.
    for (const t of this.tokens.values()) t.group.rotation.y = theta;
    drawLudoBoard(this.boardCanvas, this.present, this.active ?? null, this.paper, theta);
    this.boardTexture.needsUpdate = true;
    return this.stage.setTheta(theta, animate ? 700 : 0);
  }

  /**
   * Met en avant le joueur qui a la main : sa couleur devient intense et lumineuse sur le
   * plateau, avec un contour brillant autour de son écurie, et ses pions s'illuminent.
   * Les autres couleurs sont atténuées. Null : couleurs normales.
   */
  setActivePlayer(color: LudoColor | null): void {
    if (color === this.active) return;
    this.active = color;
    drawLudoBoard(this.boardCanvas, this.present, color, this.paper, this.theta);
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
      mat.color.copy(this.tokenColor(c, on));
      if (on) {
        mat.emissive.set(LUDO_COLORS_ACTIVE[c]);
        mat.emissiveIntensity = 0.45 * SOFT.glow;
      } else {
        this.restEmissive(mat, c);
      }
    }
    this.stage.markDirty();
  }

  private get paper(): string | undefined {
    return this.look.board?.paper;
  }

  /**
   * Couleur du corps d'un pion (au repos ou au tour de son joueur) : celle de l'équipe, passée par
   * la teinte du skin (nacre…). Sans cela, chaque changement de tour effaçait la teinte du skin.
   */
  private tokenColor(color: LudoColor, active: boolean): Color {
    const st = this.look.tokens?.[color];
    const base = active ? LUDO_COLORS_ACTIVE[color] : LUDO_COLORS[color];
    return st?.color && !active ? new Color(st.color) : tinted(base, st?.tint);
  }

  /** Lueur « au repos » d'un pion : celle de son skin, sinon aucune. */
  private restEmissive(mat: MeshStandardMaterial, color: LudoColor): void {
    const st = this.look.tokens?.[color];
    mat.emissive.set(st?.emissive ?? '#000000');
    mat.emissiveIntensity = st?.emissive ? (st.emissiveIntensity ?? 0.2) * SOFT.glow : 0;
  }

  /** Bande du bas réservée au panneau de fin (Lot 2c) : le plateau se cadre au-dessus. */
  setBottomInset(px: number): void {
    this.stage.setBottomInset(px);
  }

  setReducedMotion(reduced: boolean): void {
    this.stage.reducedMotion = reduced;
    this.refreshHunterTicker();
  }

  /** Rythme des animations (option « Animations rapides ») : vaut pour les prochains événements. */
  setTimings(timings: Readonly<LudoTimings>): void {
    this.t = timings;
  }

  /**
   * Point juste au-delà du bord du plateau, en face de l'écurie d'une couleur, en pixels sur le
   * plateau : là où flotte le bouton du dé, sans cacher les pions. `outward` choisit le bord à
   * l'écran : haut ou bas (`z`, portrait), gauche ou droite (`x`, paysage) — le plateau peut être
   * tourné, on choisit donc le côté du plateau qui part dans cette direction à l'écran.
   */
  yardScreenPoint(color: LudoColor, outward: 'x' | 'z'): { x: number; y: number } | null {
    const c = yardCenter(color);
    const center = this.stage.project(c.x, 0, c.z);
    const alongX = this.stage.project(c.x + Math.sign(c.x) * DIE_ANCHOR_OFFSET, 0, c.z);
    const alongZ = this.stage.project(c.x, 0, c.z + Math.sign(c.z) * DIE_ANCHOR_OFFSET);
    if (!center || !alongX || !alongZ) return alongX ?? alongZ;
    const lean = (p: { x: number; y: number }): number =>
      outward === 'z'
        ? Math.abs(p.y - center.y) - Math.abs(p.x - center.x)
        : Math.abs(p.x - center.x) - Math.abs(p.y - center.y);
    return lean(alongX) >= lean(alongZ) ? alongX : alongZ;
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
        tick % 3 === 0 ? 'finisher' : 'aura',
      );
      this.stage.markDirty();
    }, 250);
  }

  dispose(): void {
    if (this.benchTimer !== undefined) window.clearInterval(this.benchTimer);
    if (this.disposed) return;
    this.disposed = true;
    setProbeTarget(null);
    clearTimeout(this.fanTimer);
    this.container.removeEventListener('pointerdown', this.onTouchDown, true);
    this.container.removeEventListener('pointerup', this.onTouchUp, true);
    this.container.removeEventListener('pointercancel', this.onTouchCancel, true);
    this.stopPulse?.();
    this.stopHunterTicker?.();
    this.hunters.dispose();
    this.fx.dispose();
    this.stage.dispose();
    for (const m of this.fadeMaterials) m.dispose();
    for (const o of this.owned) o.dispose();
    this.tokens.clear();
  }

  // -------------------------------------------------------------------------
  // Animations d'événements

  // En mode rapide, le moment suivant remplace la bannière encore visible.
  private celebrate(color: LudoColor, label: string): void {
    this.banner?.remove();
    this.banner = showMomentBanner(this.stage, label, LUDO_COLORS_ACTIVE[color]);
  }

  private async animate(event: LudoEvent, state: LudoGameState): Promise<void> {
    const combo = this.combo.see(event);
    switch (event.type) {
      case 'roll':
        // Tension : le joueur dont le dernier pion touche au but lance, battement sourd.
        if (this.tense.includes(event.color)) play('heartbeat');
        await this.rollDie(event.color, event.value, event.seed);
        return;
      case 'enter': {
        const t = this.tokens.get(`${event.color}:${event.token}`);
        if (!t) return;
        const to = this.targetOf(state, event.color, event.token);
        noteEffect('move'); // sonde : le pion part (seulement si un tap l'a demandé)
        await this.hop(t, to, this.stage.reducedMotion ? 0 : enterMs(this.t), 0.8);
        play('place');
        // Sortie avec un 6 : petit flash à la couleur du joueur (coupé en mode réduit).
        this.fx.flash(to, LUDO_COLORS_ACTIVE[event.color], this.owner(event.color), 1.1);
        return;
      }
      case 'move': {
        const t = this.tokens.get(`${event.color}:${event.token}`);
        if (!t) return;
        const ms = walkMs(event.path.length, this.t);
        const key = `${event.color}:${event.token}`;
        if (this.mine(event.color) && this.look.trail) {
          // Traînée (cosmétique) derrière MES pions.
          this.fx.trail(() => t.group.position.clone(), this.look.trail, ms);
        } else if (this.hunters.rankOf(key) >= 3) {
          // Rang de chasseur 3 : traînée dans l'accent de sa forme, pour tous les joueurs.
          const style = hunterTrail(this.look.hunters?.[event.color]);
          this.fx.trail(() => t.group.position.clone(), style, ms);
        }
        noteEffect('move'); // sonde : le pion part (seulement si un tap l'a demandé)
        await this.walk(t, event.color, event.token, event.path, state);
        return;
      }
      case 'capture': {
        const hunter = this.tokens.get(`${event.color}:${event.token}`);
        const at = hunter?.group.position;
        if (at) {
          // Impact : éclats à la couleur du capteur, pour tous (jeu de base).
          this.fx.burst(
            { x: at.x, y: 0, z: at.z },
            shardsStyle(event.color),
            'moment',
            this.owner(event.color),
          );
          if (this.mine(event.color)) {
            // Aura de prise (cosmétique) : la règle de prise, elle, est inchangée.
            this.fx.burst({ x: at.x, y: 0, z: at.z }, this.look.aura ?? null);
          }
        }
        if (hunter) void this.punchToken(hunter);
        if (combo >= 2) {
          // Série de prises : « Combo ×N » (le texte dit tout, la couleur n'est qu'un liseré).
          this.celebrate(event.color, comboLabel(combo));
          play('combo', 0.05);
        }
        play('capture');
        // Le pion pris rentre à son écurie par un grand saut (on voit où il retourne). S'il avait
        // un rang de chasseur, il le perd sous nos yeux : ses marques éclatent à sa couleur.
        await Promise.all(
          event.captured.map(async (c) => {
            const t = this.tokens.get(`${c.color}:${c.token}`);
            if (!t) return;
            this.loseRank(t);
            await this.sendHome(t, this.targetOf(state, c.color, c.token));
          }),
        );
        await this.gainRank(event.color, event.token, state);
        return;
      }
      case 'finish': {
        // Le coup gagnant déclenche déjà la célébration centrale, même en mode rapide.
        if (state.winner === event.color) return;
        this.celebrate(event.color, finishLabel(event.color, finishedCount(state, event.color)));
        play('finish');
        const t = this.tokens.get(`${event.color}:${event.token}`);
        if (!t) return;
        const p = t.group.position;
        // Feu d'artifice discret à l'arrivée (jeu de base, pour tous) : rien n'attend sa fin.
        this.fx.burst(
          { x: p.x, y: 0.5, z: p.z },
          fireworkStyle(event.color),
          'moment',
          this.owner(event.color),
        );
        if (this.mine(event.color)) {
          // Finisher (cosmétique) à l'arrivée d'un pion.
          this.fx.burst({ x: p.x, y: 0.2, z: p.z }, this.look.finisher ?? null, 'finisher');
        }
        return;
      }
      case 'game-won': {
        this.celebrate(event.color, winLabel(event.color));
        // Victoire : le finisher du gagnant (cosmétique s'il en a un, sinon celui du jeu de base)
        // au centre du plateau, un flash et quatre notes. Rien n'attend sa fin.
        const owner = this.owner(event.color);
        const style =
          (this.mine(event.color) ? this.look.finisher : null) ?? victoryStyle(event.color);
        this.fx.burst({ x: 0, y: 0.4, z: 0 }, style, 'finisher', owner);
        this.fx.flash({ x: 0, z: 0 }, LUDO_COLORS_ACTIVE[event.color], owner, 3);
        play('win');
        return;
      }
      default:
        return;
    }
  }

  /** Pion pris : ses marques de rang éclatent (rien en mode réduit, où elles disparaissent). */
  private loseRank(t: TokenMesh): void {
    const key = `${t.ref.color}:${t.ref.token}`;
    const rank = this.hunters.rankOf(key);
    if (rank === 0) return;
    const p = t.group.position;
    this.fx.burst({ x: p.x, y: 0.3, z: p.z }, rankLossBurst(t.ref.color, rank), 'finisher');
    play('rank-lost');
    this.hunters.set(key, t.group, t.ref.color, 0);
    this.refreshHunterTicker();
  }

  /**
   * Montée de rang du pion qui vient de prendre : marques posées, son ascendant, vibration légère
   * (mes pions seulement) et courte pause visuelle (moins de 0,4 s, sautée en mode réduit).
   */
  private async gainRank(color: LudoColor, token: number, state: LudoGameState): Promise<void> {
    const key = `${color}:${token}`;
    const t = this.tokens.get(key);
    if (!t) return;
    const before = this.hunters.rankOf(key);
    const after = hunterRank(state, color, token);
    if (after <= before) return;
    this.hunters.set(key, t.group, color, after);
    this.refreshHunterTicker();
    play('rank-up');
    if (this.mine(color)) haptic(25);
    this.stage.markDirty();
    if (this.stage.reducedMotion) return;
    const s = t.group.scale.x;
    await this.pop(t, s, s * 1.28, 140);
    await this.pop(t, s * 1.28, s, 180);
  }

  /** L'aura et la forme évoluée tournent doucement (jamais en mode réduit). */
  private refreshHunterTicker(): void {
    const wanted = this.hunters.animated && !this.stage.reducedMotion;
    if (wanted && !this.stopHunterTicker) {
      this.stopHunterTicker = this.stage.addTicker((now) => this.hunters.tick(now));
    } else if (!wanted && this.stopHunterTicker) {
      this.stopHunterTicker();
      this.stopHunterTicker = null;
    }
  }

  private mine(color: LudoColor): boolean {
    return this.look.ownColors.includes(color);
  }

  /** Mes effets passent avant ceux des adversaires (pool d'effets plafonné). */
  private owner(color: LudoColor): FxOwner {
    return this.mine(color) ? 'me' : 'other';
  }

  /** Impact du pion qui prend : il s'écrase, s'étire et se pose (courbes communes). */
  private punchToken(t: TokenMesh): Promise<void> {
    if (this.stage.reducedMotion) return Promise.resolve();
    const s = t.group.scale.x;
    return this.stage.tweens.run(
      280,
      (k) => {
        const p = punch(k, 0.18);
        t.group.scale.set(s * p.xz, s * p.y, s * p.xz);
      },
      (x) => x,
    );
  }

  /**
   * Tension : le dernier pion d'un joueur est à une case de la maison. La lumière se resserre ;
   * un battement sourd quand elle commence (puis à chaque lancer de ce joueur).
   */
  private updateTension(state: LudoGameState): void {
    const tense = state.winner === null ? tenseColors(state) : [];
    this.tense = tense;
    if (this.tension.set(tense.length > 0)) play('heartbeat');
  }

  /**
   * Lancer du dé (animation scriptée, pas de moteur physique) : le dé part du côté du joueur,
   * tombe en roulant dans le sens de sa trajectoire, rebondit trois fois en perdant de la hauteur,
   * glisse et s'immobilise à un endroit et sous un angle différents à chaque lancer.
   * La valeur a été tirée AVANT par ludo-core : l'orientation finale est calculée pour la montrer,
   * jamais l'inverse.
   */
  private async rollDie(color: LudoColor, value: number, seed?: number): Promise<void> {
    // Dé partagé : la graine tirée avec la valeur fixe toute la trajectoire. Tous les appareils
    // voient donc le même lancer, guidé vers la face déjà tirée (pas de simulation physique).
    const random = seed === undefined ? Math.random : seededRandom(seed);
    const up = new Vector3(0, 1, 0);
    // Arrivée au centre, sans recouvrir les pions arrivés sur les triangles.
    const end = new Vector3((random() - 0.5) * 0.7, 0, (random() - 0.5) * 0.7);
    // Départ : au-dessus du plateau, entre l'écurie du joueur et le centre.
    const [ox, oy] = YARD_ORIGIN[color];
    const yard = toWorld({ x: ox + 3, y: oy + 3 });
    const start = new Vector3(yard.x * 0.5, 0, yard.z * 0.5);
    const dir = new Vector3(end.x - start.x, 0, end.z - start.z).normalize();
    // Rouler « vers l'avant » : rotation autour de l'axe horizontal perpendiculaire au trajet.
    const rollAxis = new Vector3().crossVectors(up, dir).normalize();
    const wobbleAxis = new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize();
    const rollAngle = Math.PI * 2 * (2 + random() * 1.5);
    const wobbleAngle = (random() - 0.5) * Math.PI * 2;
    const target = dieQuaternion(value, random() * Math.PI * 2);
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
        const { travel, height } = dieFlight(t);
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
   * compter les cases). Une seule interpolation pour tout le trajet : sa durée totale est plafonnée
   * (`walkMs`) et ne s'allonge pas quand les images sont lentes. Le trajet n'est jamais
   * interrompu. Avec « réduire les animations », le pion rejoint directement l'arrivée.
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
      t.group.position.set(final.x, 0, final.z);
      t.group.scale.setScalar(final.scale);
      play('place');
      return;
    }
    const n = path.length;
    if (n === 0) return;
    const from = { x: t.group.position.x, z: t.group.position.z, scale: t.group.scale.x };
    const points = path.map((pos, i) =>
      i === n - 1 ? final : { ...toWorld(gridPointOf(color, token, pos)), scale: 1 },
    );
    let landed = 0;
    await this.stage.tweens.run(
      walkMs(n, this.t),
      (k) => {
        // Pas en cours (i) et avancement dans ce pas (u), chaque pas gardant son élan.
        const f = k * n;
        const i = Math.min(n - 1, Math.floor(f));
        const u = easeInOutCubic(Math.min(1, f - i));
        const a = i === 0 ? from : (points[i - 1] ?? from);
        const b = points[i] ?? final;
        t.group.position.set(
          a.x + (b.x - a.x) * u,
          Math.sin(Math.PI * u) * STEP_LIFT,
          a.z + (b.z - a.z) * u,
        );
        t.group.scale.setScalar(a.scale + (b.scale - a.scale) * u);
        // Un « tac » par case posée (un seul par image si plusieurs cases passent d'un coup).
        const done = Math.min(n, Math.floor(f + 1e-9));
        if (done > landed) {
          landed = done;
          play('step');
        }
      },
      (x) => x,
    );
  }

  /** Changement d'échelle court (apparition / disparition). */
  private pop(t: TokenMesh, from: number, to: number, ms: number): Promise<void> {
    return this.stage.tweens.run(ms, (k) => t.group.scale.setScalar(from + (to - from) * k));
  }

  /** Atterrissage à 80 % du temps disponible, sans délai supplémentaire. */
  private async sendHome(
    t: TokenMesh,
    home: { x: number; z: number; scale: number },
  ): Promise<void> {
    const ms = Math.min(this.t.vanishMs + this.t.appearMs, this.t.moveCapMs);
    if (this.stage.reducedMotion) {
      t.group.position.set(home.x, 0, home.z);
      t.group.scale.setScalar(home.scale);
      return;
    }
    const from = t.group.position.clone();
    const scale = t.group.scale.x;
    const dx = home.x - from.x;
    const dz = home.z - from.z;
    const distance = Math.hypot(dx, dz);
    let landed = false;
    await this.stage.tweens.run(
      ms,
      (k) => {
        const u = Math.min(1, k / 0.8);
        t.group.position.set(from.x + dx * u, captureHeight(k, distance), from.z + dz * u);
        t.group.scale.setScalar(scale + (home.scale - scale) * u);
        if (!landed && k >= 0.8) {
          landed = true;
          play('place');
        }
      },
      (k) => k,
    );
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
    for (const [cell, list] of groups) {
      const open = cell === this.fanned;
      list.forEach((item, i) => {
        const base = toWorld(gridPointOf(item.color, item.token, item.pos));
        const n = list.length;
        let dx = 0;
        let dz = 0;
        if (n > 1) {
          const a = (i / n) * Math.PI * 2 + Math.PI / 4;
          const r = open ? FAN_RADIUS : 0.2;
          dx = Math.cos(a) * r;
          dz = Math.sin(a) * r;
        }
        out.set(`${item.color}:${item.token}`, {
          x: base.x + dx,
          z: base.z + dz,
          scale: n > 1 ? (open ? FAN_SCALE : 0.72) : 1,
        });
      });
    }
    return out;
  }

  /** Recale tous les pions et le dé sur l'état validé (aucun état final caché). */
  private sync(state: LudoGameState): void {
    // Nouvel état : une pile ouverte en éventail se referme.
    this.synced = state;
    this.fanned = null;
    clearTimeout(this.fanTimer);
    const layout = this.layout(state);
    for (const [key, t] of this.tokens) {
      const target = layout.get(key);
      if (!target) continue;
      t.group.position.set(target.x, 0, target.z);
      t.group.scale.setScalar(target.scale);
      t.group.visible = true;
      this.hunters.set(key, t.group, t.ref.color, hunterRank(state, t.ref.color, t.ref.token));
    }
    this.refreshHunterTicker();
    this.updateTension(state);
    this.placeBadges(state);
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

  /** Pastille « ×N » au-dessus de chaque case du parcours qui porte plusieurs pions. */
  private placeBadges(state: LudoGameState): void {
    this.badges.clear();
    const cells = new Map<
      string,
      { pos: TokenPosition; color: LudoColor; token: number; n: number }
    >();
    for (const color of COLORS) {
      (state.tokens[color] ?? []).forEach((pos, token) => {
        if (pos === 'yard' || pos === 'finished') return;
        const k = cellKey(color, token, pos);
        const cell = cells.get(k);
        if (cell) cell.n++;
        else cells.set(k, { pos, color, token, n: 1 });
      });
    }
    for (const cell of cells.values()) {
      if (cell.n < 2) continue;
      const at = toWorld(gridPointOf(cell.color, cell.token, cell.pos));
      const badge = new Sprite(this.badgeMat(cell.n));
      badge.position.set(at.x, 0.95, at.z);
      badge.scale.set(0.62, 0.39, 1);
      badge.renderOrder = 3;
      this.badges.add(badge);
    }
  }

  private badgeMat(n: number): SpriteMaterial {
    let mat = this.badgeMats.get(n);
    if (!mat) {
      const canvas = document.createElement('canvas');
      drawStackBadge(canvas, n);
      mat = new SpriteMaterial({ map: this.texture(canvas), depthTest: false });
      this.badgeMats.set(n, mat);
      this.owned.push(mat);
    }
    return mat;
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
    const hits = this.stage.raycastAll(clientX, clientY, [this.die, ...this.hitTargets()]);
    const ref =
      hits[0]?.object === this.die
        ? null
        : this.pickToken(hits.map((h) => h.object.userData as TokenRef | undefined));
    if (ref && this.onTokenClick(ref)) {
      // Retour immédiat : le trajet du pion choisi (en ligne, avant la réponse du serveur).
      this.preview(ref);
      noteEffect('feedback');
      return;
    }
    // Pile mêlant un pion jouable et d'autres pions : le tap l'ouvre en éventail.
    const touched = hits[0]?.object.userData as TokenRef | undefined;
    const stack = touched && hits[0]?.object !== this.die ? this.stackWithPlayable(touched) : null;
    if (stack && stack !== this.fanned) {
      this.fan(stack);
      noteEffect('feedback');
      cancelEffect('move');
      return;
    }
    // Sonde : ce tap ne joue aucun pion.
    cancelEffect('feedback');
    cancelEffect('move');
    if (hits[0]?.object === this.die) this.onDieClick();
  }

  /** Clé de la case d'un pion si elle porte plusieurs pions dont au moins un jouable. */
  private stackWithPlayable(ref: TokenRef): string | null {
    const state = this.synced;
    if (!state || typeof ref.token !== 'number') return null;
    const pos = state.tokens[ref.color]?.[ref.token];
    if (pos === undefined || pos === 'yard' || pos === 'finished') return null;
    const key = cellKey(ref.color, ref.token, pos);
    let n = 0;
    let playable = false;
    for (const color of COLORS) {
      (state.tokens[color] ?? []).forEach((p, token) => {
        if (cellKey(color, token, p) !== key) return;
        n++;
        if (this.selectable.some((s) => s.ref.color === color && s.ref.token === token))
          playable = true;
      });
    }
    return n > 1 && playable ? key : null;
  }

  /** Ouvre une pile en éventail (ou referme avec null), le temps de viser un pion (4 s). */
  private fan(key: string | null): void {
    clearTimeout(this.fanTimer);
    const state = this.synced;
    if (!state || this.fanned === key) return;
    this.fanned = key;
    const layout = this.layout(state);
    const ms = this.stage.reducedMotion ? 0 : 180;
    for (const [k, t] of this.tokens) {
      const to = layout.get(k);
      if (!to) continue;
      const g = t.group;
      const from = { x: g.position.x, z: g.position.z, scale: g.scale.x };
      if (from.x === to.x && from.z === to.z && from.scale === to.scale) continue;
      void this.stage.tweens.run(ms, (u) => {
        g.position.x = from.x + (to.x - from.x) * u;
        g.position.z = from.z + (to.z - from.z) * u;
        g.scale.setScalar(from.scale + (to.scale - from.scale) * u);
        this.stage.markDirty();
      });
    }
    if (key) this.fanTimer = setTimeout(() => this.fan(null), FAN_MS);
  }

  /** Survol ou appui long : aperçu du trajet du pion jouable visé. */
  private onPointerPreview(clientX: number, clientY: number): void {
    if (this.selectable.length === 0) {
      this.preview(null);
      return;
    }
    const ref = this.playableAt(clientX, clientY);
    this.preview(ref);
    if (this.touchDown) this.pressed = ref;
  }

  /** Pion jouable sous un point de l'écran (null : aucun). */
  private playableAt(clientX: number, clientY: number): TokenRef | null {
    const hits = this.stage.raycastAll(clientX, clientY, this.hitTargets());
    return this.pickToken(
      hits.map((h) => h.object.userData as TokenRef | undefined),
      true,
    );
  }

  private readonly onTouchDown = (ev: PointerEvent): void => {
    if (ev.pointerType === 'mouse') return;
    this.touchDown = ev.isPrimary;
    this.pressed = null;
  };

  /**
   * Appui long relâché sur le pion dont l'aperçu est affiché : le pion joue (sans second tap).
   * Glisser hors du pion avant de lever le doigt annule.
   */
  private readonly onTouchUp = (ev: PointerEvent): void => {
    const pressed = this.pressed;
    this.onTouchCancel();
    if (!pressed || ev.pointerType === 'mouse') return;
    const ref = this.playableAt(ev.clientX, ev.clientY);
    if (!ref || ref.color !== pressed.color || ref.token !== pressed.token) return;
    noteTap(ev.timeStamp || performance.now());
    if (this.onTokenClick(ref)) {
      noteEffect('feedback');
    } else {
      cancelEffect('feedback');
      cancelEffect('move');
    }
  };

  private readonly onTouchCancel = (): void => {
    this.touchDown = false;
    this.pressed = null;
  };

  private hitTargets(): Mesh[] {
    return [...this.tokens.values()].map((t) => t.hit);
  }

  /**
   * Pion visé parmi les zones touchées (de la plus proche à la plus lointaine) : un pion jouable
   * passe avant les autres (piles, zones agrandies qui se chevauchent).
   */
  private pickToken(refs: (TokenRef | undefined)[], selectableOnly = false): TokenRef | null {
    const playable = refs.find(
      (r) => r && this.selectable.some((s) => s.ref.color === r.color && s.ref.token === r.token),
    );
    if (playable) return playable;
    return selectableOnly ? null : (refs.find((r) => r !== undefined) ?? null);
  }
}

/** Éventail d'une pile : écart des pions, leur taille, durée avant de se refermer. */
const FAN_RADIUS = 0.48;
const FAN_SCALE = 0.92;
const FAN_MS = 4000;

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
export function dieQuaternion(value: number, yaw: number): Quaternion {
  const face = DIE_FACES.find((f) => f.value === value) ?? DIE_FACES[2];
  const up = new Vector3(0, 1, 0);
  const align = new Quaternion().setFromUnitVectors(face?.normal ?? up, up);
  return new Quaternion().setFromAxisAngle(up, yaw).multiply(align);
}

export { createTokenBodyGeometry };

/** Disque du dessus d'un pion, où s'affichent sa lettre et son numéro. */
export function createTokenLabelGeometry(): CircleGeometry {
  return new CircleGeometry(0.19, 24).rotateX(-Math.PI / 2).translate(0, 0.562, 0);
}

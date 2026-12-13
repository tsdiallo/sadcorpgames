import { SOFT } from '../scene/soft-light';
import {
  AdditiveBlending,
  BoxGeometry,
  CircleGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  PointLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D as SpotTarget,
  PlaneGeometry,
  RingGeometry,
  SpotLight,
  Vector3,
  type BufferGeometry,
  type CanvasTexture,
  type Material,
  type Object3D,
} from 'three';
import {
  piecesOnBoard,
  type ChessGameState,
  type Color,
  type MoveRecord,
  type PieceType,
  type Square,
} from '@jeux/chess-core';
import { BoardStage } from '../scene/board-stage';
import { getRenderer } from '../scene/renderer';
import type { BoardMotif, MatStyle, ParticleStyle } from '../cosmetics/store';
import { boardMaterial } from '../scene/board-motif';
import { skinMaterial } from '../scene/skin-material';
import { cloneSkinMaterial, hasVeins, setVeins } from '../scene/skin-grain';
import { FxLayer, type FxOwner } from '../scene/effects';
import { impact, settle } from '../scene/motion';
import { isMobileDevice } from '../scene/renderer';
import { StageTension } from '../scene/tension';
import { play } from '../ui/sound';
import {
  BORDER,
  BOARD_EXTENT,
  createBoardTexture,
  drawBoard,
  squareToWorld,
  worldToSquare,
} from './board';
import { createPieceGeometries } from './pieces';
import { getStudioStyle } from '../scene/studio-style';
import { chessCollection, studioPieces } from './studio-pieces';
import { pickSquare } from './pick';
import { noteEffect, setProbeTarget } from '../scene/probe';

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
  /** Lot 3, présence vivante : pièce que l'adversaire regarde (ou tient, `touched`). */
  presence?: { square: Square; touched: boolean } | null;
}

export interface ChessViewOptions {
  /** Squelette du plateau jusqu'à la première image (false : aucun, pour le banc d'essai). */
  skeleton?: boolean;
  orientation: Color;
  showCoordinates: boolean;
  reducedMotion: boolean;
  /** Vue plus plongeante (réglage « Vue de dessus »). */
  steepView?: boolean;
  /** G7 : apparence équipée (cosmétique). */
  look?: ChessLook;
}

const PIECE_COLORS: Record<Color, number> = { w: 0xf6efe2, b: 0x26282e };

/**
 * Apparence (G7, cosmétique) : aucune incidence sur les coups. `ownColors` : camps de CE joueur ;
 * seuls leurs coups déclenchent ses effets (aura, traînée, finisher). Les sets des autres joueurs
 * sont affichés (matériaux), jamais leurs effets.
 */
export interface ChessLook {
  board?: { light: string; dark: string; frame: string; base: string; motif?: BoardMotif } | null;
  sets?: Partial<Record<Color, MatStyle | null>>;
  ownColors: Color[];
  aura?: ParticleStyle | null;
  trail?: ParticleStyle | null;
  finisher?: ParticleStyle | null;
}

const DEFAULT_PHI = 0.74; // angle depuis la verticale (~42°)
/** Vue plongeante (réglage) : presque du dessus, aucune pièce ne masque la case de derrière. */
const STEEP_PHI = 0.42; // ~24°
const MOVE_MS = 300;
/** Mat (Lot 4) : le coup qui mate passe au ralenti, puis le roi tombe. */
const MATE_MOVE_MS = 540;
const KING_FALL_MS = 680;
/** Promotion : transformation lumineuse (gerbe claire et flash), dans les courbes communes. */
const PROMOTE_STYLE: ParticleStyle = {
  color: '#ffc83d',
  count: 70,
  size: 0.08,
  spread: 1.05,
  durationMs: 650,
};
const CAPTURE_MS = 320;
/** Kintsugi (Lot 4) : les veines d'or se dessinent, puis la pièce s'efface comme d'habitude. */
const VEINS_MS = 260;
/** Mode réduit : veines posées d'un coup, la pièce reste visible ce temps-là, immobile. */
const VEINS_HOLD_MS = 280;
const TURN_MS = 650;

interface PieceData {
  square: Square;
  type: PieceType;
  color: Color;
}

export class ChessView {
  /** Clic / tap sur une case (null : en dehors de l'échiquier). */
  onSquareClick: (square: Square | null) => void = () => {};
  /** Case survolée à la souris (null : hors de l'échiquier). Seulement si la case change. */
  onSquareHover: (square: Square | null) => void = () => {};
  /**
   * La case sert-elle à quelque chose maintenant (pièce jouable, case d'arrivée) ? Le tap vise la
   * case sous le doigt ; une pièce traversée par le rayon n'est qu'un repli (voir `pickSquare`).
   * Par défaut : toute case occupée.
   */
  isUseful: (square: Square) => boolean = (square) => this.pieces.has(square);
  private hovered: Square | null = null;
  /**
   * Glisser-déposer (bonus) : `canDrag(case)` dit si la pièce de cette case peut être saisie
   * (pièce du camp au trait, joueur autorisé) ; `onDrop(de, vers)` propose le coup et retourne
   * true s'il est accepté (légal) — sinon la pièce revient à sa case. Mêmes coups légaux qu'au tap.
   */
  canDrag: (square: Square) => boolean = () => false;
  onDrop: (from: Square, to: Square | null) => boolean = () => false;
  private drag: { square: Square; mesh: Mesh } | null = null;

  private readonly stage: BoardStage;
  private readonly piecesGroup = new Group();
  private readonly markersGroup = new Group();
  private readonly pieces = new Map<Square, Mesh>();
  private readonly geometries: Record<Color, Record<PieceType, BufferGeometry>>;
  private readonly pieceMaterials: Record<Color, MeshStandardMaterial>;
  private readonly owned: { dispose(): void }[] = [];
  private readonly boardCanvas = document.createElement('canvas');
  private readonly boardTexture: CanvasTexture;
  private readonly boardTop: Mesh;
  private readonly markerGeo: Record<
    'square' | 'dot' | 'ring' | 'checkRing' | 'frame' | 'innerFrame' | 'halo',
    BufferGeometry
  >;
  private readonly markerMat: Record<
    | 'selected'
    | 'last'
    | 'lastFrame'
    | 'target'
    | 'check'
    | 'checkHalo'
    | 'presence'
    | 'presenceTouch',
    MeshBasicMaterial
  >;
  /** Lumière douce à cône serré sur la case d'arrivée du dernier coup (éteinte sinon). */
  private readonly spot: SpotLight;
  /** Arrête le halo pulsé du roi en échec. */
  private stopPulse: (() => void) | null = null;

  private queue: Promise<void> = Promise.resolve();
  private pending = 0;
  private rendered: ChessGameState | null = null;
  private orientation: Color;
  private showCoordinates: boolean;
  private disposed = false;
  private readonly look: ChessLook;
  private readonly fx: FxLayer;
  private benchTimer: number | undefined;
  /** Moments forts (Lot 4) : tension de la pendule, roi tombé au mat, pièces vivantes. */
  private readonly tension: StageTension;
  private fallen: Square | null = null;
  private readonly glint = new PointLight(0xfff2dc, 0, 7, 2);
  private stopLiving: (() => void) | null = null;
  /** Aperçu de la boutique : boucle des veines du kintsugi. */
  private stopPreview: (() => void) | null = null;

  constructor(container: HTMLElement, options: ChessViewOptions) {
    this.orientation = options.orientation;
    this.showCoordinates = options.showCoordinates;
    this.look = options.look ?? { ownColors: [] };
    // Peut lever RendererUnavailableError (WebGL indisponible).
    this.stage = new BoardStage(container, {
      boardRadius: 5.3,
      halfExtent: BOARD_EXTENT / 2,
      steep: !!options.steepView,
      phi: options.steepView ? STEEP_PHI : DEFAULT_PHI,
      theta: thetaFor(this.orientation),
      target: new Vector3(0, -0.4, 0),
      reducedMotion: options.reducedMotion,
      skeleton: options.skeleton === false ? undefined : 'chess',
    });
    this.stage.onTap = (x, y) => this.onSquareClick(this.pick(x, y));
    this.stage.onHover = (p) => {
      const square = p ? this.pick(p.x, p.y) : null;
      if (square === this.hovered) return;
      this.hovered = square;
      this.onSquareHover(square);
    };
    this.stage.onDragStart = (x, y) => this.dragStart(x, y);
    this.stage.onDragMove = (x, y) => this.dragMove(x, y);
    this.stage.onDragEnd = (x, y) => this.dragEnd(x, y);
    this.stage.onDragCancel = () => this.dragCancel();
    setProbeTarget({
      // « e2 » : centre de la case ; « e2~near » : son bord côté joueur, là où une pièce haute
      // de la rangée de devant la masque.
      point: (key) => {
        const [square, where] = key.split('~');
        const { x, z } = squareToWorld(square as Square);
        const toward = this.orientation === 'w' ? 1 : -1;
        return this.stage.clientPoint(x, 0, z + (where === 'near' ? 0.42 * toward : 0));
      },
    });
    const renderer = getRenderer();

    // Lumières : pas d'ombres portées au MVP (perf mobile).
    const hemi = new HemisphereLight(0xfff6e8, 0x1a1c22, SOFT.ambient);
    this.stage.scene.add(hemi);
    const key = new DirectionalLight(0xffffff, SOFT.key);
    key.position.set(5, 12, 7);
    if (this.stage.shadows) {
      // Ombres portées douces (bonus, bureau uniquement) : cadrées sur l'échiquier.
      key.castShadow = true;
      key.shadow.mapSize.set(2048, 2048);
      key.shadow.camera.left = -7;
      key.shadow.camera.right = 7;
      key.shadow.camera.top = 7;
      key.shadow.camera.bottom = -7;
      key.shadow.camera.near = 1;
      key.shadow.camera.far = 30;
      key.shadow.bias = -0.0005;
      key.shadow.normalBias = 0.02;
    }
    const fill = new DirectionalLight(0x9fb4ff, SOFT.fill);
    fill.position.set(-6, 6, -6);
    this.stage.scene.add(key, fill);
    // Tension (pendule critique) : la lumière se resserre doucement.
    this.tension = new StageTension(this.stage, [
      { light: hemi, base: SOFT.ambient },
      { light: key, base: SOFT.key },
      { light: fill, base: SOFT.fill },
    ]);
    // Reflet qui glisse sur les pièces au repos (éteint en mode réduit).
    this.glint.position.set(0, 3, 0);
    this.stage.scene.add(this.glint);

    // Échiquier : socle + plateau texturé.
    drawBoard(this.boardCanvas, {
      showCoordinates: this.showCoordinates,
      viewFrom: this.orientation,
      colors: this.look.board ?? null,
    });
    this.boardTexture = createBoardTexture(this.boardCanvas);
    this.boardTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const topGeo = new PlaneGeometry(BOARD_EXTENT, BOARD_EXTENT).rotateX(-Math.PI / 2);
    // Lot 4 : motif du plateau équipé (bogolan…) dessiné par le shader, sans texture en plus.
    const topMat = boardMaterial(this.boardTexture, 0.7, this.look.board?.motif, 'chess', {
      extent: BOARD_EXTENT,
      border: BORDER,
    });
    this.boardTop = new Mesh(topGeo, topMat);
    this.boardTop.receiveShadow = this.stage.shadows;
    const baseGeo = new BoxGeometry(BOARD_EXTENT, 0.35, BOARD_EXTENT).translate(0, -0.195, 0);
    const baseMat = new MeshStandardMaterial({
      color: this.look.board?.base ?? 0x2e2119,
      roughness: 0.8,
    });
    this.stage.scene.add(new Mesh(baseGeo, baseMat), this.boardTop);
    this.owned.push(topGeo, topMat, baseGeo, baseMat, this.boardTexture);

    // Pièces.
    const fallback = createPieceGeometries();
    this.geometries = { w: fallback, b: fallback };
    this.pieceMaterials = {
      w: skinMaterial(this.look.sets?.w, PIECE_COLORS.w, { roughness: 0.45, metalness: 0.05 }),
      b: skinMaterial(this.look.sets?.b, PIECE_COLORS.b, { roughness: 0.35, metalness: 0.1 }),
    };
    this.owned.push(...Object.values(fallback), ...Object.values(this.pieceMaterials));
    const style = getStudioStyle().pieces;
    for (const color of ['w', 'b'] as const) {
      if (this.look.sets?.[color]) continue;
      void chessCollection(style, color).then((set) => {
        if (this.disposed || !set) return;
        const geometries = studioPieces(set);
        const material = new MeshStandardMaterial({
          vertexColors: true, roughness: 0.39, metalness: 0.12,
        });
        this.owned.push(...Object.values(geometries), material);
        // Une pièce en cours de capture possède déjà son propre matériau de fondu.
        for (const child of this.piecesGroup.children) {
          if (child instanceof Mesh && child.material === this.pieceMaterials[color]) {
            child.geometry = geometries[(child.userData as PieceData).type];
            child.material = material;
          }
        }
        this.geometries[color] = geometries;
        this.pieceMaterials[color] = material;
        this.stage.markDirty();
      }).catch(() => {
        // Hors ligne, la collection procédurale est déjà en place.
      });
    }

    // Marqueurs : formes distinctes (anneau, disque), pas seulement des couleurs.
    this.markerGeo = {
      square: new PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      dot: new CircleGeometry(0.17, 24).rotateX(-Math.PI / 2),
      ring: new RingGeometry(0.39, 0.47, 32).rotateX(-Math.PI / 2),
      checkRing: new RingGeometry(0.3, 0.48, 32).rotateX(-Math.PI / 2),
      // Cadres carrés (anneau à 4 segments tourné de 45°) : lisibles sans distinguer les couleurs.
      frame: squareFrame(0.43, 0.49),
      innerFrame: squareFrame(0.33, 0.37),
      halo: new CircleGeometry(0.62, 40).rotateX(-Math.PI / 2),
    };
    const flat = (color: number, opacity: number) =>
      new MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
    const glow = (color: number, opacity: number) =>
      new MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        depthWrite: false,
        blending: AdditiveBlending,
      });
    this.markerMat = {
      selected: flat(0xf0c25e, 0.6),
      last: glow(0xffc768, 0.32),
      lastFrame: flat(0xf0c25e, 0.95),
      target: flat(0x0f3d33, 0.7),
      check: flat(0xe5484d, 0.95),
      checkHalo: glow(0xff3b3b, 0.5),
      // Présence vivante : lueur froide et discrète, distincte de la sélection (dorée).
      presence: glow(0x7cc4ff, 0.18),
      presenceTouch: glow(0x7cc4ff, 0.32),
    };
    this.owned.push(...Object.values(this.markerGeo), ...Object.values(this.markerMat));

    // Toujours présente (intensité nulle sans dernier coup) : le nombre de lumières ne change
    // jamais, donc aucun shader n'est recompilé en cours de partie.
    this.spot = new SpotLight(0xffe0a0, 0, 7, 0.2, 0.7, 2);
    this.spot.target = new SpotTarget();
    this.stage.scene.add(this.spot, this.spot.target);

    this.stage.scene.add(this.piecesGroup, this.markersGroup);
    this.fx = new FxLayer(this.stage.scene, this.stage.tweens, () => this.stage.reducedMotion);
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
  // API publique

  /**
   * Affiche un nouvel état validé (animé s'il s'agit du coup suivant). `live` faux : rattrapage
   * décidé par le bus d'événements (arrière-plan, reconnexion), recalé sans animation ni effet.
   */
  setState(state: ChessGameState, live = true): void {
    const prev = this.rendered;
    this.rendered = state;
    const isNextMove =
      prev !== null &&
      prev.id === state.id &&
      state.lastMove !== null &&
      state.moves.length === prev.moves.length + 1 &&
      prev.lastMove?.fenAfter === state.moves.at(-2)?.fenAfter;
    const move = state.lastMove;
    const finish = state.status === 'checkmate' && state.winner !== null;
    const mated = finish ? matedKing(state.fen, state.winner === 'w' ? 'b' : 'w') : null;
    if (live && isNextMove && move) this.enqueue(() => this.animateMove(move, finish, mated));
    else
      this.enqueue(() => {
        // Partie reprise sur un mat : le roi est déjà à terre (sans animation).
        this.fallen = mated;
        this.sync(state.fen);
      });
  }

  /** Promesse tenue quand la file d'animations est vide (banc, tests). */
  idle(): Promise<void> {
    return this.queue;
  }

  /** Rejoue l'animation du dernier coup (« revoir le dernier coup »). */
  replayLastMove(): void {
    const state = this.rendered;
    const move = state?.lastMove;
    if (!state || !move) return;
    const before = state.moves.at(-2)?.fenAfter ?? state.initialFen;
    this.enqueue(async () => {
      this.sync(before);
      await this.stage.tweens.wait(this.stage.reducedMotion ? 0 : 200);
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
      // Dernier coup : lumière douce sur les deux cases, contour fin, projecteur sur l'arrivée.
      for (const sq of [h.lastMove.from, h.lastMove.to]) {
        add(this.markerGeo.square, this.markerMat.last, sq, 0.004);
        add(this.markerGeo.frame, this.markerMat.lastFrame, sq, 0.005);
      }
      const to = squareToWorld(h.lastMove.to);
      this.spot.position.set(to.x, 4.2, to.z);
      this.spot.target.position.set(to.x, 0, to.z);
      this.spot.target.updateMatrixWorld();
      this.spot.intensity = 14;
    } else {
      this.spot.intensity = 0;
    }
    this.stopPulse?.();
    this.stopPulse = null;
    if (h.check) {
      // Échec : halo rouge (pulsé, fixe si « Réduire les mouvements ») et double contour.
      add(this.markerGeo.halo, this.markerMat.checkHalo, h.check, 0.007);
      add(this.markerGeo.frame, this.markerMat.check, h.check, 0.008);
      add(this.markerGeo.innerFrame, this.markerMat.check, h.check, 0.008);
      const halo = this.markerMat.checkHalo;
      halo.opacity = 0.5;
      if (!this.stage.reducedMotion) {
        this.stopPulse = this.stage.addTicker((now) => {
          halo.opacity = 0.3 + 0.35 * (0.5 + 0.5 * Math.sin(now / 260));
        });
      }
    }
    if (h.presence) {
      const mat = h.presence.touched ? this.markerMat.presenceTouch : this.markerMat.presence;
      add(this.markerGeo.halo, mat, h.presence.square, 0.0065);
    }
    if (h.selected) add(this.markerGeo.square, this.markerMat.selected, h.selected, 0.006);
    for (const t of h.targets) {
      add(
        t.capture ? this.markerGeo.ring : this.markerGeo.dot,
        this.markerMat.target,
        t.square,
        0.01,
      );
    }
    this.stage.markDirty();
  }

  /** Oriente la vue vers un camp (rotation animée, sauf « réduire les animations »). */
  setOrientation(color: Color, animate = true): void {
    if (color === this.orientation) return;
    this.orientation = color;
    this.redrawBoard();
    // En vue libre, l'orientation est mémorisée et appliquée au recadrage.
    void this.stage.setTheta(thetaFor(color), animate ? TURN_MS : 0);
  }

  /** Vue plus plongeante (réglage « Vue de dessus »). */
  setSteepView(steep: boolean): void {
    this.stage.setBasePhi(steep ? STEEP_PHI : DEFAULT_PHI, steep);
  }

  setCoordinatesVisible(visible: boolean): void {
    this.showCoordinates = visible;
    this.redrawBoard();
  }

  /** Ramène la caméra à la vue de jeu ; `onViewChange` signale une vue déplacée ou recentrée. */
  recenter(): void {
    this.stage.recenter();
  }

  set onViewChange(fn: (moved: boolean) => void) {
    this.stage.onViewChange = fn;
  }

  /**
   * Tension de la pendule (Lot 4) : le temps restant du camp au trait est critique. Jamais
   * l'évaluation de la position ni le matériel : seul le temps, que les deux joueurs voient.
   */
  setClockTension(critical: boolean): void {
    this.tension.set(critical);
  }

  /** Bande du bas réservée au panneau de fin (Lot 2c) : le plateau se cadre au-dessus. */
  setBottomInset(px: number): void {
    this.stage.setBottomInset(px);
  }

  setReducedMotion(reduced: boolean): void {
    this.stage.reducedMotion = reduced;
    this.refreshLiving();
    if (reduced && this.stopPulse) {
      this.stopPulse();
      this.stopPulse = null;
      this.markerMat.checkHalo.opacity = 0.5;
    }
  }

  dispose(): void {
    if (this.benchTimer !== undefined) window.clearInterval(this.benchTimer);
    if (this.disposed) return;
    this.disposed = true;
    setProbeTarget(null);
    this.stopPulse?.();
    this.stopLiving?.();
    this.stopPreview?.();
    this.fx.dispose();
    this.stage.dispose();
    for (const o of this.owned) o.dispose();
    this.pieces.clear();
  }

  private redrawBoard(): void {
    drawBoard(this.boardCanvas, {
      showCoordinates: this.showCoordinates,
      viewFrom: this.orientation,
      // Sans cela, tourner la vue ou masquer les coordonnées rendait l'échiquier de base.
      colors: this.look.board ?? null,
    });
    this.boardTexture.needsUpdate = true;
    this.stage.markDirty();
  }

  // -------------------------------------------------------------------------
  // Pièces

  private enqueue(task: () => void | Promise<void>): void {
    this.pending++;
    this.queue = this.queue
      .then(async () => {
        if (!this.disposed) await task();
      })
      .catch((err: unknown) => {
        console.error(err);
        if (this.rendered && !this.disposed) this.sync(this.rendered.fen);
      })
      .finally(() => {
        // File vide : un tap qui a passé les animations ne s'applique pas au coup suivant.
        if (--this.pending === 0) this.stage.tweens.resume();
      });
  }

  private createPiece(type: PieceType, color: Color, square: Square): Mesh {
    const mesh = new Mesh(this.geometries[color][type], this.pieceMaterials[color]);
    const data: PieceData = { square, type, color };
    mesh.userData = data;
    const { x, z } = squareToWorld(square);
    mesh.position.set(x, 0, z);
    if (type === 'n' && color === 'b') mesh.rotation.y = Math.PI;
    mesh.castShadow = this.stage.shadows;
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
        existing.rotation.x = 0;
        existing.rotation.z = 0;
      } else {
        this.pieces.set(square, this.createPiece(p.type, p.color, square));
      }
    }
    // Roi mat : il reste couché.
    const king = this.fallen ? this.pieces.get(this.fallen) : undefined;
    if (king && this.fallen) king.rotation.z = KING_DOWN * fallDirection(this.fallen);
    this.refreshLiving();
    this.stage.markDirty();
  }

  /**
   * Pièces vivantes (Lot 4) : au repos, elles respirent à peine (±0,6 % en hauteur, chacune à son
   * rythme) et un reflet glisse lentement sur elles. Cadencé à 30 images par seconde (20 sur
   * mobile) ; coupé en mode réduit. Aucune pièce ne bouge de sa case.
   */
  private refreshLiving(): void {
    const wanted = !this.stage.reducedMotion && !this.disposed;
    if (wanted && !this.stopLiving) {
      this.glint.intensity = 1.1;
      this.stopLiving = this.stage.addTicker(
        (now) => {
          for (const [square, mesh] of this.pieces) {
            if (this.drag?.mesh === mesh || square === this.fallen) continue;
            const phase = square.charCodeAt(0) * 1.7 + square.charCodeAt(1) * 2.3;
            mesh.scale.y = 1 + 0.006 * Math.sin(now / 950 + phase);
          }
          this.glint.position.set(4.2 * Math.sin(now / 5200), 2.6, 4.2 * Math.cos(now / 6900));
        },
        isMobileDevice() ? 50 : 33,
      );
    } else if (!wanted && this.stopLiving) {
      this.stopLiving();
      this.stopLiving = null;
      this.glint.intensity = 0;
      for (const mesh of this.pieces.values()) mesh.scale.y = mesh.scale.x;
      this.stage.markDirty();
    }
  }

  private fxOwner(color: Color): FxOwner {
    return this.look.ownColors.includes(color) ? 'me' : 'other';
  }

  /**
   * Banc d'essai (`?fxbench=legendary`) : déclenche en boucle aura, traînée et finisher, au-delà
   * du plafond (les effets en trop sont ignorés), pour mesurer les FPS dans le pire cas.
   */
  startFxBench(): void {
    if (this.benchTimer !== undefined) return;
    let tick = 0;
    this.benchTimer = window.setInterval(() => {
      tick++;
      // Lu à chaque tour : les pièces sont posées après la construction de la vue.
      const squares = [...this.pieces.keys()];
      const sq = squares[tick % squares.length];
      if (!sq) return;
      const at = squareToWorld(sq);
      const runner = new Vector3(at.x, 0.2, at.z);
      this.fx.trail(
        () => runner.set(runner.x + 0.03, runner.y, runner.z - 0.02),
        this.look.trail ?? null,
        MOVE_MS,
      );
      this.fx.burst(
        { x: at.x, y: 0, z: at.z },
        (tick % 3 === 0 ? this.look.finisher : this.look.aura) ?? null,
        tick % 3 === 0 ? 'finisher' : 'aura',
      );
      this.stage.markDirty();
    }, 250);
  }

  private async animateMove(
    move: MoveRecord,
    finish = false,
    mated: Square | null = null,
  ): Promise<void> {
    const mover = this.pieces.get(move.from);
    noteEffect('move');
    if (!mover) {
      this.sync(move.fenAfter);
      return;
    }
    const captureSquare = move.enPassantCapture ?? (move.captured ? move.to : null);
    const captured = captureSquare ? this.pieces.get(captureSquare) : undefined;
    if (captureSquare) this.pieces.delete(captureSquare);
    this.pieces.delete(move.from);
    // Kintsugi (Lot 4) : la pièce prise se fend en veines d'or. En mode réduit, elle les montre
    // d'abord, immobile, puis disparaît ; le coup se pose ensuite (sans animation).
    const veined = captured !== undefined && hasVeins(captured.material as MeshStandardMaterial);
    const crackFirst = veined && this.stage.reducedMotion;
    if (captured && crackFirst) await this.vanish(captured);

    const mine = this.look.ownColors.includes(move.color);
    // Traînée (cosmétique) : seulement derrière MES pièces.
    if (mine) this.fx.trail(() => mover.position.clone(), this.look.trail ?? null, MOVE_MS);
    // Roque : glissé fluide (roi et tour restent près du plateau, la tour suit le roi de peu).
    const castle = Boolean(move.castleRook);
    const lift = castle ? 0.05 : move.piece === 'n' ? 0.55 : 0.22;
    const jobs: Promise<void>[] = [
      this.slide(mover, move.from, move.to, lift, finish ? MATE_MOVE_MS : MOVE_MS),
    ];
    if (move.castleRook) {
      const rook = this.pieces.get(move.castleRook.from);
      const rookTo = move.castleRook.to;
      if (rook) {
        this.pieces.delete(move.castleRook.from);
        jobs.push(
          this.stage.tweens
            .wait(this.stage.reducedMotion ? 0 : 60)
            .then(() => this.slide(rook, move.castleRook?.from ?? rookTo, rookTo, 0.03)),
        );
        this.pieces.set(rookTo, rook);
      }
    }
    if (captured && mine && captureSquare) {
      // Aura de prise (cosmétique) : les règles de prise sont inchangées.
      const at = squareToWorld(captureSquare);
      this.fx.burst({ x: at.x, y: 0, z: at.z }, this.look.aura ?? null);
    }
    if (captured && !crackFirst) {
      // Kintsugi : les veines se dessinent dès le départ du coup, avant l'arrivée de la pièce.
      jobs.push(
        this.stage.tweens
          .wait(this.stage.reducedMotion || veined ? 0 : MOVE_MS * 0.5)
          .then(() => this.vanish(captured)),
      );
    }
    await Promise.all(jobs);
    if (finish && mine) {
      // Finisher (cosmétique) au mat : il ne retarde pas la fin de partie (rien n'attend).
      const at = squareToWorld(move.to);
      this.fx.burst({ x: at.x, y: 0.2, z: at.z }, this.look.finisher ?? null, 'finisher');
    }
    play(captured ? 'capture' : 'place');
    if (move.check) {
      play('check', 0.08);
      // Échec au roi : léger tremblement de caméra (coupé en mode réduit) ; le halo rouge pulsé
      // autour du roi est posé par les surbrillances.
      if (!finish) this.stage.shake(0.045, 340);
    }
    this.pieces.set(move.to, mover);
    (mover.userData as PieceData).square = move.to;

    // La pièce promue apparaît après l'arrivée du pion.
    if (move.promotion) {
      this.piecesGroup.remove(mover);
      this.pieces.delete(move.to);
      const promoted = this.createPiece(move.promotion, move.color, move.to);
      this.pieces.set(move.to, promoted);
      // Transformation lumineuse : flash et gerbe claire (pour tous), la nouvelle pièce jaillit.
      const at = squareToWorld(move.to);
      const owner = this.fxOwner(move.color);
      this.fx.flash(at, PROMOTE_STYLE.color, owner, 1.6);
      this.fx.burst({ x: at.x, y: 0.1, z: at.z }, PROMOTE_STYLE, 'moment', owner);
      play('promote');
      await this.stage.tweens.run(
        this.stage.reducedMotion ? 0 : 360,
        (k) => {
          promoted.scale.setScalar(0.4 + 0.6 * impact(k));
          this.stage.markDirty();
        },
        (t) => t,
      );
    }
    if (finish && mated) await this.fellKing(mated);
    this.sync(move.fenAfter);
  }

  /** Mat : le roi vaincu bascule vers le bord et se couche (ressort amorti des courbes communes). */
  private async fellKing(square: Square): Promise<void> {
    const king = this.pieces.get(square);
    this.fallen = square;
    if (!king) return;
    await this.stage.tweens.run(
      this.stage.reducedMotion ? 0 : KING_FALL_MS,
      (k) => {
        king.rotation.z = KING_DOWN * fallDirection(square) * settle(k);
        this.stage.markDirty();
      },
      (t) => t,
    );
  }

  /**
   * Déplacement en arc court (le cavalier saute plus haut). Part de la position courante de la
   * pièce : après un glisser-déposer, elle repart donc de l'endroit où elle a été lâchée.
   */
  private slide(mesh: Mesh, _from: Square, to: Square, lift: number, ms = MOVE_MS): Promise<void> {
    const a = { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z };
    const b = squareToWorld(to);
    return this.stage.tweens.run(this.stage.reducedMotion ? 0 : ms, (k) => {
      mesh.position.set(
        a.x + (b.x - a.x) * k,
        a.y * (1 - k) + Math.sin(Math.PI * k) * lift,
        a.z + (b.z - a.z) * k,
      );
    });
  }

  // -------------------------------------------------------------------------
  // Glisser-déposer

  private dragStart(x: number, y: number): boolean {
    const square = this.pick(x, y);
    const mesh = square ? this.pieces.get(square) : undefined;
    if (!square || !mesh || !this.canDrag(square)) return false;
    this.drag = { square, mesh };
    return true;
  }

  private dragMove(x: number, y: number): void {
    const p = this.drag && this.stage.pointOnBoard(x, y);
    if (!this.drag || !p) return;
    this.drag.mesh.position.set(p.x, 0.45, p.z); // la pièce suit le doigt, légèrement soulevée
    this.stage.markDirty();
  }

  private dragEnd(x: number, y: number): void {
    const drag = this.drag;
    this.drag = null;
    if (!drag) return;
    const p = this.stage.pointOnBoard(x, y);
    const target = p ? worldToSquare(p.x, p.z) : null;
    if (target && target !== drag.square && this.onDrop(drag.square, target)) return;
    this.returnPiece(drag.square);
  }

  private dragCancel(): void {
    const drag = this.drag;
    this.drag = null;
    if (drag) this.returnPiece(drag.square);
  }

  /** Ramène une pièce à sa case (glisser refusé, promotion annulée). */
  returnPiece(square: Square): void {
    const mesh = this.pieces.get(square);
    if (!mesh) return;
    void this.slide(mesh, square, square, 0);
  }

  /**
   * Pièce prise : elle s'élève, rétrécit et s'efface (animation distincte d'un déplacement).
   * Set « Kintsugi » (Lot 4) : d'abord, la pièce se fend en veines d'or ; en mode réduit, les
   * veines sont posées d'un coup, la pièce reste immobile un instant, puis disparaît.
   */
  private async vanish(mesh: Mesh): Promise<void> {
    const original = mesh.material as MeshStandardMaterial;
    const fading = cloneSkinMaterial(original);
    fading.transparent = true;
    mesh.material = fading;
    const reduced = this.stage.reducedMotion;
    if (hasVeins(original)) {
      if (reduced) {
        setVeins(fading, 1);
        this.stage.markDirty();
        await this.stage.tweens.wait(VEINS_HOLD_MS);
      } else {
        await this.stage.tweens.run(VEINS_MS, (k) => {
          setVeins(fading, k);
          mesh.position.y = 0.12 * k;
        });
      }
    }
    const from = mesh.position.y;
    await this.stage.tweens.run(reduced ? 0 : CAPTURE_MS, (k) => {
      fading.opacity = 1 - k;
      mesh.scale.setScalar(1 - 0.6 * k);
      mesh.position.y = from + (0.5 - from) * k;
    });
    this.piecesGroup.remove(mesh);
    fading.dispose();
    this.stage.markDirty();
  }

  /**
   * Aperçu de la boutique (Lot 4) : les veines du kintsugi se dessinent sur une pièce de chaque
   * camp qui en porte, puis s'effacent, en boucle. En mode réduit : posées une fois, immobiles.
   * Aucune pièce ne quitte sa case ; arrêté par `dispose()`.
   */
  previewCapture(reduced: boolean): void {
    this.enqueue(() => {
      const shown: Material[] = [];
      for (const c of ['w', 'b'] as const) {
        const mesh = this.pieces.get(c === 'w' ? 'd1' : 'd8');
        if (!mesh || !hasVeins(this.pieceMaterials[c])) continue;
        const mat = cloneSkinMaterial(this.pieceMaterials[c]);
        this.owned.push(mat);
        mesh.material = mat;
        shown.push(mat);
      }
      if (shown.length === 0) return;
      if (reduced) {
        for (const m of shown) setVeins(m, 1);
        this.stage.markDirty();
        return;
      }
      this.stopPreview = this.stage.addTicker((now) => {
        // Cycle de 2,4 s : les veines se dessinent, tiennent, puis s'effacent.
        const t = (now % 2400) / 2400;
        const k = t < 0.35 ? t / 0.35 : t < 0.75 ? 1 : 1 - (t - 0.75) / 0.25;
        for (const m of shown) setVeins(m, k);
      }, 33);
    });
  }

  // -------------------------------------------------------------------------
  // Entrées : le stage détecte taps et glissements ; on les traduit en cases.

  /** Case sous un point de l’écran : cases logiques des pièces touchées, puis le plan du plateau. */
  private pick(clientX: number, clientY: number): Square | null {
    const squareOf = new Map<Object3D, Square>();
    for (const [square, mesh] of this.pieces) squareOf.set(mesh, square);
    const hitSquares: Square[] = [];
    for (const hit of this.stage.raycastAll(clientX, clientY, [...squareOf.keys()])) {
      const square = squareOf.get(hit.object);
      if (square && !hitSquares.includes(square)) hitSquares.push(square);
    }
    const p = this.stage.pointOnBoard(clientX, clientY);
    return pickSquare(hitSquares, p ? worldToSquare(p.x, p.z) : null, this.isUseful);
  }
}

function thetaFor(color: Color): number {
  return color === 'w' ? 0 : Math.PI;
}

/** Cadre carré centré sur une case : anneau à 4 segments tourné de 45° (rayon = demi-côté × √2). */
function squareFrame(innerHalf: number, outerHalf: number): BufferGeometry {
  return new RingGeometry(
    innerHalf * Math.SQRT2,
    outerHalf * Math.SQRT2,
    4,
    1,
    Math.PI / 4,
  ).rotateX(-Math.PI / 2);
}

/** Roi mat couché : basculé presque à plat sur le côté. */
const KING_DOWN = Math.PI * 0.47;

/**
 * Le roi tombe sur le côté, vers le bord de l'échiquier le plus proche (colonnes a–d : vers a,
 * e–h : vers h), jamais sur ses propres pièces du centre. Rotation z positive : vers la colonne a.
 */
function fallDirection(square: Square): number {
  return squareToWorld(square).x >= 0 ? -1 : 1;
}

/** Case du roi d'un camp dans une position (null s'il n'y en a pas). */
function matedKing(fen: string, color: Color): Square | null {
  return piecesOnBoard(fen).find((p) => p.type === 'k' && p.color === color)?.square ?? null;
}

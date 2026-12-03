import type { Point } from './camera-gestures';

/**
 * Interprétation des pointeurs du plateau, sans DOM ni 3D (testée unitairement).
 *
 * Souris : clic gauche = tap, ou glisser-déposer au-delà de CLICK_SLOP_PX ; clic droit maintenu =
 * rotation de la caméra. Tactile : un doigt ne fait que des taps, deux doigts déplacent la caméra
 * (et annulent le tap en cours).
 *
 * Robustesse : un doigt dont on n'a jamais reçu le `pointerup` (capture perdue quand un dialogue
 * modal s'ouvre pendant le toucher, onglet masqué…) ne doit pas transformer les taps suivants en
 * « deuxième doigt ». Un pointeur primaire signifie qu'aucun autre doigt n'est posé : on oublie
 * alors les doigts restés en mémoire. Une capture perdue vaut annulation du pointeur.
 */
export const CLICK_SLOP_PX = 10;
/** Appui long (tactile) : durée avant l'aperçu, sans bouger au-delà de CLICK_SLOP_PX. */
export const LONG_PRESS_MS = 450;

/** Ce que l'on lit d'un PointerEvent. */
export interface PointerLike {
  pointerId: number;
  pointerType: string;
  button: number;
  clientX: number;
  clientY: number;
  isPrimary: boolean;
}

export interface PointerHandlers {
  tap(x: number, y: number): void;
  /** Début d'un glissement depuis ce point ; true s'il est pris en charge. */
  dragStart(x: number, y: number): boolean;
  dragMove(x: number, y: number): void;
  dragEnd(x: number, y: number): void;
  dragCancel(): void;
  /** Rotation de la caméra (clic droit maintenu), en pixels depuis le dernier point. */
  rotate(dx: number, dy: number): void;
  /** Geste à deux doigts : paire avant / après. */
  twoFinger(before: [Point, Point], after: [Point, Point]): void;
  /** Capture le pointeur sur le canvas (le geste continue hors du canvas). */
  capture(pointerId: number): void;
  /**
   * Aperçu sous un point : souris qui survole sans bouton, ou doigt resté appuyé LONG_PRESS_MS.
   * Un appui long relâché ne produit pas de tap.
   */
  preview?(x: number, y: number): void;
  /** Fin de l'aperçu (doigt levé après un appui long, souris sortie du canvas). */
  previewEnd?(): void;
}

export class PointerInput {
  private readonly touches = new Map<number, Point>();
  private gesture: [Point, Point] | null = null;
  private rotating: Point | null = null;
  private start: { x: number; y: number; id: number } | null = null;
  private dragging = false;
  private longTimer: ReturnType<typeof setTimeout> | undefined;
  /** Un appui long est en cours (aperçu affiché) : le relâcher ne fait pas de tap. */
  private pressing = false;

  constructor(private readonly on: PointerHandlers) {}

  private clearLong(): void {
    if (this.longTimer !== undefined) clearTimeout(this.longTimer);
    this.longTimer = undefined;
  }

  private endPress(): void {
    this.clearLong();
    if (!this.pressing) return;
    this.pressing = false;
    this.on.previewEnd?.();
  }

  down(ev: PointerLike): void {
    if (ev.pointerType === 'mouse') {
      if (ev.button === 2) {
        this.rotating = { x: ev.clientX, y: ev.clientY };
        this.on.capture(ev.pointerId);
        return;
      }
      if (ev.button !== 0) return;
      this.rotating = null; // un clic droit relâché hors de la page n'a pas laissé de rotation
      this.start = { x: ev.clientX, y: ev.clientY, id: ev.pointerId };
      this.dragging = false;
      return;
    }
    if (ev.isPrimary) {
      // Premier doigt posé : tout doigt encore en mémoire est un reste d'un geste interrompu.
      this.touches.clear();
      this.gesture = null;
    }
    this.touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    this.on.capture(ev.pointerId);
    if (this.touches.size === 1) {
      this.start = { x: ev.clientX, y: ev.clientY, id: ev.pointerId };
      this.dragging = false;
      this.endPress();
      if (this.on.preview) {
        const { clientX: x, clientY: y, pointerId: id } = ev;
        this.longTimer = setTimeout(() => {
          this.longTimer = undefined;
          if (this.start?.id !== id) return;
          this.pressing = true;
          this.on.preview?.(x, y);
        }, LONG_PRESS_MS);
      }
    } else {
      // Deuxième doigt : geste de caméra, plus de tap (ni d'aperçu).
      this.start = null;
      this.endPress();
      this.gesture = this.touchPair();
    }
  }

  move(ev: PointerLike): void {
    if (ev.pointerType === 'mouse' && this.rotating) {
      const from = this.rotating;
      this.rotating = { x: ev.clientX, y: ev.clientY };
      this.on.rotate(ev.clientX - from.x, ev.clientY - from.y);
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
        this.on.twoFinger(before, now);
        return;
      }
      // Un seul doigt : au-delà du seuil, ce n'est plus un tap (et rien d'autre).
      const start = this.start;
      if (start && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > CLICK_SLOP_PX) {
        this.start = null;
        this.clearLong();
      }
      return;
    }
    const start = this.start;
    if (!start) {
      // Souris sans bouton enfoncé : survol.
      this.on.preview?.(ev.clientX, ev.clientY);
      return;
    }
    if (start.id !== ev.pointerId) return;
    if (!this.dragging) {
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) <= CLICK_SLOP_PX) return;
      if (!this.on.dragStart(start.x, start.y)) {
        this.start = null; // glissement refusé : ni tap ni glisser
        return;
      }
      this.dragging = true;
      this.on.capture(ev.pointerId);
    }
    this.on.dragMove(ev.clientX, ev.clientY);
  }

  up(ev: PointerLike): void {
    if (ev.pointerType === 'mouse' && ev.button === 2) {
      this.rotating = null;
      return;
    }
    const start = this.start;
    this.start = null;
    if (ev.pointerType !== 'mouse') {
      this.touches.delete(ev.pointerId);
      if (this.pressing) {
        // Appui long relâché : l'aperçu disparaît, sans jouer.
        this.endPress();
        return;
      }
      this.clearLong();
      if (this.gesture) {
        // Fin du geste : le doigt restant ne produit pas de tap.
        if (this.touches.size < 2) this.gesture = null;
        return;
      }
    }
    if (!start || start.id !== ev.pointerId) return;
    if (this.dragging) {
      this.dragging = false;
      this.on.dragEnd(ev.clientX, ev.clientY);
      return;
    }
    if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > CLICK_SLOP_PX) return;
    this.on.tap(ev.clientX, ev.clientY);
  }

  cancel(ev: Pick<PointerLike, 'pointerId'>): void {
    this.endPress();
    if (this.dragging) this.on.dragCancel();
    this.dragging = false;
    this.start = null;
    this.rotating = null;
    this.touches.delete(ev.pointerId);
    if (this.touches.size < 2) this.gesture = null;
  }

  /**
   * Capture perdue (`lostpointercapture`). Elle suit normalement le `pointerup` (rien à faire) ;
   * si le pointeur était encore actif, le geste est interrompu : on l'annule.
   */
  lost(ev: Pick<PointerLike, 'pointerId'>): void {
    const active =
      this.touches.has(ev.pointerId) || (this.dragging && this.start?.id === ev.pointerId);
    if (active) this.cancel(ev);
  }

  /** Oublie tout geste en cours (fin de partie, sortie d'écran). */
  reset(): void {
    this.endPress();
    this.touches.clear();
    this.gesture = null;
    this.rotating = null;
    this.start = null;
    this.dragging = false;
  }

  private touchPair(): [Point, Point] | null {
    const [a, b] = [...this.touches.values()];
    return a && b ? [{ ...a }, { ...b }] : null;
  }
}

import { createGame } from '@jeux/chess-core';
import { createLudoGame } from '@jeux/ludo-core';
import { prefersReducedMotion } from '../a11y/live';
import type { ChessLook } from '../chess/view3d';
import type { LudoLook } from '../ludo/view3d';
import { RendererUnavailableError } from '../scene/renderer';
import { h } from '../ui/dom';
import { trialGame, type CatalogItem } from './store';

/**
 * Aperçu 3D d'un objet de la boutique (Lot 1.3). On montre l'objet dans la VRAIE scène de jeu
 * (échiquier ou plateau de Ludo), seul sur l'apparence de base : ce que l'on voit est exactement
 * ce que l'on aura en partie. La vue se tourne au doigt ou à la souris ; les effets (aura,
 * traînée, finisher) se rejouent en boucle, sauf en mode « réduire les animations ».
 */
export type PreviewLook =
  | {
      game: 'chess';
      look: ChessLook;
      effect: boolean;
      /** Set « Kintsugi » (Lot 4) : les veines d'or de la pièce prise sont montrées en boucle. */
      capture?: boolean;
    }
  | { game: 'ludo'; look: LudoLook; effect: boolean };

const LUDO_COLORS = ['red', 'green', 'yellow', 'blue'] as const;

/** Apparence de scène qui montre cet objet, et lui seul (null : pas d'aperçu 3D). */
export function previewLook(item: Pick<CatalogItem, 'slot' | 'style'>): PreviewLook | null {
  const game = trialGame(item);
  const s = item.style;
  if (!game || s.slot === 'sounds' || s.slot === 'frame' || s.slot === 'voice') return null;
  if (game === 'ludo') {
    const look: LudoLook = { ownColors: [...LUDO_COLORS] };
    if (s.slot === 'ludo-board') {
      look.board = { paper: s.paper, base: s.base, ...(s.motif ? { motif: s.motif } : {}) };
    }
    if (s.slot === 'ludo-tokens') {
      look.tokens = Object.fromEntries(LUDO_COLORS.map((c) => [c, s.mat]));
    }
    if (s.slot === 'dice') {
      look.dice = {
        body: s.body,
        pip: s.pip,
        ...(s.edge ? { edge: s.edge } : {}),
        ...(s.glow ? { glow: s.glow } : {}),
      };
    }
    return { game, look, effect: false };
  }
  const look: ChessLook = { ownColors: ['w', 'b'] };
  if (s.slot === 'chess-board') {
    look.board = {
      light: s.light,
      dark: s.dark,
      frame: s.frame,
      base: s.base,
      ...(s.motif ? { motif: s.motif } : {}),
    };
  }
  if (s.slot === 'chess-set') look.sets = { w: s.white, b: s.black };
  if (s.slot === 'aura') look.aura = s.particles;
  if (s.slot === 'trail') look.trail = s.particles;
  if (s.slot === 'finisher') look.finisher = s.particles;
  const effect = s.slot === 'aura' || s.slot === 'trail' || s.slot === 'finisher';
  const capture =
    s.slot === 'chess-set' && (s.white.veins !== undefined || s.black.veins !== undefined);
  return { game, look, effect, ...(capture ? { capture } : {}) };
}

/**
 * Ouvre l'aperçu dans un dialogue. `onTry` : « Essayer en partie » (absent : bouton masqué).
 * La scène est libérée à la fermeture.
 */
export async function openItemPreview(item: CatalogItem, onTry?: () => void): Promise<void> {
  const preview = previewLook(item);
  if (!preview) return;
  const titleId = `apercu-${item.id}`;
  const stage = h('div', { class: 'item-preview-stage' });
  const reduced = prefersReducedMotion();
  const capture = preview.game === 'chess' && preview.capture === true;
  const note = h(
    'p',
    { class: 'muted' },
    capture
      ? reduced
        ? 'Animations réduites : les veines d’or de la pièce prise sont montrées sans animation.'
        : 'Les veines d’or montrent la pièce prise. Fais glisser pour tourner la vue.'
      : preview.effect && reduced
        ? 'Animations réduites : l’effet n’est pas joué (réglage de ton appareil).'
        : 'Fais glisser pour tourner la vue.',
  );
  const close = h('button', { class: 'btn', type: 'button' }, 'Fermer');
  const tryBtn = onTry
    ? h('button', { class: 'btn btn-primary', type: 'button' }, 'Essayer en partie')
    : null;
  const dialog = h(
    'dialog',
    { class: 'item-preview', 'aria-labelledby': titleId },
    h('h2', { id: titleId }, `Aperçu : ${item.name}`),
    stage,
    note,
    h('div', { class: 'btn-row' }, close, ...(tryBtn ? [tryBtn] : [])),
  );
  document.body.append(dialog);
  dialog.showModal();

  let view: { dispose(): void; startFxBench(): void } | null = null;
  try {
    if (preview.game === 'chess') {
      const { ChessView } = await import('../chess/view3d');
      const chess = new ChessView(stage, {
        skeleton: false,
        orientation: 'w',
        showCoordinates: false,
        reducedMotion: reduced,
        look: preview.look,
      });
      chess.setState(createGame({ id: 'apercu', mode: 'local-hotseat' }), false);
      if (capture) chess.previewCapture(reduced);
      view = chess;
    } else {
      const { LudoView } = await import('../ludo/view3d');
      const game = createLudoGame({ id: 'apercu', playerCount: 4 });
      view = new LudoView(stage, game, {
        skeleton: false,
        present: [...LUDO_COLORS],
        reducedMotion: reduced,
        look: preview.look,
      });
    }
    if (preview.effect && !reduced) view.startFxBench();
  } catch (err) {
    if (!(err instanceof RendererUnavailableError)) console.error(err);
    stage.replaceWith(h('p', { class: 'panel-box' }, 'Aperçu 3D indisponible sur cet appareil.'));
  }

  close.addEventListener('click', () => dialog.close());
  tryBtn?.addEventListener('click', () => {
    dialog.close();
    onTry?.();
  });
  close.focus();
  await new Promise<void>((resolve) =>
    dialog.addEventListener(
      'close',
      () => {
        view?.dispose();
        dialog.remove();
        resolve();
      },
      { once: true },
    ),
  );
}

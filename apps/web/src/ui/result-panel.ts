import { h } from './dom';
import { toast } from './toast';
import { shareLink } from '../net/share';

/**
 * Fin de partie (Lot 2c), commun aux échecs et au Ludo :
 * - le panneau de résultat ne recouvre plus le plateau : sa hauteur est réservée en bas et la vue
 *   3D se cadre au-dessus (`setBottomInset`) ;
 * - « Partager le résultat » : une phrase avec le seul pseudo de celui qui partage, et le lien du
 *   site. Jamais le pseudo de l'adversaire ni le code de la salle.
 */

/** Suit la hauteur du panneau (affiché, masqué, redimensionné) et la réserve sous le plateau. */
export function keepBoardClear(
  panel: HTMLElement,
  stage: HTMLElement,
  setInset: (px: number) => void,
): () => void {
  const update = (): void => {
    if (panel.hidden || !panel.isConnected) return setInset(0);
    const s = stage.getBoundingClientRect();
    const p = panel.getBoundingClientRect();
    // Du haut du panneau au bas du plateau, avec une petite marge.
    setInset(Math.max(0, s.bottom - p.top + 12));
  };
  const resize = new ResizeObserver(update);
  resize.observe(panel);
  resize.observe(stage);
  const hidden = new MutationObserver(update);
  hidden.observe(panel, { attributes: true, attributeFilter: ['hidden'] });
  update();
  return () => {
    resize.disconnect();
    hidden.disconnect();
    setInset(0);
  };
}

export type ShareOutcome =
  | { kind: 'win' }
  | { kind: 'loss' }
  | { kind: 'draw' }
  | { kind: 'place'; place: number; of: number }
  /** Partie à plusieurs sur un même appareil : le vainqueur n'est pas forcément celui qui partage. */
  | { kind: 'winner'; winner: string; plural?: boolean };

export interface ResultToShare {
  game: 'chess' | 'ludo';
  outcome: ShareOutcome;
  /** Pseudo de celui qui partage (compte ou nom d'invité choisi) ; absent : « J'ai… ». */
  name?: string | undefined;
  /** Précision courte et anonyme : « mat en 12 coups », « 4 pions rentrés ». */
  detail?: string | undefined;
}

const GAME = { chess: 'aux échecs', ludo: 'au Ludo' } as const;

/** Phrase partagée : sans pseudo adverse, sans code de salle. */
export function resultText(r: ResultToShare): string {
  const who = r.name?.trim();
  const g = GAME[r.game];
  const detail = r.detail ? ` (${r.detail})` : '';
  const o = r.outcome;
  if (o.kind === 'winner')
    return `Partie ${g} terminée : ${o.winner} ${o.plural ? 'gagnent' : 'gagne'}${detail} !`;
  const verb =
    o.kind === 'win'
      ? 'gagné'
      : o.kind === 'draw'
        ? 'fait match nul'
        : o.kind === 'loss'
          ? 'perdu'
          : o.place === 1
            ? 'gagné'
            : `fini ${o.place}e sur ${o.of}`;
  const subject = who ? `${who} a` : 'J’ai';
  return `${subject} ${verb} ${g}${detail} ! Viens jouer :`;
}

/** Bouton « Partager le résultat » (feuille de partage, sinon copie du texte et du lien). */
export function shareResultButton(get: () => ResultToShare): HTMLButtonElement {
  return h(
    'button',
    {
      class: 'btn',
      type: 'button',
      onclick: () => {
        const text = resultText(get());
        // Lien du site seulement : la salle et son code restent privés.
        const url = `${location.origin}/`;
        void shareLink(
          { title: 'Salle de jeux 3D', text, url },
          {
            share: typeof navigator.share === 'function' ? (d) => navigator.share(d) : undefined,
            writeText: navigator.clipboard?.writeText
              ? (t) => navigator.clipboard.writeText(t === url ? `${text} ${url}` : t)
              : undefined,
          },
        ).then((res) => {
          if (res === 'copied') toast('Résultat copié : colle-le où tu veux.');
          else if (res === 'failed') toast('Partage impossible sur cet appareil.');
        });
      },
    },
    'Partager le résultat',
  ) as HTMLButtonElement;
}

import type { LevelInfo, ServerMessage } from '@jeux/protocol';
import { announce, prefersReducedMotion } from '../a11y/live';
import { h } from './dom';

/**
 * Écran de fin d'une partie arbitrée (lot 5a). Le serveur envoie un bilan `game_summary` ; on
 * l'affiche par étapes : résultat, puis la barre d'XP qui se remplit (passage de niveau compris),
 * puis la progression des quêtes (lot 5b), puis les succès débloqués. Avec « Réduire les
 * mouvements », tout s'affiche directement dans l'état final.
 *
 * Rien ici ne crédite quoi que ce soit : l'écran ne fait que montrer ce que le serveur a inscrit.
 */
export type GameSummary = Extract<ServerMessage, { type: 'game_summary' }>;

export const REWARD_NOTES = {
  'too-short': 'Partie trop courte : pas de gain ni de succès.',
  aborted: 'Partie interrompue : pas de gain.',
  'daily-cap': 'Plafond du jour atteint.',
  reduced: 'Gains réduits : beaucoup de parties aujourd’hui.',
} as const;

/** Un passage de la barre : niveau affiché, remplissage de départ et d'arrivée (0 à 1). */
export interface XpSegment {
  level: number;
  from: number;
  to: number;
}

const fraction = (l: LevelInfo): number => Math.min(1, Math.max(0, l.into / l.span));

/**
 * Passages de la barre d'XP d'un niveau à l'autre. Au-delà de `max` passages (gros gain), les
 * niveaux intermédiaires sont sautés : on garde le premier, le dernier et la fin.
 */
export function xpSegments(before: LevelInfo, after: LevelInfo, max = 3): XpSegment[] {
  if (after.level <= before.level) {
    return [{ level: before.level, from: fraction(before), to: fraction(after) }];
  }
  const segments: XpSegment[] = [{ level: before.level, from: fraction(before), to: 1 }];
  for (let level = before.level + 1; level < after.level; level++) {
    segments.push({ level, from: 0, to: 1 });
  }
  segments.push({ level: after.level, from: 0, to: fraction(after) });
  if (segments.length <= max) return segments;
  return [...segments.slice(0, max - 2), ...segments.slice(-2)];
}

export type EndStep = 'result' | 'xp' | 'quests' | 'achievements';

/** Étapes affichées, dans l'ordre (les sections vides sont omises). */
export function endSteps(s: GameSummary): EndStep[] {
  return [
    'result',
    'xp',
    ...(s.quests.length ? (['quests'] as const) : []),
    ...(s.achievements.length ? (['achievements'] as const) : []),
  ];
}

export function outcomeTitle(s: Pick<GameSummary, 'outcome' | 'game'>): string {
  if (s.outcome === 'win') return 'Victoire !';
  if (s.outcome === 'draw') return 'Partie nulle';
  return s.game === 'ludo' ? 'Partie terminée' : 'Défaite';
}

/** Résumé en une phrase, pour les lecteurs d'écran. */
export function summaryText(s: GameSummary): string {
  const parts = [outcomeTitle(s).replace(' !', '.')];
  parts.push(s.xp.gained > 0 ? `+${s.xp.gained} XP.` : 'Pas d’XP pour cette partie.');
  if (s.xp.after.level > s.xp.before.level) parts.push(`Niveau ${s.xp.after.level} atteint !`);
  else parts.push(`Niveau ${s.xp.after.level}.`);
  for (const q of s.quests) parts.push(`${q.title} : ${q.progress} sur ${q.target}.`);
  if (s.achievements.length) {
    parts.push(`Succès : ${s.achievements.map((a) => a.title).join(', ')}.`);
  }
  if (s.note) parts.push(REWARD_NOTES[s.note]);
  return parts.join(' ');
}

const GAME_NAMES = { chess: 'Échecs', ludo: 'Ludo' } as const;
const FILL_MS = 700;
const STEP_MS = 450;

// ---------------------------------------------------------------------------
// Affichage

const shown = new Set<string>();

/** Un écran de fin a-t-il déjà présenté cette partie ? (le toast de gains s'efface alors) */
export function hasEndScreen(gameId: string): boolean {
  return shown.has(gameId);
}

export function showEndScreen(
  s: GameSummary,
  reducedMotion = prefersReducedMotion(),
): HTMLDialogElement | null {
  if (shown.has(s.gameId)) return null;
  shown.add(s.gameId);

  const titleId = `end-${s.gameId.slice(0, 8)}`;
  const levelLabel = h('span', { class: 'xp-level' }, `Niveau ${s.xp.before.level}`);
  const fill = h('div', { class: 'xp-fill' });
  const bar = h(
    'div',
    {
      class: 'xp-bar',
      role: 'progressbar',
      'aria-valuemin': '0',
      'aria-valuemax': String(s.xp.after.span),
      'aria-valuenow': String(s.xp.after.into),
      'aria-label': `Niveau ${s.xp.after.level} : ${s.xp.after.into} sur ${s.xp.after.span} XP`,
    },
    fill,
  );
  const levelUp = h(
    'p',
    { class: 'level-up', hidden: true },
    `Niveau ${s.xp.after.level} atteint !`,
  );
  const gains: string[] = [];
  if (s.jetons) gains.push(`+${s.jetons} Jeton${s.jetons > 1 ? 's' : ''}`);
  if (s.eclats) gains.push(`+${s.eclats} Éclat${s.eclats > 1 ? 's' : ''}`);

  const sections: Record<EndStep, HTMLElement> = {
    result: h(
      'div',
      { class: 'end-step end-result' },
      h('p', { class: 'muted end-game' }, GAME_NAMES[s.game]),
      h('h2', { id: titleId }, outcomeTitle(s)),
      gains.length ? h('p', { class: 'end-gains' }, gains.join(' · ')) : null,
      s.note ? h('p', { class: 'muted end-note' }, REWARD_NOTES[s.note]) : null,
    ),
    xp: h(
      'div',
      { class: 'end-step end-xp' },
      h(
        'div',
        { class: 'xp-head' },
        levelLabel,
        h('strong', { class: 'xp-gained' }, s.xp.gained > 0 ? `+${s.xp.gained} XP` : '+0 XP'),
      ),
      bar,
      h(
        'p',
        { class: 'muted xp-count' },
        `${s.xp.after.into} / ${s.xp.after.span} XP vers le niveau ${s.xp.after.level + 1}`,
      ),
      levelUp,
    ),
    quests: h(
      'div',
      { class: 'end-step end-quests' },
      h('h3', {}, 'Quêtes du jour'),
      h(
        'ul',
        { class: 'plain-list' },
        ...s.quests.map((q) =>
          h(
            'li',
            { class: q.done ? 'is-done' : '' },
            h('span', {}, q.done ? `✓ ${q.title}` : q.title),
            h('progress', {
              class: 'achievement-progress',
              max: q.target,
              value: q.progress,
              'aria-label': `${q.title} : ${q.progress} sur ${q.target}`,
            }),
          ),
        ),
      ),
    ),
    achievements: h(
      'div',
      { class: 'end-step end-achievements' },
      h('h3', {}, s.achievements.length > 1 ? 'Succès débloqués' : 'Succès débloqué'),
      h('ul', { class: 'plain-list' }, ...s.achievements.map((a) => h('li', {}, `★ ${a.title}`))),
    ),
  };

  const steps = endSteps(s);
  const close = h('button', { class: 'btn btn-primary', type: 'button' }, 'Continuer');
  const dialog = h(
    'dialog',
    { class: 'end-screen', 'aria-labelledby': titleId },
    ...steps.map((step) => sections[step]),
    h('div', { class: 'btn-row' }, close),
  );
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
  announce(summaryText(s));

  const segments = xpSegments(s.xp.before, s.xp.after);
  const setFill = (value: number, animate: boolean): void => {
    fill.style.transition = animate ? `transform ${FILL_MS}ms var(--ease, ease-out)` : 'none';
    fill.style.transform = `scaleX(${value})`;
  };
  const last = segments[segments.length - 1];

  if (reducedMotion) {
    // État final, sans mouvement.
    setFill(last?.to ?? 0, false);
    levelLabel.textContent = `Niveau ${s.xp.after.level}`;
    levelUp.hidden = s.xp.after.level <= s.xp.before.level;
    return dialog;
  }

  for (const step of steps) sections[step].classList.add('is-pending');
  setFill(segments[0]?.from ?? 0, false);
  const open = (): boolean => dialog.open;
  const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

  void (async () => {
    for (const step of steps) {
      if (!open()) return;
      sections[step].classList.remove('is-pending');
      if (step === 'xp') {
        await wait(STEP_MS);
        for (const [i, seg] of segments.entries()) {
          if (!open()) return;
          levelLabel.textContent = `Niveau ${seg.level}`;
          if (i > 0) {
            setFill(seg.from, false);
            void fill.offsetWidth; // repart de zéro sans transition
          }
          setFill(seg.to, true);
          await wait(FILL_MS);
          if (seg.level > s.xp.before.level && seg.level === s.xp.after.level) {
            levelUp.hidden = false;
          }
        }
      }
      await wait(STEP_MS);
    }
  })();
  return dialog;
}

/** Branche l'écran de fin sur la connexion de présence (comptes connectés seulement). */
export function initEndScreens(presence: {
  on: (fn: (m: { type: string }) => void) => unknown;
}): void {
  presence.on((m) => {
    if (m.type === 'game_summary') showEndScreen(m as GameSummary);
  });
}

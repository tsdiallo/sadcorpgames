import { announce } from '../a11y/live';
import { toast } from '../ui/toast';
import { presence } from './presence';

/**
 * Gains de fin de partie (G6) : le serveur annonce, pour chaque partie arbitrée terminée, les Jetons
 * et Éclats gagnés et les succès débloqués — ou pourquoi il n'y en a pas (partie trop courte,
 * plafond du jour). « Jetons » et « Éclats » sont des noms de travail.
 */
const NOTES = {
  'too-short': 'Partie trop courte : pas de gain ni de succès.',
  aborted: 'Partie interrompue : pas de gain.',
  'daily-cap': 'Plafond de Jetons du jour atteint.',
  reduced: 'Gains réduits : beaucoup de parties aujourd’hui.',
} as const;

export function initRewardsToasts(): void {
  presence.on((m) => {
    if (m.type !== 'rewards') return;
    const parts: string[] = [];
    if (m.jetons || m.eclats) {
      parts.push(
        `+${m.jetons} Jeton${m.jetons > 1 ? 's' : ''}${m.eclats ? ` et +${m.eclats} Éclat${m.eclats > 1 ? 's' : ''}` : ''}`,
      );
    }
    if (m.achievements.length) {
      parts.push(`Succès : ${m.achievements.map((a) => a.title).join(', ')}`);
    }
    if (m.note) parts.push(NOTES[m.note]);
    if (!parts.length) return;
    const text = parts.join(' — ');
    toast(text, 7000);
    announce(text);
  });
}

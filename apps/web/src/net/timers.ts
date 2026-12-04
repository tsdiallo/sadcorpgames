import type { ChessClockMode } from '@jeux/protocol';
import { h, replace } from '../ui/dom';
import type { OnlineSession } from './session';

/**
 * Pendule d'échecs et minuteur de tour au Ludo (lot 3). Le serveur tient le temps et l'envoie à
 * chaque état ; le client ne fait que décompter à l'écran depuis la réception du message.
 */

/** Temps lisible : « 9:58 » (« 0:07.4 » sous 10 s), ou « 23 h 10 » en correspondance. */
export function formatClock(ms: number, mode: ChessClockMode): string {
  const t = Math.max(0, ms);
  if (mode === 'corr-24h') {
    const minutes = Math.floor(t / 60_000);
    const hours = Math.floor(minutes / 60);
    return hours > 0 ? `${hours} h ${String(minutes % 60).padStart(2, '0')}` : `${minutes} min`;
  }
  if (t < 10_000) {
    const tenths = Math.floor(t / 100);
    return `0:${String(Math.floor(tenths / 10)).padStart(2, '0')}.${tenths % 10}`;
  }
  const s = Math.ceil(t / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const SIDE_NAME = { w: 'Blancs', b: 'Noirs' } as const;
const LOW_TIME = 20_000;

/**
 * Temps critique (Lot 4) : le camp au trait a moins de LOW_TIME. Seul le temps compte, jamais la
 * position : la lumière du plateau se resserre sans rien révéler du jeu.
 */
export function clockCritical(
  c: { mode: ChessClockMode; remaining: { w: number; b: number }; at: number } | null,
  running: 'w' | 'b' | null,
  now: number,
): boolean {
  if (!c || c.mode === 'none' || c.mode === 'corr-24h' || !running) return false;
  return c.remaining[running] - (now - c.at) < LOW_TIME;
}

/** Deux pendules (Blancs, Noirs) ; masquées quand la partie n'en a pas. */
export function chessClocks(
  session: OnlineSession,
  onCritical: (critical: boolean) => void = () => {},
): { element: HTMLElement; dispose: () => void } {
  const element = h('div', {
    class: 'clocks',
    hidden: true,
    role: 'group',
    'aria-label': 'Pendule',
  });
  let lastAnnounced = '';
  const render = (): void => {
    const c = session.clock;
    const playing = (session.state as { status?: string } | null)?.status === 'playing';
    if (!c || c.mode === 'none') {
      element.hidden = true;
      onCritical(false);
      return;
    }
    element.hidden = false;
    const now = performance.now();
    const running = playing ? c.running : null;
    onCritical(clockCritical(c, running, now));
    const sides = (['w', 'b'] as const).map((side) => {
      const left = c.remaining[side] - (running === side ? now - c.at : 0);
      const low = c.mode !== 'corr-24h' && left < LOW_TIME;
      const cls = `clock${running === side ? ' clock-running' : ''}${low ? ' clock-low' : ''}`;
      return h(
        'div',
        { class: cls },
        h('span', { class: 'clock-side' }, SIDE_NAME[side]),
        h('span', { class: 'clock-time' }, formatClock(left, c.mode)),
      );
    });
    replace(element, ...sides);
    // Lecteurs d'écran : le libellé change seulement quand la pendule change de camp.
    const label = `Pendule. ${running ? `Le temps des ${SIDE_NAME[running]} s’écoule.` : 'Arrêtée.'}`;
    if (label !== lastAnnounced) {
      lastAnnounced = label;
      element.setAttribute('aria-label', label);
    }
  };
  const off = session.on((e) => {
    if (e.kind === 'state' || (e.kind === 'message' && e.message.type === 'clock')) render();
  });
  const timer = window.setInterval(render, 100);
  render();
  return {
    element,
    dispose: () => {
      off();
      window.clearInterval(timer);
    },
  };
}

type LudoColor = 'red' | 'green' | 'yellow' | 'blue';
const LUDO_NAME: Record<LudoColor, string> = {
  red: 'Rouge',
  green: 'Vert',
  yellow: 'Jaune',
  blue: 'Bleu',
};

/** Minuteur de tour au Ludo : barre qui se vide et secondes restantes ; masqué sans minuteur. */
export function ludoTurnTimer(session: OnlineSession): {
  element: HTMLElement;
  dispose: () => void;
} {
  const fill = h('span', { class: 'turn-timer-fill' });
  const text = h('span', { class: 'turn-timer-text' });
  const element = h(
    'div',
    { class: 'turn-timer', hidden: true },
    h('span', { class: 'turn-timer-bar', 'aria-hidden': 'true' }, fill),
    text,
  );
  const render = (): void => {
    const t = session.turnTimer;
    if (!t || !t.seat || t.totalMs <= 0) {
      element.hidden = true;
      return;
    }
    element.hidden = false;
    const left = Math.max(0, t.remainingMs - (performance.now() - t.at));
    const secs = Math.ceil(left / 1000);
    const mine = t.seat === session.mySeat;
    fill.style.width = `${(100 * left) / t.totalMs}%`;
    element.classList.toggle('turn-timer-low', left < 5_000);
    element.dataset['seat'] = t.seat;
    text.textContent = mine ? `À toi : ${secs} s` : `${LUDO_NAME[t.seat]} : ${secs} s`;
  };
  const off = session.on((e) => {
    if (e.kind === 'message' && e.message.type === 'turn_timer') render();
  });
  const timer = window.setInterval(render, 200);
  render();
  return {
    element,
    dispose: () => {
      off();
      window.clearInterval(timer);
    },
  };
}

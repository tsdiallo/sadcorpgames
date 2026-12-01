import { h } from './dom';

let current: HTMLElement | null = null;
let timer: number | undefined;

/** Message bref et non bloquant (role=status : relu par les lecteurs d'écran). */
export function toast(message: string, ms = 2200): void {
  current?.remove();
  window.clearTimeout(timer);
  const el = h('div', { class: 'toast', role: 'status' }, message);
  current = el;
  document.body.append(el);
  timer = window.setTimeout(() => {
    el.remove();
    if (current === el) current = null;
  }, ms);
}

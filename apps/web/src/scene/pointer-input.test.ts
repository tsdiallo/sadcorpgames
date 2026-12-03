import { afterEach, describe, expect, it, vi } from 'vitest';
import { LONG_PRESS_MS, PointerInput, type PointerLike } from './pointer-input';

function setup(dragOk = true) {
  const log: string[] = [];
  const input = new PointerInput({
    tap: (x, y) => log.push(`tap ${x},${y}`),
    dragStart: () => {
      log.push('dragStart');
      return dragOk;
    },
    dragMove: () => log.push('dragMove'),
    dragEnd: () => log.push('dragEnd'),
    dragCancel: () => log.push('dragCancel'),
    rotate: () => log.push('rotate'),
    twoFinger: () => log.push('twoFinger'),
    capture: () => {},
  });
  return { input, log };
}

const touch = (id: number, x: number, y: number, isPrimary = true): PointerLike => ({
  pointerId: id,
  pointerType: 'touch',
  button: 0,
  clientX: x,
  clientY: y,
  isPrimary,
});
const mouse = (x: number, y: number, button = 0): PointerLike => ({
  pointerId: 1,
  pointerType: 'mouse',
  button,
  clientX: x,
  clientY: y,
  isPrimary: true,
});

describe('PointerInput', () => {
  it('un tap au doigt produit un tap', () => {
    const { input, log } = setup();
    input.down(touch(5, 100, 100));
    input.up(touch(5, 102, 101));
    expect(log).toEqual(['tap 102,101']);
  });

  it('premier tap après un doigt resté en mémoire (capture perdue sans pointerup) : pas ignoré', () => {
    const { input, log } = setup();
    // Un toucher commence, puis un dialogue modal s'ouvre : le pointerup n'arrive jamais.
    input.down(touch(1, 50, 50));
    // Nouveau doigt, seul posé (pointeur primaire) : c'est un tap, pas un geste à deux doigts.
    input.down(touch(2, 100, 100));
    input.up(touch(2, 100, 100));
    expect(log).toEqual(['tap 100,100']);
  });

  it('capture perdue en plein toucher : le doigt est oublié', () => {
    const { input, log } = setup();
    input.down(touch(1, 50, 50));
    input.lost({ pointerId: 1 });
    input.down(touch(2, 80, 80, false)); // même non primaire, il est seul
    input.up(touch(2, 80, 80, false));
    expect(log).toEqual(['tap 80,80']);
  });

  it('deux doigts : geste de caméra, sans tap', () => {
    const { input, log } = setup();
    input.down(touch(1, 50, 50));
    input.down(touch(2, 150, 50, false));
    input.move(touch(2, 170, 50, false));
    input.up(touch(2, 170, 50, false));
    input.up(touch(1, 50, 50));
    expect(log).toEqual(['twoFinger']);
    // Le tap suivant fonctionne.
    input.down(touch(3, 60, 60));
    input.up(touch(3, 60, 60));
    expect(log.at(-1)).toBe('tap 60,60');
  });

  it('un doigt qui glisse ne fait pas de tap', () => {
    const { input, log } = setup();
    input.down(touch(1, 50, 50));
    input.move(touch(1, 90, 50));
    input.up(touch(1, 90, 50));
    expect(log).toEqual([]);
  });

  it('souris : clic court = tap, glisser = glisser-déposer', () => {
    const { input, log } = setup();
    input.down(mouse(10, 10));
    input.up(mouse(12, 12));
    input.down(mouse(10, 10));
    input.move(mouse(40, 10));
    input.up(mouse(60, 10));
    expect(log).toEqual(['tap 12,12', 'dragStart', 'dragMove', 'dragEnd']);
  });

  it('souris : une rotation (clic droit) relâchée hors de la page ne bloque pas le clic suivant', () => {
    const { input, log } = setup();
    input.down(mouse(10, 10, 2));
    // pointerup du clic droit jamais reçu ; clic gauche ensuite :
    input.down(mouse(30, 30));
    input.move(mouse(31, 30));
    input.up(mouse(31, 30));
    expect(log).toEqual(['tap 31,30']);
  });

  it('capture perdue pendant un glisser : le glisser est annulé', () => {
    const { input, log } = setup();
    input.down(mouse(10, 10));
    input.move(mouse(40, 10));
    input.lost({ pointerId: 1 });
    expect(log).toEqual(['dragStart', 'dragMove', 'dragCancel']);
    input.down(mouse(5, 5));
    input.up(mouse(5, 5));
    expect(log.at(-1)).toBe('tap 5,5');
  });

  describe('aperçu (survol, appui long)', () => {
    afterEach(() => vi.useRealTimers());

    function withPreview() {
      const log: string[] = [];
      const input = new PointerInput({
        tap: (x, y) => log.push(`tap ${x},${y}`),
        dragStart: () => false,
        dragMove: () => {},
        dragEnd: () => {},
        dragCancel: () => {},
        rotate: () => {},
        twoFinger: () => {},
        capture: () => {},
        preview: (x, y) => log.push(`preview ${x},${y}`),
        previewEnd: () => log.push('previewEnd'),
      });
      return { input, log };
    }

    it('la souris qui survole sans bouton donne un aperçu', () => {
      const { input, log } = withPreview();
      input.move(mouse(40, 50));
      expect(log).toEqual(['preview 40,50']);
    });

    it('appui long au doigt : aperçu, puis relâché sans tap', () => {
      vi.useFakeTimers();
      const { input, log } = withPreview();
      input.down(touch(1, 100, 100));
      vi.advanceTimersByTime(LONG_PRESS_MS);
      input.up(touch(1, 100, 100));
      expect(log).toEqual(['preview 100,100', 'previewEnd']);
    });

    it('un tap court reste un tap, sans aperçu', () => {
      vi.useFakeTimers();
      const { input, log } = withPreview();
      input.down(touch(1, 100, 100));
      vi.advanceTimersByTime(LONG_PRESS_MS - 100);
      input.up(touch(1, 100, 100));
      vi.advanceTimersByTime(500);
      expect(log).toEqual(['tap 100,100']);
    });

    it('un doigt qui glisse ou un deuxième doigt annulent l’appui long', () => {
      vi.useFakeTimers();
      const { input, log } = withPreview();
      input.down(touch(1, 100, 100));
      input.move(touch(1, 130, 100));
      vi.advanceTimersByTime(LONG_PRESS_MS);
      input.up(touch(1, 130, 100));
      input.down(touch(2, 10, 10));
      input.down(touch(3, 60, 60, false));
      vi.advanceTimersByTime(LONG_PRESS_MS);
      expect(log).toEqual([]);
    });
  });
});

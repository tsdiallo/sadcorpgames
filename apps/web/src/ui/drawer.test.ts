import { describe, expect, it } from 'vitest';
import { drawerController, type DialogLike, type DrawerTrigger } from './drawer';

/** Double d'un <dialog> : `close()` émet l'événement `close`, comme le navigateur. */
function fakeDialog(onClose: () => void): DialogLike & { opened: number } {
  let open = false;
  return {
    opened: 0,
    get open() {
      return open;
    },
    showModal() {
      open = true;
      this.opened++;
    },
    close() {
      open = false;
      onClose();
    },
  };
}

function fakeTrigger(): DrawerTrigger & { focused: number; attrs: Map<string, string> } {
  const attrs = new Map<string, string>();
  return {
    focused: 0,
    attrs,
    focus() {
      this.focused++;
    },
    setAttribute(name, value) {
      attrs.set(name, value);
    },
  };
}

function setup() {
  const trigger = fakeTrigger();
  let ctl: ReturnType<typeof drawerController> | null = null;
  const dialog = fakeDialog(() => ctl?.closed());
  ctl = drawerController(dialog, trigger);
  return { ctl, dialog, trigger };
}

describe('tiroir de la partie', () => {
  it('est fermé par défaut et s’ouvre en modal', () => {
    const { ctl, dialog, trigger } = setup();
    expect(ctl.isOpen).toBe(false);
    expect(trigger.attrs.get('aria-expanded')).toBe('false');
    ctl.open();
    expect(ctl.isOpen).toBe(true);
    expect(dialog.opened).toBe(1);
    expect(trigger.attrs.get('aria-expanded')).toBe('true');
    ctl.open(); // déjà ouvert : rien de plus
    expect(dialog.opened).toBe(1);
  });

  it('se ferme et rend le focus au bouton ☰', () => {
    const { ctl, trigger } = setup();
    ctl.open();
    ctl.close();
    expect(ctl.isOpen).toBe(false);
    expect(trigger.focused).toBe(1);
    expect(trigger.attrs.get('aria-expanded')).toBe('false');
  });

  it('un toucher hors du contenu le ferme, pas un toucher dedans', () => {
    const { ctl, trigger } = setup();
    ctl.open();
    ctl.click(false);
    expect(ctl.isOpen).toBe(true);
    ctl.click(true);
    expect(ctl.isOpen).toBe(false);
    expect(trigger.focused).toBe(1);
  });

  it('le bouton ☰ bascule ouverture et fermeture', () => {
    const { ctl } = setup();
    ctl.toggle();
    expect(ctl.isOpen).toBe(true);
    ctl.toggle();
    expect(ctl.isOpen).toBe(false);
  });
});

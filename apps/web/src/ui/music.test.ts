import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUDIO_DEFAULTS,
  loadAudioSettings,
  saveAudioSettings,
  type AudioSettings,
  type MusicMood,
} from '../persist/audio-settings';
import { STORAGE_PREFIX } from '../persist/storage';
import { CROSSFADE_S, MusicController, type MusicEngineLike } from './music';

/** Faux moteur : enregistre les fondus, sans Web Audio. */
function fakeHost() {
  const log: string[] = [];
  const volumes: number[] = [];
  return {
    log,
    volumes,
    create(mood: MusicMood): MusicEngineLike {
      log.push(`create ${mood}`);
      return {
        fadeIn: (s) => log.push(`in ${mood} ${s}`),
        fadeOut: (s) => log.push(`out ${mood} ${s}`),
      };
    },
    setVolume: (v: number) => volumes.push(v),
  };
}

function controller(settings: Partial<AudioSettings> = {}) {
  const saved: AudioSettings[] = [];
  const c = new MusicController({ ...AUDIO_DEFAULTS, ...settings }, (s) => saved.push(s));
  const host = fakeHost();
  c.attach(host);
  return { c, host, saved };
}

describe('réglages du son (persistance)', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('par défaut, la musique est coupée', () => {
    expect(loadAudioSettings().musicOn).toBe(false);
    expect(AUDIO_DEFAULTS.musicOn).toBe(false);
  });

  it('le choix est mémorisé', () => {
    const saved = {
      musicOn: true,
      mood: 'grande-salle' as const,
      musicVolume: 0.3,
      sfxVolume: 0.6,
      voiceVolume: 0.4,
      voicesOffline: false,
      voicesOnline: true,
      othersVoices: true,
    };
    saveAudioSettings(saved);
    expect(loadAudioSettings()).toEqual(saved);
  });

  it('une valeur abîmée revient au défaut, un volume hors bornes est ramené entre 0 et 1', () => {
    store.set(
      `${STORAGE_PREFIX}settings:audio`,
      JSON.stringify({ musicOn: 'oui', mood: 'disco', musicVolume: 7, sfxVolume: -1 }),
    );
    expect(loadAudioSettings()).toEqual({ ...AUDIO_DEFAULTS, musicVolume: 1, sfxVolume: 0 });
  });

  it('voix : actives hors ligne, coupées en ligne, celles des autres coupées, par défaut', () => {
    expect(loadAudioSettings()).toMatchObject({
      voicesOffline: true,
      voicesOnline: false,
      othersVoices: false,
    });
    store.set(
      `${STORAGE_PREFIX}settings:audio`,
      JSON.stringify({ voicesOnline: 'oui', voiceVolume: 3 }),
    );
    expect(loadAudioSettings()).toMatchObject({ voicesOnline: false, voiceVolume: 1 });
  });

  it('le contrôleur enregistre chaque changement', () => {
    const { c, saved } = controller();
    c.setEnabled(true);
    c.setMood('concentration');
    expect(saved.at(-1)).toMatchObject({ musicOn: true, mood: 'concentration' });
  });
});

describe('MusicController', () => {
  it('coupée par défaut : rien ne joue, même après un geste', () => {
    const { c, host } = controller();
    c.gesture();
    expect(c.playing).toBeNull();
    expect(host.log).toEqual([]);
  });

  it('activée mais sans geste : aucun démarrage', () => {
    const { c, host } = controller({ musicOn: true });
    expect(c.playing).toBeNull();
    expect(host.log).toEqual([]);
    c.gesture();
    expect(c.playing).toBe('calme');
    expect(host.log).toEqual(['create calme', `in calme ${CROSSFADE_S}`]);
  });

  it('attend que le moteur soit chargé', () => {
    const c = new MusicController({ ...AUDIO_DEFAULTS, musicOn: true }, () => undefined);
    c.gesture();
    expect(c.playing).toBeNull();
    const host = fakeHost();
    c.attach(host);
    expect(c.playing).toBe('calme');
  });

  it('fondu de 2 s entre deux ambiances', () => {
    const { c, host } = controller({ musicOn: true });
    c.gesture();
    host.log.length = 0;
    c.setMood('grande-salle');
    expect(host.log).toEqual(['out calme 2', 'create grande-salle', 'in grande-salle 2']);
  });

  it('se tait en arrière-plan et reprend au retour', () => {
    const { c, host } = controller({ musicOn: true });
    c.gesture();
    c.setHidden(true);
    expect(c.playing).toBeNull();
    expect(host.log.at(-1)).toMatch(/^out calme/);
    c.setHidden(false);
    expect(c.playing).toBe('calme');
  });

  it('couper la musique l’arrête', () => {
    const { c, host } = controller({ musicOn: true });
    c.gesture();
    c.setEnabled(false);
    expect(c.playing).toBeNull();
    expect(host.log.at(-1)).toMatch(/^out calme/);
  });

  it('le volume de la musique est transmis au moteur et borné', () => {
    const { c, host } = controller();
    c.setMusicVolume(1.4);
    expect(host.volumes.at(-1)).toBe(1);
    expect(c.settings.musicVolume).toBe(1);
  });
});

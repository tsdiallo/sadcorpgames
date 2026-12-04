import {
  loadAudioSettings,
  saveAudioSettings,
  type AudioSettings,
  type MusicMood,
} from '../persist/audio-settings';

/**
 * Musique de fond : quand jouer, quoi, à quel volume. La synthèse elle-même (music-engine.ts) est
 * chargée à part, quand le navigateur est inactif après le premier rendu.
 *
 * Règles :
 * - coupée par défaut, choix mémorisé ;
 * - ne démarre jamais sans un geste de l'utilisateur (politique autoplay des navigateurs) ;
 * - fondu de 2 s entre deux ambiances ;
 * - se tait quand l'onglet passe en arrière-plan, et reprend au retour.
 */

export const CROSSFADE_S = 2;
const PAUSE_FADE_S = 0.4;

/** Ce que le contrôleur attend du moteur (le vrai, ou un faux dans les tests). */
export interface MusicEngineLike {
  fadeIn(seconds: number): void;
  fadeOut(seconds: number): void;
}

export interface MusicHostLike {
  create(mood: MusicMood): MusicEngineLike | null;
  setVolume(volume: number): void;
}

export class MusicController {
  private host: MusicHostLike | null = null;
  private gestured = false;
  private hidden = false;
  private current: { mood: MusicMood; engine: MusicEngineLike } | null = null;

  constructor(
    private state: AudioSettings,
    private readonly save: (settings: AudioSettings) => void,
  ) {}

  get settings(): Readonly<AudioSettings> {
    return this.state;
  }

  get playing(): MusicMood | null {
    return this.current?.mood ?? null;
  }

  /** Le moteur est chargé : la musique peut démarrer si tout le reste le permet. */
  attach(host: MusicHostLike): void {
    this.host = host;
    host.setVolume(this.state.musicVolume);
    this.sync();
  }

  /** Premier geste de l'utilisateur (clic, touche) : l'audio a le droit de démarrer. */
  gesture(): void {
    this.gestured = true;
    this.sync();
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    this.sync(PAUSE_FADE_S);
  }

  setEnabled(on: boolean): void {
    this.update({ musicOn: on });
  }

  setMood(mood: MusicMood): void {
    this.update({ mood });
  }

  setMusicVolume(volume: number): void {
    this.update({ musicVolume: Math.min(1, Math.max(0, volume)) });
    this.host?.setVolume(this.state.musicVolume);
  }

  setSfxVolume(volume: number): void {
    this.update({ sfxVolume: Math.min(1, Math.max(0, volume)) });
  }

  /** Lot 5 : volume et interrupteurs des voix (lus par ui/voice.ts à chaque réplique). */
  setVoices(
    patch: Partial<
      Pick<AudioSettings, 'voiceVolume' | 'voicesOffline' | 'voicesOnline' | 'othersVoices'>
    >,
  ): void {
    const next = { ...patch };
    if (next.voiceVolume !== undefined)
      next.voiceVolume = Math.min(1, Math.max(0, next.voiceVolume));
    this.update(next);
  }

  private update(patch: Partial<AudioSettings>): void {
    this.state = { ...this.state, ...patch };
    this.save(this.state);
    this.sync();
  }

  private sync(fade = CROSSFADE_S): void {
    const wanted = this.state.musicOn && this.gestured && !this.hidden && this.host !== null;
    if (!wanted) {
      if (this.current) {
        this.current.engine.fadeOut(this.hidden ? PAUSE_FADE_S : Math.min(fade, 1));
        this.current = null;
      }
      return;
    }
    if (this.current?.mood === this.state.mood || !this.host) return;
    // Nouvelle ambiance : l'ancienne s'efface pendant que la nouvelle monte.
    this.current?.engine.fadeOut(fade);
    const engine = this.host.create(this.state.mood);
    this.current = engine ? { mood: this.state.mood, engine } : null;
    engine?.fadeIn(fade);
  }
}

// ---------------------------------------------------------------------------
// Instance de l'application

let controller: MusicController | null = null;

export function music(): MusicController {
  controller ??= new MusicController(loadAudioSettings(), saveAudioSettings);
  return controller;
}

/**
 * Au démarrage : branche le premier geste et la visibilité de l'onglet, puis charge le moteur
 * quand le navigateur est inactif (après le premier rendu, sans retarder le jeu).
 */
export function initMusic(deps: {
  onFirstGesture: (listener: () => void) => void;
  audioContext: () => AudioContext | null;
}): void {
  const m = music();
  deps.onFirstGesture(() => m.gesture());
  document.addEventListener('visibilitychange', () => m.setHidden(document.hidden));
  const load = (): void => {
    void import('./music-engine').then(({ createMusicHost }) =>
      m.attach(createMusicHost(deps.audioContext, m.settings.musicVolume)),
    );
  };
  if ('requestIdleCallback' in window) window.requestIdleCallback(load, { timeout: 4000 });
  else setTimeout(load, 1500);
}

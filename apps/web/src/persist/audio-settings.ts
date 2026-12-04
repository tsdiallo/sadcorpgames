import { readJson, writeJson } from './storage';

/**
 * Réglages du son et de la musique (locaux, aucune donnée personnelle). Fichier à part de
 * settings.ts : l'accueil le charge, et settings.ts tire le moteur d'échecs avec lui.
 */

export const MUSIC_MOODS = ['calme', 'concentration', 'grande-salle'] as const;
export type MusicMood = (typeof MUSIC_MOODS)[number];

export const MUSIC_MOOD_LABELS: Record<MusicMood, string> = {
  calme: 'Calme',
  concentration: 'Concentration',
  'grande-salle': 'Grande salle',
};

export interface AudioSettings {
  /** Musique de fond : coupée par défaut, elle ne démarre qu'après un geste. */
  musicOn: boolean;
  mood: MusicMood;
  /** Volumes de 0 à 1, réglés séparément. */
  musicVolume: number;
  sfxVolume: number;
  /** Lot 5 : volume des voix (répliques des packs de voix). */
  voiceVolume: number;
  /** Voix hors ligne (contre l'ordinateur, à deux sur un appareil) : actives par défaut. */
  voicesOffline: boolean;
  /** Voix en ligne : coupées par défaut. */
  voicesOnline: boolean;
  /** En ligne, entendre aussi les répliques du pack des autres joueurs : non par défaut. */
  othersVoices: boolean;
}

const AUDIO_KEY = 'settings:audio';
export const AUDIO_DEFAULTS: AudioSettings = {
  musicOn: false,
  mood: 'calme',
  musicVolume: 0.5,
  sfxVolume: 0.8,
  voiceVolume: 0.8,
  voicesOffline: true,
  voicesOnline: false,
  othersVoices: false,
};

function volume(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : fallback;
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function loadAudioSettings(): AudioSettings {
  const raw = readJson(AUDIO_KEY);
  if (typeof raw !== 'object' || raw === null) return { ...AUDIO_DEFAULTS };
  const r = raw as Record<string, unknown>;
  return {
    musicOn: r['musicOn'] === true,
    mood: MUSIC_MOODS.find((m) => m === r['mood']) ?? AUDIO_DEFAULTS.mood,
    musicVolume: volume(r['musicVolume'], AUDIO_DEFAULTS.musicVolume),
    sfxVolume: volume(r['sfxVolume'], AUDIO_DEFAULTS.sfxVolume),
    voiceVolume: volume(r['voiceVolume'], AUDIO_DEFAULTS.voiceVolume),
    voicesOffline: flag(r['voicesOffline'], AUDIO_DEFAULTS.voicesOffline),
    voicesOnline: flag(r['voicesOnline'], AUDIO_DEFAULTS.voicesOnline),
    othersVoices: flag(r['othersVoices'], AUDIO_DEFAULTS.othersVoices),
  };
}

export function saveAudioSettings(settings: AudioSettings): void {
  writeJson(AUDIO_KEY, settings);
}

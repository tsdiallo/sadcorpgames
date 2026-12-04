import { MUSIC_MOODS, MUSIC_MOOD_LABELS } from '../persist/audio-settings';
import { h } from './dom';
import { music } from './music';
import { play, setSfxVolume } from './sound';

let uid = 0;

/**
 * Réglages du son : musique (marche/arrêt, ambiance, volume) et volume des effets. Le même bloc
 * sert dans le menu ☰ de l'accueil et dans le tiroir des parties ; il lit l'état à sa création.
 */
export function audioControls(): HTMLElement {
  const m = music();
  const id = `audio-${++uid}`;
  const s = m.settings;

  const toggle = h('input', { type: 'checkbox', id: `${id}-on` });
  toggle.checked = s.musicOn;

  const mood = h(
    'select',
    { class: 'select', id: `${id}-mood` },
    ...MUSIC_MOODS.map((value) => h('option', { value }, MUSIC_MOOD_LABELS[value])),
  );
  mood.value = s.mood;

  const slider = (key: string, value: number): HTMLInputElement => {
    const input = h('input', {
      type: 'range',
      id: `${id}-${key}`,
      min: '0',
      max: '100',
      step: '5',
    });
    input.value = String(Math.round(value * 100));
    return input;
  };
  const musicVolume = slider('music', s.musicVolume);
  const sfxVolume = slider('sfx', s.sfxVolume);
  const voiceVolume = slider('voice', s.voiceVolume);
  const check = (key: string, on: boolean): HTMLInputElement => {
    const input = h('input', { type: 'checkbox', id: `${id}-${key}` });
    input.checked = on;
    return input;
  };
  // Lot 5 : voix. Hors ligne actives, en ligne coupées, celles des autres sur choix.
  const voicesOffline = check('voices-offline', s.voicesOffline);
  const voicesOnline = check('voices-online', s.voicesOnline);
  const othersVoices = check('voices-others', s.othersVoices);

  toggle.addEventListener('change', () => m.setEnabled(toggle.checked));
  mood.addEventListener('change', () => {
    const next = MUSIC_MOODS.find((v) => v === mood.value);
    if (next) m.setMood(next);
  });
  musicVolume.addEventListener('input', () => m.setMusicVolume(Number(musicVolume.value) / 100));
  sfxVolume.addEventListener('input', () => setSfxVolume(Number(sfxVolume.value) / 100));
  // Au relâcher : on mémorise et on fait entendre le niveau choisi.
  sfxVolume.addEventListener('change', () => {
    m.setSfxVolume(Number(sfxVolume.value) / 100);
    play('place');
  });

  voiceVolume.addEventListener('change', () => {
    m.setVoices({ voiceVolume: Number(voiceVolume.value) / 100 });
    void import('../voice/runtime').then((v) => v.previewVoice());
  });
  voicesOffline.addEventListener('change', () =>
    m.setVoices({ voicesOffline: voicesOffline.checked }),
  );
  voicesOnline.addEventListener('change', () =>
    m.setVoices({ voicesOnline: voicesOnline.checked }),
  );
  othersVoices.addEventListener('change', () =>
    m.setVoices({ othersVoices: othersVoices.checked }),
  );

  return h(
    'div',
    { class: 'audio-controls' },
    h('label', { class: 'check', for: toggle.id }, toggle, 'Musique de fond'),
    h('label', { class: 'audio-field', for: mood.id }, h('span', {}, 'Ambiance'), mood),
    h(
      'label',
      { class: 'audio-field', for: musicVolume.id },
      h('span', {}, 'Volume de la musique'),
      musicVolume,
    ),
    h(
      'label',
      { class: 'audio-field', for: sfxVolume.id },
      h('span', {}, 'Volume des effets'),
      sfxVolume,
    ),
    h(
      'label',
      { class: 'audio-field', for: voiceVolume.id },
      h('span', {}, 'Volume des voix'),
      voiceVolume,
    ),
    h('label', { class: 'check', for: voicesOffline.id }, voicesOffline, 'Voix hors ligne'),
    h('label', { class: 'check', for: voicesOnline.id }, voicesOnline, 'Voix en ligne'),
    h(
      'label',
      { class: 'check', for: othersVoices.id },
      othersVoices,
      'Voix des autres joueurs (en ligne)',
    ),
  );
}

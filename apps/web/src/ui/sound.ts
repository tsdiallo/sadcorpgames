import { loadAudioSettings } from '../persist/audio-settings';
import { readJson, writeJson } from '../persist/storage';

/**
 * Sons du jeu (bonus), synthétisés avec WebAudio : aucun fichier audio, donc aucune question de
 * licence. Le contexte audio n'est créé qu'après un geste de l'utilisateur (politique autoplay) ;
 * aucune musique ne démarre seule. Le même contexte sert à la musique de fond (ui/music.ts) ; les
 * effets passent par leur propre bus de volume.
 *
 * Sourdine : bouton sur l'accueil, choix mémorisé. Par défaut, son actif sur ordinateur et coupé
 * sur mobile (appareils tactiles).
 */
export type SoundName =
  | 'place'
  | 'capture'
  | 'dice'
  | 'step'
  | 'finish'
  | 'check'
  | 'turn'
  | 'rank-up'
  | 'rank-lost'
  | 'combo'
  | 'heartbeat'
  | 'promote'
  | 'win';

const KEY = 'settings:sound';
let ctx: AudioContext | null = null;
let sfxBus: GainNode | null = null;
let sfxVolume = 0.8;
let enabled: boolean | null = null;
const gestureListeners = new Set<() => void>();
let gestured = false;

export function isSoundEnabled(): boolean {
  if (enabled === null) {
    const saved = readJson(KEY);
    enabled = typeof saved === 'boolean' ? saved : !window.matchMedia('(pointer: coarse)').matches;
  }
  return enabled;
}

export function setSoundEnabled(on: boolean): void {
  enabled = on;
  writeJson(KEY, on);
  if (on) unlock();
}

/**
 * Contexte audio partagé (effets et musique). À n'appeler que sur un geste de l'utilisateur ou
 * après : sinon le navigateur le laisse suspendu. Retourne null si WebAudio est indisponible.
 */
export function audioContext(): AudioContext | null {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
  } catch {
    ctx = null; // WebAudio indisponible : le jeu reste silencieux
  }
  return ctx;
}

/** À appeler sur un geste utilisateur : crée ou réveille le contexte audio des effets. */
export function unlock(): void {
  if (!isSoundEnabled()) return;
  audioContext();
}

/** Volume des effets, de 0 à 1 (réglage mémorisé dans audio-settings). */
export function setSfxVolume(volume: number): void {
  sfxVolume = Math.min(1, Math.max(0, volume));
  if (sfxBus && ctx) sfxBus.gain.setTargetAtTime(sfxVolume, ctx.currentTime, 0.05);
}

function output(): AudioNode | null {
  if (!ctx) return null;
  if (!sfxBus) {
    sfxBus = ctx.createGain();
    sfxBus.gain.value = sfxVolume;
    sfxBus.connect(ctx.destination);
  }
  return sfxBus;
}

/** Un geste a-t-il déjà eu lieu ? (La musique n'a le droit de démarrer qu'après.) */
export function hasGestured(): boolean {
  return gestured;
}

/** Appelé au premier geste de l'utilisateur (immédiatement s'il a déjà eu lieu). */
export function onFirstGesture(listener: () => void): () => void {
  if (gestured) {
    listener();
    return () => undefined;
  }
  gestureListeners.add(listener);
  return () => gestureListeners.delete(listener);
}

// Le premier geste de l'utilisateur débloque l'audio.
if (typeof window !== 'undefined') {
  sfxVolume = loadAudioSettings().sfxVolume;
  const once = (): void => {
    gestured = true;
    unlock();
    for (const listener of gestureListeners) listener();
    gestureListeners.clear();
    window.removeEventListener('pointerdown', once);
    window.removeEventListener('keydown', once);
  };
  window.addEventListener('pointerdown', once);
  window.addEventListener('keydown', once);
}

/**
 * Pack de sons équipé (G7, cosmétique) : hauteur et timbre des sons tonals. Sons des AUTRES
 * joueurs : jamais appliqués (chacun n'entend que son propre pack).
 */
let pack: { pitch: number; wave: OscillatorType } = { pitch: 1, wave: 'triangle' };

export function setSoundPack(next: { pitch: number; wave: OscillatorType } | null): void {
  pack = next
    ? { pitch: Math.min(2, Math.max(0.5, next.pitch)), wave: next.wave }
    : { pitch: 1, wave: 'triangle' };
}

/** Joue un son (silencieux si coupé ou si l'audio n'est pas encore débloqué). */
export function play(name: SoundName, delaySeconds = 0): void {
  if (!isSoundEnabled() || !ctx || ctx.state !== 'running') return;
  const t = ctx.currentTime + delaySeconds;
  switch (name) {
    case 'place':
      thud(t, 190, 0.18, 0.09);
      click(t, 0.12, 2400);
      return;
    case 'capture':
      thud(t, 150, 0.22, 0.12);
      click(t, 0.2, 1800);
      click(t + 0.06, 0.12, 3200);
      return;
    case 'step':
      click(t, 0.07, 2800);
      return;
    case 'check':
      tone(t, 660, 0.08, 0.12);
      tone(t + 0.1, 880, 0.08, 0.12);
      return;
    case 'turn':
      // Alerte de tour (onglet en arrière-plan) : deux notes douces.
      tone(t, 587, 0.07, 0.16);
      tone(t + 0.14, 784, 0.07, 0.2);
      return;
    case 'finish':
      [523, 659, 784].forEach((f, i) => tone(t + i * 0.09, f, 0.1, 0.14));
      return;
    case 'rank-up':
      // Rang de chasseur (Lot 3) : trois notes qui montent vite, plus courtes que l'arrivée.
      [587, 740, 988].forEach((f, i) => tone(t + i * 0.06, f, 0.09, 0.1));
      return;
    case 'rank-lost':
      // Le pion pris perd son rang : deux notes qui retombent, sous le bruit de la prise.
      tone(t + 0.12, 494, 0.07, 0.14);
      tone(t + 0.24, 330, 0.07, 0.22);
      return;
    case 'combo':
      // Série de prises (Lot 4) : deux notes vives, plus hautes à chaque prise de la série.
      tone(t, 784, 0.08, 0.08);
      tone(t + 0.07, 1047, 0.09, 0.12);
      return;
    case 'heartbeat':
      // Tension (Lot 4) : battement sourd, deux coups graves.
      thud(t, 70, 0.3, 0.14);
      thud(t + 0.2, 62, 0.22, 0.16);
      return;
    case 'promote':
      // Promotion (Lot 4) : arpège clair qui monte.
      [523, 784, 1047].forEach((f, i) => tone(t + i * 0.05, f, 0.08, 0.16));
      return;
    case 'win':
      // Victoire (Lot 4) : quatre notes, la dernière tenue.
      [523, 659, 784].forEach((f, i) => tone(t + i * 0.1, f, 0.1, 0.12));
      tone(t + 0.3, 1047, 0.11, 0.45);
      return;
    case 'dice':
      // Calé sur l'animation du dé : chute, trois rebonds (36 %, 62 %, 80 %, 90 % de 1,05 s).
      for (const [at, gain] of [
        [0.0, 0.1],
        [0.38, 0.22],
        [0.65, 0.16],
        [0.84, 0.1],
        [0.94, 0.06],
      ] as const) {
        click(t + at, gain, 1500 + Math.random() * 1500);
        thud(t + at, 230, gain * 0.6, 0.05);
      }
      return;
  }
}

/** Lot 5 : leitmotiv d'un Légendaire (notes déjà calculées par cosmetics/leitmotiv.ts). */
export function playMotif(
  notes: readonly { freq: number; at: number; dur: number; gain: number }[],
  wave: OscillatorType,
  delaySeconds = 0,
): void {
  if (!isSoundEnabled() || !ctx || ctx.state !== 'running') return;
  const t = ctx.currentTime + delaySeconds;
  for (const n of notes) tone(t + n.at, n.freq, n.gain, n.dur, wave);
}

function thud(t: number, freq: number, gain: number, duration: number): void {
  const out = output();
  if (!ctx || !out) return;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq * pack.pitch, t);
  osc.frequency.exponentialRampToValueAtTime(freq * pack.pitch * 0.5, t + duration);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  osc.connect(g).connect(out);
  osc.start(t);
  osc.stop(t + duration + 0.02);
}

function click(t: number, gain: number, cutoff: number): void {
  const out = output();
  if (!ctx || !out) return;
  const length = Math.floor(ctx.sampleRate * 0.03);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = cutoff;
  const g = ctx.createGain();
  g.gain.value = gain;
  src.connect(filter).connect(g).connect(out);
  src.start(t);
}

function tone(
  t: number,
  freq: number,
  gain: number,
  duration: number,
  // Leitmotiv : timbre et hauteur propres à l'objet, indépendants du pack de sons.
  own?: OscillatorType,
): void {
  const out = output();
  if (!ctx || !out) return;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = own ?? pack.wave;
  osc.frequency.value = own ? freq : freq * pack.pitch;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  osc.connect(g).connect(out);
  osc.start(t);
  osc.stop(t + duration + 0.02);
}

import { readJson, writeJson } from '../persist/storage';

/**
 * Sons du jeu (bonus), synthétisés avec WebAudio : aucun fichier audio, donc aucune question de
 * licence. Le contexte audio n'est créé qu'après un geste de l'utilisateur (politique autoplay) ;
 * aucune musique ne démarre seule.
 *
 * Sourdine : bouton sur l'accueil, choix mémorisé. Par défaut, son actif sur ordinateur et coupé
 * sur mobile (appareils tactiles).
 */
export type SoundName = 'place' | 'capture' | 'dice' | 'step' | 'finish' | 'check';

const KEY = 'settings:sound';
let ctx: AudioContext | null = null;
let enabled: boolean | null = null;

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

/** À appeler sur un geste utilisateur : crée ou réveille le contexte audio. */
export function unlock(): void {
  if (!isSoundEnabled()) return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
  } catch {
    ctx = null; // WebAudio indisponible : le jeu reste silencieux
  }
}

// Le premier geste de l'utilisateur débloque l'audio.
if (typeof window !== 'undefined') {
  const once = (): void => {
    unlock();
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
    case 'finish':
      [523, 659, 784].forEach((f, i) => tone(t + i * 0.09, f, 0.1, 0.14));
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

function thud(t: number, freq: number, gain: number, duration: number): void {
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq * pack.pitch, t);
  osc.frequency.exponentialRampToValueAtTime(freq * pack.pitch * 0.5, t + duration);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  osc.connect(g).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + duration + 0.02);
}

function click(t: number, gain: number, cutoff: number): void {
  if (!ctx) return;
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
  src.connect(filter).connect(g).connect(ctx.destination);
  src.start(t);
}

function tone(t: number, freq: number, gain: number, duration: number): void {
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = pack.wave;
  osc.frequency.value = freq * pack.pitch;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  osc.connect(g).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + duration + 0.02);
}

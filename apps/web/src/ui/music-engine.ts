import type { MusicMood } from '../persist/audio-settings';

/**
 * Musique de fond générative (Web Audio) : aucun fichier, aucune question de licence, et jamais
 * deux fois la même chose. Chaque ambiance enchaîne une grille d'accords (nappe de trois voix et
 * basse) sur laquelle un arpège doux choisit ses notes au hasard parmi les notes de l'accord.
 * Un écho filtré tient lieu de réverbération (moins coûteux qu'un convolueur sur téléphone).
 *
 * Polyphonie : 3 voix de nappe, 1 basse, 1 à 2 notes d'arpège, plus les fins de notes qui se
 * chevauchent : 6 à 10 oscillateurs en régime établi (le double pendant les 2 s d'un fondu).
 *
 * Ce module est chargé à part, après le premier rendu (voir ui/music.ts).
 */

export interface Chord {
  bass: number;
  voices: readonly [number, number, number];
}

export interface MoodPlan {
  bpm: number;
  /** Tonique, en numéro de note MIDI (60 = do central). */
  root: number;
  /** Accords : basse et trois voix de nappe, en demi-tons au-dessus de la tonique. */
  chords: readonly Chord[];
  /** Mesures (de 4 temps) par accord. */
  barsPerChord: number;
  /** Notes que l'arpège ajoute à celles de l'accord (demi-tons au-dessus de la tonique). */
  colour: readonly number[];
  /** Hauteur de l'arpège au-dessus de la nappe, en octaves. */
  arpOctave: number;
  /** Probabilité de jouer une note à chaque croche. */
  arpDensity: number;
  padWave: OscillatorType;
  arpWave: OscillatorType;
  /** Fréquence de coupure du filtre de la nappe (Hz). */
  padCutoff: number;
  /** Écho : retard en temps, réinjection (0 à 1), part du signal traité. */
  echoBeats: number;
  echoFeedback: number;
  echoMix: number;
}

export const MOODS: Record<MusicMood, MoodPlan> = {
  // Ré majeur, lent : Imaj7 – vi7 – IVmaj7 – Vsus4.
  calme: {
    bpm: 64,
    root: 50,
    chords: [
      { bass: 0, voices: [4, 7, 11] },
      { bass: 9, voices: [12, 16, 19] },
      { bass: 5, voices: [9, 12, 16] },
      { bass: 7, voices: [7, 12, 14] },
    ],
    barsPerChord: 2,
    colour: [2, 9],
    arpOctave: 1,
    arpDensity: 0.32,
    padWave: 'triangle',
    arpWave: 'sine',
    padCutoff: 900,
    echoBeats: 0.75,
    echoFeedback: 0.35,
    echoMix: 0.3,
  },
  // La mineur dorien, pulsation plus nette mais sobre : i7 – IV – i7 – VII.
  concentration: {
    bpm: 82,
    root: 45,
    chords: [
      { bass: 0, voices: [3, 7, 10] },
      { bass: 5, voices: [9, 12, 17] },
      { bass: 0, voices: [3, 7, 10] },
      { bass: -2, voices: [5, 10, 14] },
    ],
    barsPerChord: 1,
    colour: [2, 5],
    arpOctave: 2,
    arpDensity: 0.5,
    padWave: 'sine',
    arpWave: 'triangle',
    padCutoff: 1100,
    echoBeats: 0.5,
    echoFeedback: 0.25,
    echoMix: 0.22,
  },
  // Fa majeur, ample : I – iii – vi – IV, longue résonance comme dans une grande salle.
  'grande-salle': {
    bpm: 70,
    root: 41,
    chords: [
      { bass: 0, voices: [7, 12, 16] },
      { bass: 4, voices: [7, 11, 16] },
      { bass: 9, voices: [9, 12, 16] },
      { bass: 5, voices: [9, 12, 17] },
    ],
    barsPerChord: 2,
    colour: [2, 14],
    arpOctave: 2,
    arpDensity: 0.28,
    padWave: 'sawtooth',
    arpWave: 'sine',
    padCutoff: 650,
    echoBeats: 1,
    echoFeedback: 0.5,
    echoMix: 0.38,
  },
};

export function midiToHz(note: number): number {
  return 440 * 2 ** ((note - 69) / 12);
}

/** Générateur pseudo-aléatoire reproductible (mulberry32) : les tests fixent la graine. */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Notes permises à l'arpège sur un accord : celles de l'accord et les couleurs de l'ambiance. */
export function arpPool(plan: MoodPlan, chordIndex: number): number[] {
  const chord = plan.chords[chordIndex % plan.chords.length] ?? plan.chords[0];
  const base = plan.root + 12 * plan.arpOctave;
  return [...new Set([...(chord?.voices ?? [0, 4, 7]), ...plan.colour])]
    .sort((x, y) => x - y)
    .map((n) => base + n);
}

/**
 * Arpège d'une mesure (8 croches) : null = silence. Jamais deux fois de suite la même note, et
 * des pas courts de préférence (mouvement mélodique doux).
 */
export function arpBar(
  plan: MoodPlan,
  chordIndex: number,
  rng: () => number,
  previous: number | null = null,
): (number | null)[] {
  const pool = arpPool(plan, chordIndex);
  const bar: (number | null)[] = [];
  let last = previous;
  for (let step = 0; step < 8; step++) {
    // Les temps forts jouent un peu plus souvent que les contretemps.
    const density = step % 2 === 0 ? plan.arpDensity * 1.25 : plan.arpDensity * 0.75;
    if (rng() >= density) {
      bar.push(null);
      continue;
    }
    const candidates = pool.filter((n) => n !== last);
    const near =
      last === null ? candidates : candidates.filter((n) => Math.abs(n - (last ?? n)) <= 7);
    const choices = near.length ? near : candidates;
    const note = choices[Math.floor(rng() * choices.length)] ?? pool[0] ?? plan.root;
    bar.push(note);
    last = note;
  }
  return bar;
}

// ---------------------------------------------------------------------------
// Moteur Web Audio

const LOOKAHEAD_S = 0.6;
const TICK_MS = 150;

export interface MusicEngine {
  fadeIn(seconds: number): void;
  /** Fondu de sortie puis arrêt définitif (nœuds libérés). */
  fadeOut(seconds: number): void;
}

class GenerativeMusic implements MusicEngine {
  private readonly out: GainNode;
  private readonly pad: BiquadFilterNode;
  private readonly echo: DelayNode;
  private readonly nodes: AudioNode[] = [];
  private readonly rng = makeRng(Math.floor(Math.random() * 2 ** 31));
  private timer: ReturnType<typeof setInterval> | null = null;
  private nextBar: number;
  private bar = 0;
  private lastArp: number | null = null;

  constructor(
    private readonly ctx: AudioContext,
    destination: AudioNode,
    private readonly plan: MoodPlan,
  ) {
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(destination);

    this.pad = ctx.createBiquadFilter();
    this.pad.type = 'lowpass';
    this.pad.frequency.value = plan.padCutoff;
    this.pad.Q.value = 0.4;
    this.pad.connect(this.out);

    // Écho filtré, réinjecté : la « salle ».
    const beat = 60 / plan.bpm;
    this.echo = ctx.createDelay(2);
    this.echo.delayTime.value = Math.min(1.9, plan.echoBeats * beat);
    const feedback = ctx.createGain();
    feedback.gain.value = plan.echoFeedback;
    const damp = ctx.createBiquadFilter();
    damp.type = 'lowpass';
    damp.frequency.value = 2200;
    const wet = ctx.createGain();
    wet.gain.value = plan.echoMix;
    this.echo.connect(damp).connect(feedback).connect(this.echo);
    damp.connect(wet).connect(this.out);
    this.nodes.push(this.pad, this.echo, feedback, damp, wet);

    this.nextBar = ctx.currentTime + 0.1;
    this.timer = setInterval(() => this.schedule(), TICK_MS);
    this.schedule();
  }

  fadeIn(seconds: number): void {
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setValueAtTime(this.out.gain.value, t);
    this.out.gain.linearRampToValueAtTime(1, t + seconds);
  }

  fadeOut(seconds: number): void {
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setValueAtTime(this.out.gain.value, t);
    this.out.gain.linearRampToValueAtTime(0, t + seconds);
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    // Laisse s'éteindre les notes déjà programmées et l'écho, puis libère tout.
    setTimeout(
      () => {
        this.out.disconnect();
        for (const node of this.nodes) node.disconnect();
      },
      (seconds + LOOKAHEAD_S + 4) * 1000,
    );
  }

  private schedule(): void {
    const horizon = this.ctx.currentTime + LOOKAHEAD_S;
    const barLength = (4 * 60) / this.plan.bpm;
    // Après une longue pause (onglet en arrière-plan), on repart de maintenant sans rattrapage.
    if (this.nextBar < this.ctx.currentTime - barLength) this.nextBar = this.ctx.currentTime + 0.05;
    while (this.nextBar < horizon) {
      this.playBar(this.nextBar, barLength);
      this.nextBar += barLength;
      this.bar++;
    }
  }

  private playBar(t: number, barLength: number): void {
    const { plan } = this;
    const chordIndex = Math.floor(this.bar / plan.barsPerChord) % plan.chords.length;
    if (this.bar % plan.barsPerChord === 0) {
      const chord = plan.chords[chordIndex] ?? { bass: 0, voices: [4, 7, 11] };
      const length = barLength * plan.barsPerChord;
      chord.voices.forEach((n, i) =>
        this.voice(t, plan.root + 12 + n, length, plan.padWave, 0.06, this.pad, (i - 1) * 6),
      );
      this.voice(t, plan.root + chord.bass, length, 'sine', 0.1, this.out);
    }
    const eighth = barLength / 8;
    const notes = arpBar(plan, chordIndex, this.rng, this.lastArp);
    notes.forEach((note, step) => {
      if (note === null) return;
      this.lastArp = note;
      this.pluck(t + step * eighth, note);
    });
  }

  /** Note tenue : attaque et extinction lentes (nappe, basse). */
  private voice(
    t: number,
    note: number,
    length: number,
    wave: OscillatorType,
    level: number,
    to: AudioNode,
    detuneCents = 0,
  ): void {
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = wave;
    osc.frequency.value = midiToHz(note);
    osc.detune.value = detuneCents;
    const attack = Math.min(1.6, length * 0.3);
    const release = 1.2;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + attack);
    g.gain.setValueAtTime(level, t + length);
    g.gain.linearRampToValueAtTime(0, t + length + release);
    osc.connect(g).connect(to);
    osc.start(t);
    osc.stop(t + length + release + 0.05);
    osc.onended = () => g.disconnect();
  }

  /** Note d'arpège : attaque nette, extinction douce, envoyée aussi dans l'écho. */
  private pluck(t: number, note: number): void {
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = this.plan.arpWave;
    osc.frequency.value = midiToHz(note);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.75);
    osc.connect(g);
    g.connect(this.out);
    g.connect(this.echo);
    osc.start(t);
    osc.stop(t + 0.8);
    osc.onended = () => g.disconnect();
  }
}

export interface MusicHost {
  create(mood: MusicMood): MusicEngine | null;
  setVolume(volume: number): void;
}

/**
 * Hôte de la musique : un bus de volume sur le contexte partagé. `context` n'est appelé qu'au
 * premier `create`, donc après un geste de l'utilisateur.
 */
export function createMusicHost(
  context: () => AudioContext | null,
  initialVolume: number,
): MusicHost {
  let bus: GainNode | null = null;
  let volume = initialVolume;
  // Courbe de volume perçue : le curseur à mi-course donne un quart de l'amplitude.
  const gain = (v: number): number => v * v * 0.9;
  return {
    create(mood) {
      const ctx = context();
      if (!ctx) return null;
      if (!bus) {
        bus = ctx.createGain();
        bus.gain.value = gain(volume);
        bus.connect(ctx.destination);
      }
      return new GenerativeMusic(ctx, bus, MOODS[mood]);
    },
    setVolume(v) {
      volume = v;
      const ctx = bus?.context;
      if (bus && ctx) bus.gain.setTargetAtTime(gain(v), ctx.currentTime, 0.08);
    },
  };
}

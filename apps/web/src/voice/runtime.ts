import type { GameEvent, GameEventBus } from '../game/game-events';
import { myStyle, otherStyle } from '../cosmetics/store';
import { h } from '../ui/dom';
import { music } from '../ui/music';
import { audioContext, isSoundEnabled } from '../ui/sound';
import { CueSelector, VoiceDirector, type Speaker } from './director';
import { loadMyVoice, myClip } from './my-voice';
import { lineOf, PACK_STYLE, type VoiceLineId, type VoicePackId } from './packs';

/**
 * Voix dans le navigateur (Lot 5) : synthèse locale (`speechSynthesis`), bip du Robot en WebAudio,
 * enregistrements de « Ma voix » lus depuis cet appareil. Branché sur le bus d'événements de jeu :
 * seuls les coups EN DIRECT parlent (jamais un rattrapage ni une reprise).
 */

const browserSpeaker: Speaker = {
  speak(text, lang, { rate, pitch, volume }) {
    if (typeof speechSynthesis === 'undefined') return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.rate = rate;
    u.pitch = pitch;
    u.volume = volume;
    const voice = speechSynthesis.getVoices().find((v) => v.lang.replace('_', '-') === lang);
    if (voice) u.voice = voice;
    speechSynthesis.cancel(); // jamais d'empilement
    speechSynthesis.speak(u);
  },
  beep(volume) {
    const ctx = audioContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(880, t);
    osc.frequency.setValueAtTime(1320, t + 0.06);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.08 * volume + 0.0001, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.15);
  },
  playClip(clip, volume) {
    const url = URL.createObjectURL(clip);
    const audio = new Audio(url);
    audio.volume = volume;
    const free = (): void => URL.revokeObjectURL(url);
    audio.addEventListener('ended', free, { once: true });
    audio.addEventListener('error', free, { once: true });
    void audio.play().catch(free);
  },
};

let director: VoiceDirector | null = null;

export function voiceDirector(speaker: Speaker = browserSpeaker): VoiceDirector {
  director ??= new VoiceDirector({
    speaker,
    settings: () => music().settings,
    soundOn: isSoundEnabled,
    now: () => performance.now(),
    clip: myClip,
  });
  return director;
}

/**
 * Fait entendre mon pack au niveau choisi (réglage du volume, boutique). Passe outre l'anti-spam
 * et les interrupteurs : c'est un aperçu demandé, pas une réplique de partie.
 */
export function previewVoice(pack: VoicePackId = myVoicePack(), line: VoiceLineId = 'check'): void {
  void loadMyVoice().then(() => {
    const volume = music().settings.voiceVolume;
    if (volume <= 0) return;
    if (pack === 'ma-voix') {
      const clip = myClip(line);
      if (clip) browserSpeaker.playClip(clip, volume);
      return;
    }
    const l = lineOf(pack, line);
    const style = PACK_STYLE[pack];
    if (style.beep) browserSpeaker.beep(volume);
    browserSpeaker.speak(l.text, l.lang === 'wo' ? 'fr-FR' : l.lang, {
      rate: style.rate,
      pitch: style.pitch,
      volume,
    });
  });
}

/** Mon pack équipé (l'objet de base est le Commentateur). */
export function myVoicePack(): VoicePackId {
  return myStyle('voice')?.pack ?? 'commentateur';
}

/** Pack d'un autre joueur, d'après l'identifiant transmis par le serveur. */
export function otherVoicePack(itemId: string | undefined): VoicePackId {
  return otherStyle('voice', itemId)?.pack ?? 'commentateur';
}

export interface VoiceWiring {
  online: boolean;
  /** Camps joués depuis cet appareil. */
  mine: (color: string) => boolean;
  colors: () => readonly string[];
  /** Pack d'un camp qui n'est pas le mien (en ligne) ; null : personne (ordinateur, place vide). */
  otherPack: (color: string) => VoicePackId | null;
  /** Où afficher le sous-titre de la réplique. */
  host: () => HTMLElement | null;
}

/** Abonne les voix au bus de la partie. Renvoie la fonction de désabonnement. */
export function attachVoices(bus: GameEventBus, w: VoiceWiring): () => void {
  void loadMyVoice();
  const selector = new CueSelector(w.mine, w.colors);
  let batch: GameEvent[] = [];
  const flush = (): void => {
    const events = batch;
    batch = [];
    const cue = selector.pick(events);
    if (!cue) return;
    const pack = cue.mine ? myVoicePack() : w.otherPack(cue.speaker);
    const said = voiceDirector().say(cue.line, pack, { online: w.online, mine: cue.mine });
    const host = w.host();
    if (said && host) showVoiceCaption(host, said.text);
  };
  return bus.on((e) => {
    // Un coup = un lot d'événements émis ensemble : on choisit UNE réplique pour le lot.
    if (batch.length === 0) queueMicrotask(flush);
    batch.push(e);
  });
}

/** Sous-titre de la réplique, en bas du cadre (hors plateau, ne capte aucun pointeur). */
export function showVoiceCaption(host: HTMLElement, text: string): void {
  host.querySelector('.voice-caption')?.remove();
  const el = h('div', { class: 'voice-caption', 'aria-hidden': 'true' }, `« ${text} »`);
  host.append(el);
  setTimeout(() => el.remove(), 1800);
}

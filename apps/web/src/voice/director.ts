import type { AudioSettings } from '../persist/audio-settings';
import type { GameEvent } from '../game/game-events';
import { lineOf, PACK_STYLE, type VoiceLineId, type VoicePackId } from './packs';

/**
 * Qui parle, quand (Lot 5). Règles :
 * - au plus UNE réplique toutes les 5 s, tous joueurs confondus (anti-spam) : une réplique de trop
 *   est abandonnée, jamais mise en file ;
 * - hors ligne : voix actives par défaut (réglage « voicesOffline ») ;
 * - en ligne : mes voix coupées par défaut (« voicesOnline ») ; celles des autres seulement si
 *   j'ai activé « voix des autres » ; le pack « Ma voix » d'un autre joueur n'est jamais entendu
 *   (le serveur ne le transmet d'ailleurs pas) ;
 * - sourdine générale du jeu : aucune voix ;
 * - rien n'attend une réplique : la partie continue (la voix est un ornement local).
 */

export const VOICE_COOLDOWN_MS = 5000;

export interface Speaker {
  /** Synthèse locale du navigateur. */
  speak(text: string, lang: string, opts: { rate: number; pitch: number; volume: number }): void;
  /** Court bip électronique (pack Robot), sur le bus des voix. */
  beep(volume: number): void;
  /** Enregistrement du joueur (pack Ma voix). */
  playClip(clip: Blob, volume: number): void;
}

export interface Utterance {
  line: VoiceLineId;
  pack: VoicePackId;
  /** Texte affiché en sous-titre (accessibilité : la voix n'est jamais la seule trace). */
  text: string;
}

export interface VoiceDirectorDeps {
  speaker: Speaker;
  settings: () => Readonly<AudioSettings>;
  soundOn: () => boolean;
  now: () => number;
  /** Enregistrement de « Ma voix » pour une réplique (null : pas encore enregistrée). */
  clip: (line: VoiceLineId) => Blob | null;
}

export class VoiceDirector {
  private last = -Infinity;

  constructor(private readonly deps: VoiceDirectorDeps) {}

  /**
   * Fait dire une réplique par un pack. `mine` : le pack est celui du joueur de cet appareil.
   * Renvoie ce qui a été dit (null : rien, par réglage, anti-spam ou absence d'enregistrement).
   */
  say(
    line: VoiceLineId,
    pack: VoicePackId | null,
    ctx: { online: boolean; mine: boolean },
  ): Utterance | null {
    if (!pack || !this.allowed(pack, ctx)) return null;
    const now = this.deps.now();
    if (now - this.last < VOICE_COOLDOWN_MS) return null;
    const volume = this.deps.settings().voiceVolume;
    if (volume <= 0) return null;
    let text: string;
    if (pack === 'ma-voix') {
      const clip = this.deps.clip(line);
      if (!clip) return null;
      this.deps.speaker.playClip(clip, volume);
      text = lineOf('commentateur', line).text;
    } else {
      const l = lineOf(pack, line);
      const style = PACK_STYLE[pack];
      if (style.beep) this.deps.speaker.beep(volume);
      // Wolof : aucune voix système ; une voix française le lit au plus près.
      this.deps.speaker.speak(l.text, l.lang === 'wo' ? 'fr-FR' : l.lang, {
        rate: style.rate,
        pitch: style.pitch,
        volume,
      });
      text = l.text;
    }
    this.last = now;
    return { line, pack, text };
  }

  private allowed(pack: VoicePackId, ctx: { online: boolean; mine: boolean }): boolean {
    if (!this.deps.soundOn()) return false;
    const s = this.deps.settings();
    if (!ctx.online) return ctx.mine && s.voicesOffline;
    if (ctx.mine) return s.voicesOnline;
    return s.othersVoices && pack !== 'ma-voix';
  }
}

/** Une réplique à dire : laquelle, et par le pack de quel camp. */
export interface Cue {
  line: VoiceLineId;
  /** Camp dont le pack parle (couleur d'échecs ou de Ludo). */
  speaker: string;
  /** Ce camp est joué depuis cet appareil. */
  mine: boolean;
}

/**
 * Choisit la réplique d'un coup à partir de ses événements (tous du même `seq`). Une seule par
 * coup, la plus forte : échecs — mat (« Bien joué », dit par le camp maté) > échec > prise ;
 * Ludo — prise en série (« Combo ! ») > prise > arrivée à la maison ; fin de partie au Ludo :
 * « Bien joué » dit par mes couleurs battues.
 */
export class CueSelector {
  private comboColor: string | null = null;
  private comboCount = 0;

  constructor(
    /** Camps joués depuis cet appareil (pour savoir qui félicite à la fin). */
    private readonly mine: (color: string) => boolean,
    /** Camps de la partie (pour le « Bien joué » des perdants au Ludo). */
    private readonly colors: () => readonly string[],
  ) {}

  pick(events: readonly GameEvent[]): Cue | null {
    const first = events[0];
    if (!first) return null;
    const types = new Set(events.map((e) => e.type));
    if (first.game === 'chess') {
      if (types.has('mate')) {
        const loser = first.color === 'w' ? 'b' : 'w';
        return { line: 'well-played', speaker: loser, mine: this.mine(loser) };
      }
      if (types.has('check')) return { line: 'check', speaker: first.color, mine: first.mine };
      if (types.has('capture')) return { line: 'capture', speaker: first.color, mine: first.mine };
      return null;
    }
    // Ludo : la main passe à une autre couleur → la série de prises repart de zéro.
    if (types.has('roll') && first.color !== this.comboColor) {
      this.comboColor = null;
      this.comboCount = 0;
    }
    if (types.has('win')) {
      const loser = this.colors().find((c) => c !== first.color && this.mine(c));
      return loser ? { line: 'well-played', speaker: loser, mine: true } : null;
    }
    if (types.has('capture')) {
      if (first.color === this.comboColor) this.comboCount++;
      else {
        this.comboColor = first.color;
        this.comboCount = 1;
      }
      const line = this.comboCount >= 2 ? 'combo' : 'capture';
      return { line, speaker: first.color, mine: first.mine };
    }
    if (types.has('home')) return { line: 'home', speaker: first.color, mine: first.mine };
    return null;
  }
}

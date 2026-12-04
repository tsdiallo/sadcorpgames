import { describe, expect, it } from 'vitest';
import { AUDIO_DEFAULTS, type AudioSettings } from '../persist/audio-settings';
import type { GameEvent } from '../game/game-events';
import { CueSelector, VOICE_COOLDOWN_MS, VoiceDirector, type Speaker } from './director';
import { BASE_LINES, GRIOT_LINES, lineOf, VOICE_LINES } from './packs';

function setup(patch: Partial<AudioSettings> = {}, soundOn = true) {
  const said: string[] = [];
  const langs: string[] = [];
  const speaker: Speaker = {
    speak: (text, lang) => {
      said.push(text);
      langs.push(lang);
    },
    beep: () => said.push('bip'),
    playClip: () => said.push('clip'),
  };
  let t = 0;
  const clips = new Map<string, Blob>();
  const d = new VoiceDirector({
    speaker,
    settings: () => ({ ...AUDIO_DEFAULTS, ...patch }),
    soundOn: () => soundOn,
    now: () => t,
    clip: (line) => clips.get(line) ?? null,
  });
  return { d, said, langs, clips, advance: (ms: number) => (t += ms) };
}

const offline = { online: false, mine: true };

describe('voix : réglages', () => {
  it('hors ligne, mes voix parlent par défaut', () => {
    const { d, said } = setup();
    expect(d.say('check', 'commentateur', offline)?.text).toBe('Échec !');
    expect(said).toEqual(['Échec !']);
  });

  it('en ligne, les voix sont coupées par défaut, les miennes comme celles des autres', () => {
    const { d, said } = setup();
    expect(d.say('check', 'commentateur', { online: true, mine: true })).toBeNull();
    expect(d.say('check', 'robot', { online: true, mine: false })).toBeNull();
    expect(said).toEqual([]);
  });

  it('les voix des autres ne s’entendent que si je les ai activées', () => {
    const { d, said } = setup({ othersVoices: true });
    expect(d.say('capture', 'robot', { online: true, mine: false })?.text).toBe('I got you!');
    expect(said).toEqual(['bip', 'I got you!']);
  });

  it('« Ma voix » d’un autre joueur n’est jamais entendue', () => {
    const { d, clips } = setup({ othersVoices: true });
    clips.set('capture', new Blob(['x']));
    expect(d.say('capture', 'ma-voix', { online: true, mine: false })).toBeNull();
  });

  it('sourdine générale ou volume des voix à zéro : rien', () => {
    expect(setup({}, false).d.say('check', 'commentateur', offline)).toBeNull();
    expect(setup({ voiceVolume: 0 }).d.say('check', 'commentateur', offline)).toBeNull();
  });
});

describe('voix : anti-spam', () => {
  it('au plus une réplique toutes les 5 s, la suivante est abandonnée (pas de file)', () => {
    const { d, said, advance } = setup();
    expect(d.say('capture', 'commentateur', offline)).not.toBeNull();
    advance(VOICE_COOLDOWN_MS - 1);
    expect(d.say('check', 'commentateur', offline)).toBeNull();
    advance(1);
    expect(d.say('home', 'commentateur', offline)).not.toBeNull();
    expect(said).toEqual(['I got you!', 'On rentre !']);
  });

  it('une réplique refusée (réglage, enregistrement absent) ne consomme pas le délai', () => {
    const { d } = setup();
    expect(d.say('capture', 'ma-voix', offline)).toBeNull();
    expect(d.say('capture', 'commentateur', offline)).not.toBeNull();
  });
});

describe('voix : packs', () => {
  it('Ma voix joue l’enregistrement local du joueur', () => {
    const { d, said, clips } = setup();
    clips.set('home', new Blob(['x']));
    expect(d.say('home', 'ma-voix', offline)?.text).toBe('On rentre !');
    expect(said).toEqual(['clip']);
  });

  it('une réplique non validée n’est jamais dite : le Griot retombe sur la réplique de base', () => {
    for (const id of VOICE_LINES) {
      const line = lineOf('griot', id);
      expect(line.validated).toBe(true);
      if (!GRIOT_LINES[id].validated) expect(line).toBe(BASE_LINES[id]);
    }
  });

  it('le Griot dit ses cinq répliques validées en wolof, lues par une voix française', () => {
    const { d, said, langs } = setup();
    expect(d.say('check', 'griot', offline)?.text).toBe('Moytul sa buur !');
    expect(said).toEqual(['Moytul sa buur !']);
    expect(langs).toEqual(['fr-FR']);
    for (const id of VOICE_LINES) expect(lineOf('griot', id)).toBe(GRIOT_LINES[id]);
  });

  it('les répliques de base sont validées et chaque réplique en wolof porte son sens', () => {
    for (const id of VOICE_LINES) {
      expect(BASE_LINES[id].validated).toBe(true);
      expect(GRIOT_LINES[id].gloss).toBeTruthy();
    }
  });
});

describe('voix : quelle réplique pour quel coup', () => {
  const chess = (types: string[], color: 'w' | 'b', mine: boolean): GameEvent[] =>
    types.map((type) => ({ game: 'chess', type, seq: 1, mine, color, square: 'e4' }) as GameEvent);
  const ludo = (types: string[], color: string, mine: boolean): GameEvent[] =>
    types.map((type) => ({ game: 'ludo', type, seq: 1, mine, color }) as GameEvent);

  it('échecs : le mat fait dire « Bien joué » au camp maté, l’échec passe avant la prise', () => {
    const s = new CueSelector(
      (c) => c === 'w',
      () => ['w', 'b'],
    );
    expect(s.pick(chess(['move', 'capture', 'check'], 'w', true))).toEqual({
      line: 'check',
      speaker: 'w',
      mine: true,
    });
    expect(s.pick(chess(['move', 'capture'], 'b', false))?.line).toBe('capture');
    expect(s.pick(chess(['move', 'mate'], 'b', false))).toEqual({
      line: 'well-played',
      speaker: 'w',
      mine: true,
    });
    expect(s.pick(chess(['move'], 'w', true))).toBeNull();
  });

  it('Ludo : deux prises de suite de la même couleur donnent « Combo ! », la main qui passe remet à zéro', () => {
    const s = new CueSelector(
      (c) => c === 'red',
      () => ['red', 'green'],
    );
    expect(s.pick(ludo(['roll', 'move', 'capture'], 'red', true))?.line).toBe('capture');
    expect(s.pick(ludo(['roll', 'move', 'capture'], 'red', true))?.line).toBe('combo');
    expect(s.pick(ludo(['roll', 'move'], 'green', false))).toBeNull();
    expect(s.pick(ludo(['roll', 'move', 'capture'], 'red', true))?.line).toBe('capture');
    expect(s.pick(ludo(['move', 'home'], 'red', true))?.line).toBe('home');
  });

  it('Ludo : la victoire d’un autre fait dire « Bien joué » à mes couleurs battues', () => {
    const s = new CueSelector(
      (c) => c === 'red',
      () => ['red', 'green'],
    );
    expect(s.pick(ludo(['home', 'win'], 'green', false))).toEqual({
      line: 'well-played',
      speaker: 'red',
      mine: true,
    });
    expect(s.pick(ludo(['home', 'win'], 'red', true))).toBeNull();
  });
});

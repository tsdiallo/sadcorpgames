import type { ClientMessage, Seat, ServerMessage } from '@jeux/protocol';
import { iceServersFor, loadIceConfig, type IceConfig } from './ice.js';

/**
 * Voix d'une salle (lot 5) : WebRTC audio en pair-à-pair, maillage complet (jusqu'à 4 joueurs).
 * Le serveur ne voit jamais le son : il tient la liste des joueurs entrés dans la voix, relaie la
 * signalisation entre eux seulement, et donne les serveurs ICE. Règles :
 * - réservée aux comptes connectés (un invité n'a jamais la voix) ;
 * - chacun entre de lui-même, après l'avertissement sur l'adresse IP (accord explicite) ;
 * - signalisation relayée seulement entre deux joueurs qui sont tous deux dans la voix ;
 * - débit limité (rafale de candidats ICE permise, pas d'inondation).
 */
export interface VoiceMember {
  userId: string | null;
  seat: Seat;
}

export interface VoiceHost {
  members(): readonly VoiceMember[];
  humanSeats(): number;
  send(member: VoiceMember, message: ServerMessage): void;
  reject(member: VoiceMember, message: string): void;
  changed(): void;
}

export type VoiceMessage = Extract<ClientMessage, { type: `voice_${string}` }>;

/** Rafale de 60 signaux, puis 20 par seconde (une négociation complète en compte une douzaine). */
const BURST = 60;
const PER_SECOND = 20;

export class RoomVoice {
  private readonly joined = new Set<VoiceMember>();
  private readonly budget = new WeakMap<VoiceMember, { tokens: number; last: number }>();
  ice: IceConfig = loadIceConfig();

  constructor(private readonly host: VoiceHost) {}

  info(viewer: VoiceMember): { allowed: boolean; on: Seat[] } | null {
    if (this.host.humanSeats() < 2) return null;
    return {
      allowed: viewer.userId !== null,
      on: this.host
        .members()
        .filter((m) => this.joined.has(m))
        .map((m) => m.seat),
    };
  }

  inVoice(m: VoiceMember): boolean {
    return this.joined.has(m);
  }

  private take(m: VoiceMember): boolean {
    const now = Date.now();
    const b = this.budget.get(m) ?? { tokens: BURST, last: now };
    b.tokens = Math.min(BURST, b.tokens + ((now - b.last) / 1000) * PER_SECOND);
    b.last = now;
    this.budget.set(m, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }

  handle(member: VoiceMember, message: VoiceMessage): void {
    if (this.host.humanSeats() < 2) return;
    if (message.type === 'voice_join') {
      if (message.on && member.userId === null) {
        return this.host.reject(
          member,
          'La voix est réservée aux joueurs connectés à un compte. Le chat texte reste disponible.',
        );
      }
      if (message.on === this.joined.has(member)) {
        if (message.on) this.sendConfig(member); // nouvel essai : identifiants neufs
        return;
      }
      if (message.on) {
        this.joined.add(member);
        this.sendConfig(member);
      } else {
        this.joined.delete(member);
      }
      this.host.changed();
      return;
    }
    // voice_signal
    if (!this.joined.has(member) || !this.take(member)) return;
    if (!message.description && !message.candidate) return;
    const target = this.host.members().find((m) => m.seat === message.to);
    if (!target || target === member || !this.joined.has(target)) return;
    this.host.send(target, {
      type: 'voice_signal',
      from: member.seat,
      ...(message.description ? { description: message.description } : {}),
      ...(message.candidate ? { candidate: message.candidate } : {}),
    });
  }

  /** Serveurs ICE (identifiants TURN neufs) pour un joueur de la voix. */
  sendConfig(member: VoiceMember): void {
    if (!this.joined.has(member)) return;
    this.host.send(member, { type: 'voice_config', ...iceServersFor(this.ice) });
  }

  /** Un joueur quitte la salle : il sort de la voix. */
  remove(member: VoiceMember): boolean {
    return this.joined.delete(member);
  }

  clear(): void {
    this.joined.clear();
  }
}

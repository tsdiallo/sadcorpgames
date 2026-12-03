import {
  CHAT_MAX,
  QUICK_PHRASES,
  type ChatEntry,
  type ClientMessage,
  type Seat,
  type ServerMessage,
} from '@jeux/protocol';
import type { ChatReportStore } from './reports.js';

/**
 * Chat d'une salle (lot 4). Le serveur reste seul juge : longueur, nettoyage, débit, accord de
 * chacun pour le texte libre. Les messages ne vivent qu'en mémoire, le temps de la salle : rien
 * n'est écrit en base, sauf l'extrait minimal joint à un signalement.
 */

/** Membre de salle, vu du chat (sous-ensemble de `Member`). */
export interface ChatMember {
  playerId: string;
  userId: string | null;
  seat: Seat;
  displayName: string;
}

export interface ChatHost {
  /** Code et jeu de la salle (lus à la demande). */
  where(): { code: string; game: 'chess' | 'ludo' };
  members(): readonly ChatMember[];
  /** Places humaines de la salle : pas de chat dans une partie contre l'ordinateur seul. */
  humanSeats(): number;
  send(member: ChatMember, message: ServerMessage): void;
  reject(member: ChatMember, message: string): void;
  /** L'état du chat a changé : renvoyer l'état de la salle. */
  changed(): void;
}

export type ChatMessage = Extract<ClientMessage, { type: `chat_${string}` }>;

/** Messages récents gardés en mémoire (historique au retour, extrait d'un signalement). */
const LOG_SIZE = 50;
/** Extrait joint à un signalement : derniers messages de la personne signalée. */
const REPORT_EXCERPT = 20;
/** Signalements par joueur et par salle. */
const REPORTS_PER_MEMBER = 3;

/** Seau à jetons : `burst` d'un coup, puis un jeton toutes les `everyMs`. */
class Bucket {
  private tokens: number;
  private last = Date.now();
  constructor(
    private readonly burst: number,
    private readonly everyMs: number,
  ) {
    this.tokens = burst;
  }
  take(): boolean {
    const now = Date.now();
    this.tokens = Math.min(this.burst, this.tokens + (now - this.last) / this.everyMs);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

/**
 * Caractères retirés d'un message : contrôles (sauf tabulation et retour à la ligne, ramenés à
 * une espace), inversions du sens du texte, espaces et remplissages invisibles. Les liants
 * d'émojis (U+200D) et sélecteurs de variante restent.
 */
const STRIPPED = new Set<number>([
  0xad, 0x61c, 0x115f, 0x1160, 0x17b4, 0x17b5, 0x180e, 0x200b, 0x200e, 0x200f, 0x3164, 0xfeff,
  0xffa0,
]);
function stripped(cp: number): boolean {
  return (
    (cp < 0x20 && cp !== 0x09 && cp !== 0x0a) ||
    (cp >= 0x7f && cp <= 0x9f) ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x206f) ||
    STRIPPED.has(cp)
  );
}

/** Message libre nettoyé (au plus CHAT_MAX caractères), ou chaîne vide. */
export function cleanChatText(raw: string): string {
  const kept = [...raw.normalize('NFC')].filter((c) => !stripped(c.codePointAt(0) ?? 0)).join('');
  const s = kept.replace(/\s+/gu, ' ').trim();
  return [...s].slice(0, CHAT_MAX).join('').trim();
}

interface LogEntry {
  entry: ChatEntry;
  author: ChatMember;
}

export class RoomChat {
  private readonly consent = new WeakMap<ChatMember, boolean>();
  private readonly mutes = new WeakMap<ChatMember, Set<ChatMember>>();
  private readonly buckets = new WeakMap<ChatMember, { text: Bucket; react: Bucket }>();
  private readonly reported = new WeakMap<ChatMember, Set<string>>();
  private log: LogEntry[] = [];
  private nextId = 1;
  reports: ChatReportStore | null = null;

  constructor(private readonly host: ChatHost) {}

  /** Chat libre accepté par ce joueur : oui par défaut pour un compte, non pour un invité. */
  private isOn(m: ChatMember): boolean {
    return this.consent.get(m) ?? m.userId !== null;
  }

  private freeActive(): boolean {
    const members = this.host.members();
    return members.length >= 2 && members.every((m) => this.isOn(m));
  }

  /** État du chat pour ce joueur (null : salle sans chat). */
  info(viewer: ChatMember): { free: boolean; on: Seat[]; muted: Seat[] } | null {
    if (this.host.humanSeats() < 2) return null;
    const members = this.host.members();
    const muted = this.mutes.get(viewer);
    return {
      free: this.freeActive(),
      on: members.filter((m) => this.isOn(m)).map((m) => m.seat),
      muted: members.filter((m) => muted?.has(m)).map((m) => m.seat),
    };
  }

  private bucketsOf(m: ChatMember): { text: Bucket; react: Bucket } {
    let b = this.buckets.get(m);
    if (!b) {
      // Texte et phrases : 5 d'affilée, puis 1 toutes les 2 s. Réactions : 4, puis 1 par seconde.
      b = { text: new Bucket(5, 2000), react: new Bucket(4, 1000) };
      this.buckets.set(m, b);
    }
    return b;
  }

  private target(seat: Seat, from: ChatMember): ChatMember | null {
    const t = this.host.members().find((m) => m.seat === seat);
    return t && t !== from ? t : null;
  }

  /** Remise aux joueurs qui n'ont pas coupé l'auteur (l'auteur reçoit toujours le sien). */
  private deliver(author: ChatMember, message: ServerMessage): void {
    for (const m of this.host.members()) {
      if (m !== author && this.mutes.get(m)?.has(author)) continue;
      this.host.send(m, message);
    }
  }

  private post(
    author: ChatMember,
    content: { text: string } | { phrase: keyof typeof QUICK_PHRASES },
  ) {
    const entry: ChatEntry = {
      id: this.nextId++,
      seat: author.seat,
      name: author.displayName,
      at: Date.now(),
      ...content,
    };
    this.log.push({ entry, author });
    if (this.log.length > LOG_SIZE) this.log.shift();
    this.deliver(author, { type: 'chat', entry });
  }

  handle(member: ChatMember, message: ChatMessage): void {
    if (this.host.humanSeats() < 2) return;
    switch (message.type) {
      case 'chat_free':
        this.consent.set(member, message.on);
        this.host.changed();
        return;
      case 'chat_text': {
        if (!this.freeActive()) {
          return this.host.reject(
            member,
            'Le chat libre est coupé : il s’ouvre quand chaque joueur l’a activé.',
          );
        }
        const text = cleanChatText(message.text);
        if (!text) return;
        if (!this.bucketsOf(member).text.take()) {
          return this.host.reject(member, 'Doucement : attends un peu avant d’écrire.');
        }
        return this.post(member, { text });
      }
      case 'chat_quick':
        if (!this.bucketsOf(member).text.take()) {
          return this.host.reject(member, 'Doucement : attends un peu avant d’écrire.');
        }
        return this.post(member, { phrase: message.phrase });
      case 'chat_react':
        if (!this.bucketsOf(member).react.take()) return; // trop rapide : ignorée sans bruit
        this.deliver(member, {
          type: 'chat_reaction',
          seat: member.seat,
          reaction: message.reaction,
        });
        return;
      case 'chat_mute': {
        const t = this.target(message.seat, member);
        if (!t) return this.host.reject(member, 'Personne à couper à cette place.');
        let set = this.mutes.get(member);
        if (!set) {
          set = new Set();
          this.mutes.set(member, set);
        }
        if (message.muted) set.add(t);
        else set.delete(t);
        this.host.send(member, { type: 'chat_history', entries: this.historyFor(member) });
        this.host.changed();
        return;
      }
      case 'chat_report':
        return this.report(member, message.seat, message.reason);
    }
  }

  private report(member: ChatMember, seat: Seat, reason: 'insulte' | 'spam' | 'autre'): void {
    const t = this.target(seat, member);
    if (!t) return this.host.reject(member, 'Personne à signaler à cette place.');
    let done = this.reported.get(member);
    if (!done) {
      done = new Set();
      this.reported.set(member, done);
    }
    if (done.has(t.playerId)) {
      this.host.send(member, { type: 'chat_reported', seat });
      return; // déjà signalé : pas de doublon
    }
    if (done.size >= REPORTS_PER_MEMBER) {
      return this.host.reject(member, 'Tu as déjà envoyé plusieurs signalements dans cette salle.');
    }
    done.add(t.playerId);
    const messages = this.log
      .filter((l) => l.author === t)
      .slice(-REPORT_EXCERPT)
      .map((l) => ({
        at: l.entry.at,
        text: l.entry.text ?? QUICK_PHRASES[l.entry.phrase ?? 'bravo'],
      }));
    const { code, game } = this.host.where();
    this.reports?.save({
      roomCode: code,
      game,
      reason,
      reporter: { userId: member.userId, playerId: member.playerId },
      reported: { userId: t.userId, playerId: t.playerId, displayName: t.displayName },
      messages,
    });
    this.host.send(member, { type: 'chat_reported', seat });
  }

  /** Messages récents, sans ceux des joueurs que ce joueur a coupés. */
  private historyFor(member: ChatMember): ChatEntry[] {
    const muted = this.mutes.get(member);
    return this.log.filter((l) => !muted?.has(l.author)).map((l) => l.entry);
  }

  /** À l'arrivée ou au retour d'un joueur. */
  sendHistory(member: ChatMember): void {
    if (this.host.humanSeats() < 2) return;
    this.host.send(member, { type: 'chat_history', entries: this.historyFor(member) });
  }

  /** Fin de la salle : plus rien n'est gardé. */
  clear(): void {
    this.log = [];
  }
}

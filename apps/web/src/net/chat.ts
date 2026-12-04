import {
  CHAT_MAX,
  EMOTES,
  QUICK_PHRASES,
  REACTIONS,
  type Emote,
  type ChatEntry,
  type QuickPhrase,
  type Seat,
  type SeatInfo,
  type ServerMessage,
} from '@jeux/protocol';
import { choiceDialog } from '../ui/dialogs';
import { h, replace } from '../ui/dom';
import { drawerController } from '../ui/drawer';
import { toast } from '../ui/toast';
import type { OnlineSession } from './session';

/**
 * Chat d'une partie en ligne (lot 4). Un tiroir fermé par défaut, ouvert par 💬 (badge des non-lus),
 * des réactions et des phrases rapides pour tout le monde, et le texte libre seulement quand chaque
 * joueur l'a activé (coupé par défaut pour un invité). Le dernier message de chacun apparaît
 * quelques secondes en bulle près de son avatar, sans ouvrir le tiroir. Le serveur juge de tout :
 * l'écran ne fait qu'afficher et envoyer des demandes.
 */
export type ChatInfo = NonNullable<Extract<ServerMessage, { type: 'room_state' }>['chat']>;

/** Durées d'affichage des bulles près de l'avatar. */
export const BUBBLE_MS = 4500;
export const REACTION_MS = 2500;
/**
 * Lot 5 : emotes, icônes animées sans voix. Le glyphe est un emoji du système (aucun fichier),
 * le mouvement est en CSS (coupé en mode réduit) ; le sens est toujours dit en texte (étiquette).
 */
export const EMOTE_LOOK: Record<Emote, { glyph: string; label: string }> = {
  bravo: { glyph: '👏', label: 'Bravo' },
  reflexion: { glyph: '🤔', label: 'Je réfléchis' },
  feu: { glyph: '🔥', label: 'En feu' },
  salut: { glyph: '👋', label: 'Salut' },
};

export function isEmote(value: string): value is Emote {
  return (EMOTES as readonly string[]).includes(value);
}

/** Longueur d'une bulle : la suite reste lisible dans le tiroir. */
const BUBBLE_CHARS = 60;

/** Texte affiché d'un message (texte libre ou phrase rapide). */
export function entryText(e: ChatEntry): string {
  return e.text ?? (e.phrase ? QUICK_PHRASES[e.phrase] : '');
}

/** Texte raccourci pour une bulle. */
export function bubbleText(text: string): string {
  const chars = [...text];
  return chars.length > BUBBLE_CHARS ? `${chars.slice(0, BUBBLE_CHARS - 1).join('')}…` : text;
}

/** Messages des autres arrivés après le dernier lu. */
export function unreadCount(log: readonly ChatEntry[], mySeat: Seat | null, seen: number): number {
  return log.filter((e) => e.id > seen && e.seat !== mySeat).length;
}

/** Phrase d'état du chat libre, sous la case à cocher. */
export function freeChatStatus(
  info: ChatInfo,
  mySeat: Seat | null,
  names: Map<Seat, string>,
): string {
  if (info.free) return 'Chat libre ouvert : chaque joueur l’a activé.';
  const mine = mySeat !== null && info.on.includes(mySeat);
  if (!mine) {
    return 'Chat libre coupé de ton côté. Les réactions et les phrases rapides restent disponibles.';
  }
  const missing = [...names.keys()].filter((s) => s !== mySeat && !info.on.includes(s));
  return missing.length
    ? `En attente de l’accord de ${missing.map((s) => names.get(s) ?? s).join(', ')}.`
    : 'En attente des autres joueurs.';
}

/** sessionStorage, ou null s'il est indisponible (navigation privée stricte). */
function safeSession(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

type Bubble = { text: string; reaction: boolean; timer: number };

export interface ChatUi {
  /** Bouton 💬 (et son annonce) à poser sur le plateau, masqué dans une salle sans chat. */
  fab: HTMLElement;
  /** Tiroir du chat, à insérer dans l'écran. */
  dialog: HTMLDialogElement;
  /** Bulle à montrer près de l'avatar de ce joueur (null : rien). */
  bubbleFor(seat: Seat): HTMLElement | null;
  /** Les bulles ont changé : le bandeau des joueurs se redessine. */
  onBubbles(cb: () => void): () => void;
  /** Boutons « Couper ce joueur » et « Signaler » pour la fiche d'un joueur. */
  rowActions(seat: SeatInfo, name: string): HTMLElement | null;
  dispose(): void;
}

export function chatUi(session: OnlineSession): ChatUi {
  const badge = h('span', { class: 'chat-badge', hidden: true, 'aria-hidden': 'true' });
  const button = h(
    'button',
    {
      class: 'menu-fab chat-fab',
      type: 'button',
      'aria-haspopup': 'dialog',
      'aria-label': 'Discussion',
    },
    h('span', { 'aria-hidden': 'true' }, '💬'),
    badge,
  );
  // Annonce aux lecteurs d'écran des messages reçus quand le tiroir est fermé.
  const announcer = h('p', { class: 'visually-hidden', 'aria-live': 'polite' });
  const fab = h('div', { class: 'stage-chat' }, button, announcer);
  const log = h('ol', { class: 'chat-log', 'aria-live': 'polite', 'aria-relevant': 'additions' });
  const empty = h('p', { class: 'muted small chat-empty' }, 'Aucun message pour l’instant.');
  const problem = h('p', { class: 'chat-problem small', role: 'status' });

  let lastSend = 0;
  const send = (m: Parameters<OnlineSession['send']>[0]): void => {
    lastSend = Date.now();
    problem.textContent = '';
    session.send(m);
  };

  const reacts = h(
    'div',
    { class: 'chat-reacts', role: 'group', 'aria-label': 'Réactions rapides' },
    ...REACTIONS.map((r) =>
      h(
        'button',
        {
          class: 'btn btn-small chat-react',
          type: 'button',
          'aria-label': r === 'GG' ? 'Réaction : GG (bien joué)' : `Réaction ${r}`,
          onclick: () => send({ type: 'chat_react', reaction: r }),
        },
        r,
      ),
    ),
    ...EMOTES.map((e) =>
      h(
        'button',
        {
          class: `btn btn-small chat-react chat-emote-btn emote-${e}`,
          type: 'button',
          'aria-label': `Emote : ${EMOTE_LOOK[e].label}`,
          title: EMOTE_LOOK[e].label,
          onclick: () => send({ type: 'chat_react', reaction: e }),
        },
        h('span', { class: 'chat-emote', 'aria-hidden': 'true' }, EMOTE_LOOK[e].glyph),
      ),
    ),
  );
  const phrases = h(
    'div',
    { class: 'chat-phrases', role: 'group', 'aria-label': 'Phrases rapides' },
    ...(Object.keys(QUICK_PHRASES) as QuickPhrase[]).map((p) =>
      h(
        'button',
        {
          class: 'btn btn-small',
          type: 'button',
          onclick: () => send({ type: 'chat_quick', phrase: p }),
        },
        QUICK_PHRASES[p],
      ),
    ),
  );

  const input = h('input', {
    class: 'chat-input',
    type: 'text',
    maxlength: CHAT_MAX,
    autocomplete: 'off',
    enterkeyhint: 'send',
    'aria-label': 'Message',
    placeholder: 'Écrire un message…',
  });
  const sendBtn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Envoyer');
  const form = h('form', { class: 'chat-form' }, input, sendBtn);
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    send({ type: 'chat_text', text });
    input.value = '';
  });

  const freeBox = h('input', { type: 'checkbox' });
  freeBox.addEventListener('change', () => send({ type: 'chat_free', on: freeBox.checked }));
  const freeStatus = h('p', {
    class: 'muted small',
    style: 'margin:4px 0 0',
    'aria-live': 'polite',
  });

  const closeBtn = h(
    'button',
    { class: 'btn drawer-close', type: 'button', 'aria-label': 'Fermer la discussion' },
    '✕',
  );
  const dialog = h(
    'dialog',
    { class: 'drawer chat-drawer', 'aria-labelledby': 'chat-title' },
    h(
      'div',
      { class: 'drawer-body' },
      h('div', { class: 'drawer-head' }, h('h1', { id: 'chat-title' }, 'Discussion'), closeBtn),
      h('div', { class: 'chat-scroll' }, empty, log),
      problem,
      reacts,
      phrases,
      form,
      h(
        'div',
        {},
        h('label', { class: 'check' }, freeBox, h('span', {}, 'Activer le chat libre')),
        freeStatus,
      ),
      h(
        'p',
        { class: 'muted small', style: 'margin:0' },
        'Rien n’est conservé après la partie. Couper ou signaler un joueur : menu ☰, rubrique Joueurs.',
      ),
    ),
  ) as HTMLDialogElement;
  const ctl = drawerController(dialog, button);
  button.addEventListener('click', () => {
    ctl.toggle();
    if (ctl.isOpen) markRead();
  });
  closeBtn.addEventListener('click', () => ctl.close());
  dialog.addEventListener('close', () => ctl.closed());
  dialog.addEventListener('click', (ev) => ctl.click(ev.target === dialog));

  const renderLog = (): void => {
    const me = session.mySeat;
    empty.hidden = session.chatLog.length > 0;
    replace(
      log,
      ...session.chatLog.map((e) =>
        h(
          'li',
          { class: `chat-line${e.seat === me ? ' is-me' : ''}` },
          h('span', { class: `seat-chip seat-${e.seat}`, 'aria-hidden': 'true' }),
          h('strong', {}, e.seat === me ? 'Toi' : e.name),
          h('span', { class: e.phrase ? 'chat-text is-phrase' : 'chat-text' }, entryText(e)),
        ),
      ),
    );
    log.lastElementChild?.scrollIntoView?.({ block: 'end' });
  };

  const renderBadge = (): void => {
    const n = unreadCount(session.chatLog, session.mySeat, session.chatSeen);
    badge.hidden = n === 0;
    badge.textContent = n > 9 ? '9+' : String(n);
    button.setAttribute(
      'aria-label',
      n ? `Discussion, ${n} message${n > 1 ? 's' : ''} non lu${n > 1 ? 's' : ''}` : 'Discussion',
    );
  };

  // Dernier message lu, gardé pour l'onglet (un rechargement ne remet pas les anciens en non-lus).
  const seenKey = `chat-seen:${session.code}`;
  const stored = Number(safeSession()?.getItem(seenKey) ?? 0);
  if (stored > session.chatSeen) session.chatSeen = stored;
  const markRead = (): void => {
    session.chatSeen = session.chatLog.at(-1)?.id ?? session.chatSeen;
    safeSession()?.setItem(seenKey, String(session.chatSeen));
    renderBadge();
  };

  const renderState = (): void => {
    const info = session.room?.chat;
    fab.hidden = !info;
    if (!info) {
      ctl.close();
      return;
    }
    const me = session.mySeat;
    freeBox.checked = me !== null && info.on.includes(me);
    input.disabled = !info.free;
    sendBtn.disabled = !info.free;
    input.placeholder = info.free ? 'Écrire un message…' : 'Chat libre coupé';
    const names = new Map<Seat, string>();
    for (const s of session.seats) if (s.kind === 'human') names.set(s.seat, s.displayName);
    freeStatus.textContent = freeChatStatus(info, me, names);
  };

  // --- Bulles éphémères près des avatars.
  const bubbles = new Map<Seat, Bubble>();
  const bubbleListeners = new Set<() => void>();
  const bubblesChanged = (): void => {
    for (const cb of [...bubbleListeners]) cb();
  };
  const showBubble = (seat: Seat, text: string, reaction: boolean): void => {
    const old = bubbles.get(seat);
    if (old) window.clearTimeout(old.timer);
    const timer = window.setTimeout(
      () => {
        bubbles.delete(seat);
        bubblesChanged();
      },
      reaction ? REACTION_MS : BUBBLE_MS,
    );
    bubbles.set(seat, { text: reaction ? text : bubbleText(text), reaction, timer });
    bubblesChanged();
  };

  const off = session.on((e) => {
    if (e.kind === 'room') {
      renderState();
      return;
    }
    if (e.kind !== 'message') return;
    const m = e.message;
    if (m.type === 'chat_history') {
      renderLog();
      if (ctl.isOpen) markRead();
      renderBadge();
    } else if (m.type === 'chat') {
      renderLog();
      if (ctl.isOpen) markRead();
      renderBadge();
      showBubble(m.entry.seat, entryText(m.entry), false);
      if (!ctl.isOpen && m.entry.seat !== session.mySeat) {
        announcer.textContent = `${m.entry.name} : ${entryText(m.entry)}`;
      }
    } else if (m.type === 'chat_reaction') {
      showBubble(m.seat, m.reaction, true);
    } else if (m.type === 'chat_reported') {
      toast('Signalement envoyé. Merci.');
    } else if (m.type === 'invalid_action' && Date.now() - lastSend < 2000) {
      // Refus du serveur (débit, chat libre coupé…) : expliqué dans le tiroir et en bref.
      problem.textContent = m.message;
      if (!ctl.isOpen) toast(m.message);
    }
  });
  renderState();
  renderLog();
  renderBadge();

  const reportReasons: { value: 'insulte' | 'spam' | 'autre'; label: string; glyph: string }[] = [
    { value: 'insulte', label: 'Insultes', glyph: '⚠' },
    { value: 'spam', label: 'Spam', glyph: '↻' },
    { value: 'autre', label: 'Autre', glyph: '…' },
  ];

  return {
    fab,
    dialog,
    bubbleFor(seat) {
      const b = bubbles.get(seat);
      if (!b) return null;
      if (b.reaction && isEmote(b.text)) {
        return h(
          'span',
          { class: 'chat-bubble is-reaction is-emote', 'aria-hidden': 'true' },
          h('span', { class: `chat-emote emote-${b.text}` }, EMOTE_LOOK[b.text].glyph),
        );
      }
      return h(
        'span',
        { class: `chat-bubble${b.reaction ? ' is-reaction' : ''}`, 'aria-hidden': 'true' },
        b.text,
      );
    },
    onBubbles(cb) {
      bubbleListeners.add(cb);
      return () => bubbleListeners.delete(cb);
    },
    rowActions(seat, name) {
      const info = session.room?.chat;
      if (!info || seat.kind !== 'human' || seat.seat === session.mySeat) return null;
      const muted = info.muted.includes(seat.seat);
      return h(
        'span',
        { class: 'chat-row-actions' },
        h(
          'button',
          {
            class: 'btn btn-small',
            type: 'button',
            'aria-pressed': muted ? 'true' : 'false',
            'aria-label': muted ? `Réactiver ${name} dans le chat` : `Couper ${name} dans le chat`,
            onclick: () => send({ type: 'chat_mute', seat: seat.seat, muted: !muted }),
          },
          muted ? 'Réactiver' : 'Couper ce joueur',
        ),
        h(
          'button',
          {
            class: 'btn btn-small',
            type: 'button',
            'aria-label': `Signaler ${name}`,
            onclick: () =>
              void choiceDialog({
                title: `Signaler ${name} ?`,
                message:
                  'Les derniers messages de cette personne dans la salle sont joints au signalement, puis effacés après 30 jours. Tu peux aussi la couper.',
                choices: reportReasons,
                confirmLabel: 'Signaler',
              }).then((reason) => {
                if (reason) send({ type: 'chat_report', seat: seat.seat, reason });
              }),
          },
          'Signaler',
        ),
      );
    },
    dispose() {
      off();
      ctl.close();
      for (const b of bubbles.values()) window.clearTimeout(b.timer);
      bubbles.clear();
      bubbleListeners.clear();
    },
  };
}

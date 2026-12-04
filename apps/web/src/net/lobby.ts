import { inviteText, qrSvg, shareLink, whatsappUrl } from './share';
import { resumeCodeControl } from './resume-code';
import type { Screen } from '../router';
import { h, replace } from '../ui/dom';
import { toast } from '../ui/toast';
import { isSignedIn } from '../account/api';
import { friendsApi } from '../account/friends-api';
import { statusText } from './presence';
import { INVITE_STATE_TEXT, invitesApi, type RoomInvite } from './invitations';
import type { Color } from '@jeux/chess-core';
import { COLOR_NAMES_FR, type LudoColor } from '@jeux/ludo-core';
import { COLOR_NAME } from '../chess/notation';
import type { OnlineSession } from './session';
import { canKick, kickButton, lockControl } from './host-controls';
import { GUEST_NAME_MAX, loadGuestName, saveGuestName } from './profile';

/**
 * Salle d'attente commune (échecs, Ludo) : code à 6 caractères copiable, lien direct, sièges et
 * nombre de joueurs encore attendus. La partie démarre automatiquement côté serveur dès que la
 * salle est complète ; `onStarted` est alors appelé.
 */
export function lobbyScreen(
  root: HTMLElement,
  session: OnlineSession,
  options: { title: string; onStarted: () => void; onLeave: () => void },
): Screen {
  const link = `${location.origin}/${session.game}/room/${session.code}`;
  const seats = h('ul', { class: 'scores lobby-seats', 'aria-label': 'Joueurs de la salle' });
  const waiting = h('p', { class: 'muted', role: 'status' });
  // Lot 3 : le créateur lance la partie ; les places vides sont alors tenues par l'ordinateur.
  const launchNote = h('p', { class: 'muted', style: 'margin:0' });
  const btnLaunch = h(
    'button',
    {
      class: 'btn btn-primary',
      type: 'button',
      hidden: true,
      onclick: () => {
        btnLaunch.disabled = true;
        session.send({ type: 'start_game' });
        window.setTimeout(() => (btnLaunch.disabled = false), 3000);
      },
    },
    'Lancer la partie',
  );
  // Invité : le nom que verront les autres (nettoyé et rendu unique par le serveur).
  const nameInput = h('input', {
    type: 'text',
    id: 'guest-name',
    maxlength: String(GUEST_NAME_MAX),
    autocomplete: 'nickname',
    placeholder: 'Ex. : Kim',
    value: loadGuestName(),
  });
  // Gardé dès la frappe : le même nom est proposé à la prochaine salle, même sans validation.
  nameInput.addEventListener('input', () =>
    saveGuestName(nameInput.value.trim().slice(0, GUEST_NAME_MAX)),
  );
  nameInput.addEventListener('change', () => {
    const name = nameInput.value.trim().slice(0, GUEST_NAME_MAX);
    saveGuestName(name);
    session.send({ type: 'set_name', name });
  });
  const nameField = h(
    'div',
    { class: 'field', hidden: true },
    h('label', { for: 'guest-name' }, 'Ton nom, visible des autres joueurs'),
    nameInput,
  );
  const copy = (text: string, done: string): void => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(
        () => toast(done),
        () => toast('Copie impossible : sélectionne le texte à la main.'),
      );
    } else toast('Copie impossible : sélectionne le texte à la main.');
  };

  // --- Inviter des amis (G4) : visible seulement avec un compte ; la salle reste privée,
  // joignable par son code ou par invitation.
  const friendList = h('ul', { class: 'plain-list' });
  const inviteState = h('ul', { class: 'plain-list', 'aria-live': 'polite' });
  const invitePanel = h(
    'section',
    { class: 'panel-box', 'aria-labelledby': 'invite-title', hidden: true },
    h('h2', { id: 'invite-title' }, 'Inviter des amis'),
    h(
      'p',
      { class: 'muted' },
      'Tes amis reçoivent l’invitation tout de suite s’ils sont connectés, sinon à leur retour. Le premier qui accepte prend la place libre ; les suivants sont prévenus que la salle est complète.',
    ),
    friendList,
    h('h3', {}, 'Invitations envoyées'),
    inviteState,
  );
  // Invité : aucun appel aux API des comptes, seulement une invitation à se connecter.
  const guestNote = h(
    'section',
    { class: 'panel-box', hidden: true },
    h('h2', {}, 'Inviter des amis'),
    h(
      'p',
      {},
      'Connecte-toi pour inviter des amis. ',
      h(
        'a',
        { href: '/compte', target: '_blank', rel: 'noopener' },
        'Se connecter (nouvel onglet)',
      ),
    ),
    h('p', { class: 'muted' }, 'En attendant, partage le lien ou le code de la salle.'),
  );
  const renderInvites = (invites: RoomInvite[]): void => {
    replace(
      inviteState,
      ...(invites.length
        ? invites.map((i) =>
            h(
              'li',
              { class: 'session-row' },
              h(
                'span',
                {},
                h('strong', {}, i.pseudo),
                ` — ${INVITE_STATE_TEXT[i.state]}${i.rank ? ` (n° ${i.rank})` : ''}`,
              ),
              i.state === 'pending'
                ? h(
                    'button',
                    {
                      class: 'btn',
                      type: 'button',
                      onclick: () => void invitesApi.cancel(i.id).catch(() => {}),
                    },
                    'Annuler',
                  )
                : null,
            ),
          )
        : [h('li', { class: 'muted' }, 'Aucune pour le moment.')]),
    );
  };
  const loadFriends = async (): Promise<void> => {
    let lists;
    try {
      lists = await friendsApi.lists();
    } catch {
      return; // sans compte : pas de panneau
    }
    invitePanel.hidden = false;
    if (!lists.friends.length) {
      replace(
        friendList,
        h(
          'li',
          { class: 'muted' },
          'Pas encore d’amis : ajoute-en depuis l’écran « Amis », ou donne le code de la salle.',
        ),
      );
      return;
    }
    replace(
      friendList,
      ...lists.friends.map((f) =>
        h(
          'li',
          { class: 'session-row' },
          h(
            'span',
            { class: 'friend-id' },
            h('strong', {}, f.pseudo),
            h('span', { class: `status status-${f.status}` }, statusText(f)),
          ),
          h(
            'button',
            {
              class: 'btn',
              type: 'button',
              onclick: (ev: Event) => {
                const btn = ev.currentTarget as HTMLButtonElement;
                btn.disabled = true;
                void invitesApi
                  .invite(session.code, [f.id])
                  .then(({ results }) => {
                    const r = results[0];
                    toast(
                      r?.ok
                        ? `Invitation envoyée à ${f.pseudo}.`
                        : (r?.message ?? 'Invitation impossible.'),
                    );
                    if (r?.ok) btn.textContent = 'Invité';
                    else btn.disabled = false;
                  })
                  .catch((err: unknown) => {
                    toast(err instanceof Error ? err.message : 'Invitation impossible.');
                    btn.disabled = false;
                  });
              },
            },
            'Inviter',
          ),
        ),
      ),
    );
  };

  const seatName = (seat: string): string =>
    session.game === 'chess'
      ? (COLOR_NAME[seat as Color] ?? seat)
      : (COLOR_NAMES_FR[seat as LudoColor] ?? seat);

  // --- Partage (Lot 2b) : un bouton principal (feuille de partage du système, sinon copie),
  // WhatsApp, QR code pour le joueur assis à côté, et le lien entier, jamais tronqué.
  const gameLabel = session.game === 'chess' ? 'échecs' : 'Ludo';
  const text = inviteText(gameLabel);
  const qrBox = h('div', { class: 'share-qr', hidden: true });
  const btnQr = h(
    'button',
    { class: 'btn', type: 'button', 'aria-expanded': 'false' },
    'QR code',
  ) as HTMLButtonElement;
  btnQr.addEventListener('click', () => {
    const open = qrBox.hidden;
    qrBox.hidden = !open;
    btnQr.setAttribute('aria-expanded', String(open));
    if (open && !qrBox.firstChild) {
      void qrSvg(link, `QR code du lien de la salle ${session.code}`).then(
        (svg) =>
          replace(qrBox, svg, h('p', { class: 'muted small' }, 'À scanner avec l’appareil photo.')),
        () => replace(qrBox, h('p', { class: 'muted' }, 'QR code indisponible : partage le lien.')),
      );
    }
  });
  const sharePanel = h(
    'section',
    { class: 'panel-box share-panel', 'aria-labelledby': 'share-title' },
    h('h2', { id: 'share-title' }, 'Invite tes amis'),
    h(
      'p',
      {
        class: 'room-code',
        'aria-label': `Code de la salle : ${session.code.split('').join(' ')}`,
      },
      session.code,
    ),
    h(
      'div',
      { class: 'btn-row share-actions' },
      h(
        'button',
        {
          class: 'btn btn-primary',
          type: 'button',
          onclick: () =>
            void shareLink({ title: options.title, text, url: link }).then((r) => {
              if (r === 'copied') toast('Lien copié : colle-le dans ta conversation.');
              else if (r === 'failed') toast('Partage impossible : copie le lien ci-dessous.');
            }),
        },
        'Partager le lien',
      ),
      h(
        'a',
        {
          class: 'btn btn-whatsapp',
          href: whatsappUrl(text, link),
          target: '_blank',
          rel: 'noopener noreferrer',
        },
        'WhatsApp',
      ),
      btnQr,
    ),
    qrBox,
    h(
      'div',
      { class: 'share-link-row' },
      h('code', { class: 'share-link' }, link),
      h(
        'button',
        { class: 'btn btn-small', type: 'button', onclick: () => copy(link, 'Lien copié.') },
        'Copier',
      ),
    ),
  );
  // Places vides : qui les tiendra (Lot 2b).
  const emptyNote = h('p', { class: 'muted small', style: 'margin:4px 0 12px' });

  const lock = lockControl(session);
  const resume = resumeCodeControl(session);
  const render = (): void => {
    const room = session.room;
    const free = new Set(room?.freeSeats ?? []);
    const byHost = room?.startMode === 'host';
    replace(
      seats,
      ...(room?.seats ?? []).map((s) =>
        h(
          'li',
          { class: `lobby-seat${s.seat === room?.you.seat ? ' is-active' : ''}` },
          h('span', { class: `seat-chip seat-${s.seat}`, 'aria-hidden': 'true' }),
          h(
            'span',
            { class: 'lobby-seat-name' },
            s.kind === 'open' ? seatName(s.seat) : s.displayName,
            ' — ',
            s.kind === 'ai'
              ? 'ordinateur'
              : s.kind === 'open'
                ? byHost
                  ? 'libre'
                  : 'place libre'
                : s.seat === room?.you.seat
                  ? 'toi'
                  : s.connected
                    ? 'connecté'
                    : 'déconnecté',
          ),
          // Couleur libre : on peut prendre une place vide avant le lancement.
          s.kind === 'open' && free.has(s.seat) && byHost
            ? h(
                'button',
                {
                  class: 'btn btn-small',
                  type: 'button',
                  'aria-label':
                    session.game === 'chess'
                      ? `Jouer les ${seatName(s.seat)}`
                      : `Prendre ${seatName(s.seat)}`,
                  onclick: () => session.send({ type: 'choose_seat', seat: s.seat }),
                },
                session.game === 'chess' ? `Jouer les ${seatName(s.seat)}` : 'Prendre',
              )
            : null,
          canKick(session, s) ? kickButton(session, s, s.displayName) : null,
        ),
      ),
    );
    lock.render();
    const n = room?.waitingFor ?? 0;
    const open = (room?.seats ?? []).filter((x) => x.kind === 'open').length;
    emptyNote.hidden = open === 0 || room?.started === true;
    emptyNote.textContent = byHost
      ? 'Place vide = l’ordinateur. Si la partie est lancée avant l’arrivée d’un ami, l’ordinateur joue à sa place.'
      : 'La partie démarre dès que toutes les places sont prises.';
    if (byHost && !room?.started) {
      const host = room?.you.host === true;
      btnLaunch.hidden = !host;
      waiting.textContent =
        n > 0 && room?.locked
          ? 'Salle verrouillée : personne de nouveau ne peut entrer.'
          : n > 0
            ? n === 1
              ? 'Un ami peut encore rejoindre.'
              : `${n} amis peuvent encore rejoindre.`
            : 'Tout le monde est là.';
      launchNote.textContent = host
        ? n > 0
          ? 'Lance la partie quand tu veux : les places encore vides seront tenues par l’ordinateur.'
          : 'Lance la partie quand tout le monde est prêt.'
        : 'Le créateur de la salle lancera la partie.';
    } else {
      btnLaunch.hidden = true;
      launchNote.textContent = '';
      waiting.textContent =
        n > 0 ? `En attente de ${n} joueur${n > 1 ? 's' : ''}…` : 'La partie commence !';
    }
  };

  replace(
    root,
    h(
      'div',
      { class: 'page' },
      h('div', { class: 'page-header' }, h('h1', {}, options.title)),
      sharePanel,
      h(
        'section',
        { class: 'panel-box', 'aria-labelledby': 'players-title' },
        h('h2', { id: 'players-title' }, 'Joueurs'),
        waiting,
        seats,
        emptyNote,
        nameField,
        launchNote,
        lock.element,
        h('div', { class: 'btn-row' }, btnLaunch),
        resume.element,
        h(
          'button',
          { class: 'btn btn-danger', type: 'button', onclick: options.onLeave },
          'Quitter la salle',
        ),
      ),
      invitePanel,
      guestNote,
    ),
  );
  render();
  void isSignedIn().then((signed) => {
    if (!signed) {
      guestNote.hidden = false;
      nameField.hidden = session.room?.started === true;
      return;
    }
    void loadFriends();
    invitesApi
      .forRoom(session.code)
      .then(renderInvites)
      .catch(() => {});
  });

  const off = session.on((e) => {
    if (e.kind === 'message' && e.message.type === 'room_invites') {
      renderInvites(e.message.invites);
      return;
    }
    if (e.kind === 'moved') {
      waiting.textContent =
        'Ta place a été reprise dans un autre onglet ou sur un autre appareil. Cet onglet ne joue plus : continue là-bas, ou recharge cette page pour revenir ici.';
      replace(seats);
      return;
    }
    if (e.kind === 'kicked') {
      waiting.textContent = 'Le créateur de la salle t’a exclu : tu ne peux plus la rejoindre.';
      replace(seats);
      btnLaunch.hidden = true;
      return;
    }
    if (e.kind === 'room') render();
    if (e.kind === 'state' || (e.kind === 'room' && e.room.started)) options.onStarted();
  });
  if (session.room?.started && session.state) queueMicrotask(options.onStarted);

  return {
    unmount() {
      off();
      resume.dispose();
      replace(root);
    },
  };
}

/**
 * Comment nommer un joueur dans une phrase : son pseudo s'il a un compte, sinon sa couleur
 * (« Les Noirs », au pluriel aux échecs ; « Rouge » au Ludo). `of` sert après « la place … ».
 */
export interface SeatSubject {
  name: string;
  of: string;
  plural: boolean;
}

const CHESS_GROUP: Record<string, { name: string; of: string }> = {
  w: { name: 'Les Blancs', of: 'des Blancs' },
  b: { name: 'Les Noirs', of: 'des Noirs' },
};

export function seatSubject(session: OnlineSession, seat: string): SeatSubject {
  const displayName = session.seats.find((s) => s.seat === seat)?.displayName ?? '';
  const colorName =
    session.game === 'chess'
      ? COLOR_NAME[seat as Color]
      : (COLOR_NAMES_FR[seat as LudoColor] ?? seat);
  if (displayName && displayName !== colorName && displayName !== 'Ordinateur') {
    return { name: displayName, of: `de ${displayName}`, plural: false };
  }
  const group = session.game === 'chess' ? CHESS_GROUP[seat] : undefined;
  if (group) return { ...group, plural: true };
  return { name: colorName, of: `de ${colorName}`, plural: false };
}

/** Accord du verbe : `agree(s, 'est', 'sont')`. */
export const agree = (s: SeatSubject, one: string, many: string): string => (s.plural ? many : one);

/** « 1 min 30 s », « 45 s ». */
export function formatWait(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const min = Math.floor(s / 60);
  const rest = s % 60;
  if (min === 0) return `${rest} s`;
  return rest === 0 ? `${min} min` : `${min} min ${rest} s`;
}

interface Away {
  seat: string;
  since: number;
  graceSeconds: number | undefined;
  claimAfterSeconds: number | undefined;
  handOverAfterSeconds: number | undefined;
}

/**
 * Bandeau d'état réseau pour les parties en ligne : connexion perdue / rétablie, adversaire
 * déconnecté (avec, selon le jeu, « Réclamer la victoire » ou « Confier sa place à
 * l'ordinateur » une fois le délai passé), ordinateur qui joue pour toi (« Reprendre la main »),
 * salle disparue. Ton : court, chaleureux, jamais technique.
 */
export function onlineBanner(session: OnlineSession): {
  element: HTMLElement;
  dispose: () => void;
} {
  const who = (seat: string): SeatSubject => seatSubject(session, seat);
  const text = h('span', {});
  const action = h('button', { class: 'btn btn-primary', type: 'button', hidden: true });
  const element = h(
    'div',
    { class: 'result net-banner', role: 'status', hidden: true },
    text,
    action,
  );
  let away: Away | null = null;
  let autoplayMine = false;
  /** Message prioritaire (connexion perdue, salle disparue…) : remplace le reste. */
  let override: string | null = null;
  let onAction: (() => void) | null = null;
  let ticker: number | null = null;
  /** Le serveur a annoncé une mise à jour : la coupure qui suit est attendue. */
  let restarting = false;
  /** Ce client est trop ancien : il faut recharger la page. */
  let outdated = false;

  const setAction = (label: string | null, fn: (() => void) | null): void => {
    action.hidden = label === null;
    action.textContent = label ?? '';
    onAction = fn;
  };
  action.addEventListener('click', () => onAction?.());

  const awayText = (a: Away): { line: string; button: string | null; fn: (() => void) | null } => {
    const p = who(a.seat);
    const waited = (Date.now() - a.since) / 1000;
    const head = `${p.name} ${agree(p, 'a', 'ont')} perdu la connexion, on ${agree(p, 'l’', 'les ')}attend…`;
    if (a.claimAfterSeconds !== undefined) {
      const left = a.claimAfterSeconds - waited;
      return left > 0
        ? {
            line: `${head} Tu pourras réclamer la victoire dans ${formatWait(left)}.`,
            button: null,
            fn: null,
          }
        : {
            line: `${head} Tu peux attendre encore, ou réclamer la victoire.`,
            button: 'Réclamer la victoire',
            fn: () => session.send({ type: 'claim_victory' }),
          };
    }
    if (a.handOverAfterSeconds !== undefined) {
      const left = a.handOverAfterSeconds - waited;
      return left > 0
        ? {
            line: `${head} Si ${agree(p, 'il ne revient', 'ils ne reviennent')} pas, tu pourras confier sa place à l’ordinateur dans ${formatWait(left)}.`,
            button: null,
            fn: null,
          }
        : {
            line: `${head} Pour ne pas bloquer la partie, tu peux confier sa place à l’ordinateur.`,
            button: 'Confier sa place à l’ordinateur',
            fn: () => session.send({ type: 'hand_to_ai', seat: a.seat as LudoColor }),
          };
    }
    if (session.game === 'ludo') {
      return {
        line: `${head} En attendant, l’ordinateur jouera pour ${agree(p, 'lui', 'eux')} à son tour.`,
        button: null,
        fn: null,
      };
    }
    // Un compte garde sa place 24 h (il reprendra la partie), un invité 3 minutes.
    const g = a.graceSeconds ?? 180;
    const kept = g >= 3600 ? `${Math.round(g / 3600)} h` : `${Math.round(g / 60)} min`;
    return {
      line: `${head} ${agree(p, 'Sa', 'Leur')} place est gardée ${kept}.`,
      button: null,
      fn: null,
    };
  };

  const render = (): void => {
    let line: string | null = null;
    let button: string | null = null;
    let fn: (() => void) | null = null;
    if (outdated) {
      line =
        'Une nouvelle version du jeu est disponible. Recharge la page pour continuer : ta place est gardée.';
      button = 'Recharger';
      fn = () => location.reload();
    } else if (override !== null) line = override;
    else if (autoplayMine) {
      line = 'L’ordinateur joue pour toi en attendant. Reprends la main quand tu veux.';
      button = 'Reprendre la main';
      fn = () => session.send({ type: 'resume_control' });
    } else if (away) ({ line, button, fn } = awayText(away));
    element.hidden = line === null;
    text.textContent = line ?? '';
    setAction(button, fn);
    // Compte à rebours visible tant qu'un délai court.
    const counting =
      override === null &&
      !autoplayMine &&
      away !== null &&
      (away.claimAfterSeconds !== undefined || away.handOverAfterSeconds !== undefined) &&
      button === null;
    if (counting && ticker === null) ticker = window.setInterval(render, 1000);
    if (!counting && ticker !== null) {
      window.clearInterval(ticker);
      ticker = null;
    }
  };

  const syncAutoplay = (): void => {
    const mine = session.seats.find((x) => x.seat === session.mySeat);
    autoplayMine = mine?.autoplay === true;
  };

  const off = session.on((e) => {
    if (e.kind === 'status') {
      if (e.status === 'reconnecting')
        override = restarting
          ? 'Mise à jour en cours, la partie reprendra seule dans un instant…'
          : 'Connexion perdue, on se reconnecte…';
      else if (e.status === 'failed')
        override = 'Le serveur ne répond pas. Vérifie ta connexion, puis recharge la page.';
      else if (e.status === 'open') {
        if (restarting) toast('Mise à jour terminée : la partie reprend.');
        restarting = false;
        override = null;
      }
    } else if (e.kind === 'room') {
      syncAutoplay();
      // Un absent revenu (ou parti pour de bon) n'est plus attendu.
      if (
        away &&
        !e.room.seats.some((x) => x.seat === away?.seat && x.kind === 'human' && !x.connected)
      )
        away = null;
    } else if (e.kind === 'moved') {
      override =
        'Ta place a été reprise dans un autre onglet ou sur un autre appareil. Cet onglet ne joue plus : continue là-bas, ou recharge cette page pour revenir ici.';
    } else if (e.kind === 'kicked') {
      override = 'Le créateur de la salle t’a exclu de la partie.';
    } else if (e.kind === 'lost') {
      override =
        'Cette salle n’existe plus (le serveur a sans doute redémarré). Reviens à l’accueil pour créer une nouvelle salle.';
    } else if (e.kind === 'message') {
      const m = e.message;
      if (m.type === 'game_over') {
        // Partie finie : plus personne à attendre.
        away = null;
        autoplayMine = false;
      } else if (m.type === 'server_restarting') {
        restarting = true;
        override = `Mise à jour dans ${formatWait(m.etaSeconds)}, la partie reprendra seule.`;
      } else if (
        m.type === 'error' &&
        (m.code === 'outdated-client' || m.message === 'Nouvelle version, recharge la page.')
      ) {
        outdated = true;
      } else if (m.type === 'opponent_disconnected') {
        away = {
          seat: m.seat,
          since: Date.now(),
          graceSeconds: m.graceSeconds,
          claimAfterSeconds: m.claimAfterSeconds,
          handOverAfterSeconds: m.handOverAfterSeconds,
        };
      } else if (m.type === 'opponent_reconnected') {
        if (away?.seat === m.seat) away = null;
        const p = who(m.seat);
        toast(`${p.name} ${agree(p, 'est', 'sont')} de retour.`);
      } else if (m.type === 'seat_replaced_by_ai') {
        if (away?.seat === m.seat) away = null;
        if (m.seat === session.mySeat) autoplayMine = true;
        else toast(`L’ordinateur joue à la place ${who(m.seat).of}.`);
      } else if (m.type === 'seat_restored') {
        if (m.seat === session.mySeat) {
          autoplayMine = false;
          toast('Tu as repris la main.');
        } else {
          const p = who(m.seat);
          toast(`${p.name} ${agree(p, 'reprend', 'reprennent')} la main.`);
        }
      } else if (m.type === 'inactivity_warning') {
        const p = who(m.seat);
        const mine = m.seat === session.mySeat;
        toast(
          mine
            ? session.game === 'ludo'
              ? `À toi de jouer ! Sans action dans ${m.secondsLeft} s, l’ordinateur jouera pour toi.`
              : `À toi de jouer ! Sans coup dans ${m.secondsLeft} s, la partie sera perdue.`
            : `${p.name} ${agree(p, 'doit', 'doivent')} jouer dans ${m.secondsLeft} s.`,
          5000,
        );
      } else if (m.type === 'invalid_action' || m.type === 'error') {
        toast(m.message);
      }
    }
    render();
  });
  return {
    element,
    dispose: () => {
      off();
      if (ticker !== null) window.clearInterval(ticker);
    },
  };
}

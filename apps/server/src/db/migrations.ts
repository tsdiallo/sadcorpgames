/**
 * Migrations SQL versionnées, appliquées dans l'ordre au démarrage (voir migrate.ts) et
 * enregistrées dans la table schema_migrations. Une migration publiée ne se modifie JAMAIS :
 * toute évolution passe par une nouvelle entrée.
 *
 * Le SQL est embarqué ici (et non dans des fichiers .sql) pour que le serveur, assemblé en un
 * seul fichier par esbuild, n'ait aucun chemin à résoudre à l'exécution.
 *
 * 001 : tables de Better Auth 1.7.29 (user, session, account, verification, rateLimit) et
 * colonnes du plugin username, générées par scripts/print-auth-schema.ts, puis complétées par
 * des valeurs par défaut et des contraintes.
 * 002 : journal de sécurité et écritures d'achat (conservées après anonymisation d'un compte).
 * 003 : tickets WebSocket à usage unique, parties arbitrées et leurs sièges (G2).
 * 004 : amis, blocages, journal anti-spam des demandes (G3).
 * 005 : invitations à une salle privée (G4).
 * 006 : instantanés de partie pour la reprise et le revisionnage (G5).
 * 007 : soldes, grand livre, gains par partie et succès (G6).
 * 008 : inventaire, équipement, dépenses en boutique (G7).
 * 009 : paiements ; 010 : administration.
 * 011 : expérience et niveaux (refonte, lot 5a).
 * 012 : salles d'attente ; 013 : signalements du chat (en ligne, lot 4).
 */
export interface Migration {
  id: string;
  sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    id: '001_auth',
    sql: `
create table "user" (
  "id" text not null primary key,
  "name" text not null,
  "email" text not null unique,
  "emailVerified" boolean not null,
  "image" text,
  "createdAt" timestamptz default CURRENT_TIMESTAMP not null,
  "updatedAt" timestamptz default CURRENT_TIMESTAMP not null,
  "username" text unique,
  "displayUsername" text,
  "birthYear" integer not null,
  "accountState" text not null default 'active'
    check ("accountState" in ('active', 'anonymized')),
  "statusVisibility" text not null default 'friends'
    check ("statusVisibility" in ('everyone', 'friends', 'invisible')),
  "theme" text not null default 'dark' check ("theme" in ('dark', 'light')),
  "reducedMotion" boolean not null default false,
  "avatar" text not null default 'pion',
  "anonymizedAt" timestamptz
);

create table "session" (
  "id" text not null primary key,
  "expiresAt" timestamptz not null,
  "token" text not null unique,
  "createdAt" timestamptz default CURRENT_TIMESTAMP not null,
  "updatedAt" timestamptz not null,
  "ipAddress" text,
  "userAgent" text,
  "userId" text not null references "user" ("id") on delete cascade
);

create table "account" (
  "id" text not null primary key,
  "accountId" text not null,
  "providerId" text not null,
  "userId" text not null references "user" ("id") on delete cascade,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  "scope" text,
  "password" text,
  "createdAt" timestamptz default CURRENT_TIMESTAMP not null,
  "updatedAt" timestamptz not null
);

create table "verification" (
  "id" text not null primary key,
  "identifier" text not null,
  "value" text not null,
  "expiresAt" timestamptz not null,
  "createdAt" timestamptz default CURRENT_TIMESTAMP not null,
  "updatedAt" timestamptz default CURRENT_TIMESTAMP not null
);

create table "rateLimit" (
  "id" text not null primary key,
  "key" text not null unique,
  "count" integer not null,
  "lastRequest" bigint not null
);

create index "session_userId_idx" on "session" ("userId");
create index "account_userId_idx" on "account" ("userId");
create index "verification_identifier_idx" on "verification" ("identifier");
`,
  },
  {
    id: '002_audit_purchases',
    sql: `
-- Journal de sécurité visible par le joueur (aucune IP, aucun agent utilisateur).
create table audit_security (
  id bigserial primary key,
  user_id text not null references "user" ("id") on delete cascade,
  type text not null,
  created_at timestamptz not null default now()
);
create index audit_security_user_idx on audit_security (user_id, created_at desc);

-- Écritures d'achat (la boutique arrive en G8). Elles sont CONSERVÉES quand un compte est
-- anonymisé : les comptes ne sont jamais supprimés physiquement (anonymisation), et
-- « on delete restrict » empêche toute suppression d'un compte qui a des achats.
-- Aucune donnée de carte n'est stockée (c'est le prestataire de paiement).
create table purchases (
  id bigserial primary key,
  user_id text not null references "user" ("id") on delete restrict,
  sku text not null,
  provider text not null,
  external_id text,
  amount_cents integer not null check (amount_cents >= 0),
  currency text not null,
  state text not null,
  idempotency_key text not null unique,
  invoice_number text,
  amount_excl_tax_cents integer,
  tax_rate_basis_points integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index purchases_user_idx on purchases (user_id);
`,
  },
  {
    id: '003_ws_tickets_games',
    sql: `
-- Tickets WebSocket : seule l'empreinte SHA-256 est stockée ; usage unique, 30 s.
create table ws_tickets (
  token_hash text primary key,
  user_id text not null references "user" ("id") on delete cascade,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index ws_tickets_expires_idx on ws_tickets (expires_at);

-- Parties arbitrées par le serveur : games.id identifie une partie pour les gains (G6).
create table games (
  id uuid primary key,
  kind text not null check (kind in ('chess', 'ludo')),
  mode text not null default 'online',
  room_code text,
  status text not null,
  result jsonb not null default '{}'::jsonb,
  started_at timestamptz not null,
  ended_at timestamptz,
  created_at timestamptz not null default now()
);
create table game_players (
  game_id uuid not null references games (id) on delete cascade,
  seat text not null,
  kind text not null check (kind in ('human', 'guest', 'ai')),
  -- Un compte anonymisé garde ses parties (les adversaires voient « Joueur retiré »).
  user_id text references "user" ("id") on delete restrict,
  primary key (game_id, seat)
);
create index game_players_user_idx on game_players (user_id);
`,
  },
  {
    id: '004_friends',
    sql: `
-- Relations d'amitié : une ligne par PAIRE (user_low < user_high), demandée par requester_id.
create table friendships (
  user_low text not null references "user" ("id") on delete cascade,
  user_high text not null references "user" ("id") on delete cascade,
  requester_id text not null references "user" ("id") on delete cascade,
  state text not null check (state in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  primary key (user_low, user_high),
  check (user_low < user_high),
  check (requester_id in (user_low, user_high))
);
create index friendships_high_idx on friendships (user_high);

-- Blocages (orientés : blocker bloque blocked). Un blocage, dans un sens ou dans l'autre, coupe
-- l'amitié, cache le statut et interdit demandes et invitations dans les deux sens.
create table user_blocks (
  blocker_id text not null references "user" ("id") on delete cascade,
  blocked_id text not null references "user" ("id") on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index user_blocks_blocked_idx on user_blocks (blocked_id);

-- Journal des demandes envoyées et des refus (limites anti-spam), purgé après 30 jours.
create table friend_request_log (
  sender_id text not null references "user" ("id") on delete cascade,
  receiver_id text not null references "user" ("id") on delete cascade,
  created_at timestamptz not null default now()
);
create index friend_request_log_sender_idx on friend_request_log (sender_id, created_at);
create table friend_refusals (
  sender_id text not null references "user" ("id") on delete cascade,
  receiver_id text not null references "user" ("id") on delete cascade,
  refused_at timestamptz not null default now(),
  primary key (sender_id, receiver_id)
);
`,
  },
  {
    id: '005_room_invites',
    sql: `
-- Invitations à une salle privée (G4). Gardées en base : un ami hors ligne les voit à son retour.
-- room_id identifie la salle (en mémoire) : un code de salle réutilisé plus tard ne les reprend pas.
create table room_invites (
  id uuid primary key,
  room_code text not null,
  room_id uuid not null,
  game text not null check (game in ('chess', 'ludo')),
  inviter_id text not null references "user" ("id") on delete cascade,
  invitee_id text not null references "user" ("id") on delete cascade,
  state text not null default 'pending'
    check (state in ('pending', 'accepted', 'declined', 'expired', 'cancelled', 'too-late')),
  -- Rang d'acceptation dans la file des sièges (1 = premier accepté).
  accept_rank integer,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  responded_at timestamptz,
  dismissed_at timestamptz
);
create index room_invites_invitee_idx on room_invites (invitee_id, created_at desc);
create index room_invites_room_idx on room_invites (room_id);
`,
  },
  {
    id: '006_games_snapshots',
    sql: `
-- Reprise et revisionnage (G5) : instantané complet de la salle (état de jeu, sièges, et pour
-- le Ludo tous les événements), réécrit pendant la partie.
alter table games add column snapshot jsonb;
alter table games add column updated_at timestamptz not null default now();
create index games_playing_idx on games (updated_at) where status = 'playing';
create index games_started_idx on games (started_at desc);
`,
  },
  {
    id: '007_rewards',
    sql: `
-- Deux soldes distincts (G6) : Jetons (gagnés en jouant) et Éclats (surtout achetés en G8, un peu
-- gagnés). Aucune conversion entre eux. Version optimiste pour les mises à jour concurrentes.
create table balances (
  user_id text primary key references "user" ("id") on delete restrict,
  jetons integer not null default 0 check (jetons >= 0),
  eclats integer not null default 0 check (eclats >= 0),
  version integer not null default 0,
  updated_at timestamptz not null default now()
);

-- Grand livre : chaque mouvement, signé, avec sa raison et son origine (append-only). Les index
-- uniques rendent tout crédit idempotent : une partie ne paie qu'une fois, un succès aussi.
create table ledger (
  id bigserial primary key,
  user_id text not null references "user" ("id") on delete restrict,
  currency text not null check (currency in ('jetons', 'eclats')),
  amount integer not null,
  reason text not null,
  origin text not null check (origin in ('earned', 'purchased', 'refund', 'adjustment')),
  game_id uuid references games (id) on delete restrict,
  achievement_id text,
  purchase_id bigint references purchases (id) on delete restrict,
  created_at timestamptz not null default now()
);
create unique index ledger_game_once on ledger (user_id, game_id, reason, currency)
  where game_id is not null and achievement_id is null;
create unique index ledger_achievement_once on ledger (user_id, achievement_id, currency)
  where achievement_id is not null;
create index ledger_user_idx on ledger (user_id, created_at desc);

-- Traitement d'une partie pour un compte (une seule fois) : éligibilité, résultat, gain.
create table game_rewards (
  user_id text not null references "user" ("id") on delete cascade,
  game_id uuid not null references games (id) on delete cascade,
  kind text not null check (kind in ('chess', 'ludo')),
  eligible boolean not null,
  outcome text not null,
  vs_ai boolean not null default false,
  jetons integer not null default 0,
  note text,
  created_at timestamptz not null default now(),
  primary key (user_id, game_id)
);
create index game_rewards_user_idx on game_rewards (user_id, created_at desc);

-- Succès débloqués (le catalogue est versionné dans le code : achievements/catalog.ts).
create table user_achievements (
  user_id text not null references "user" ("id") on delete cascade,
  achievement_id text not null,
  game_id uuid references games (id) on delete set null,
  unlocked_at timestamptz not null default now(),
  primary key (user_id, achievement_id)
);
`,
  },
  {
    id: '008_cosmetics',
    sql: `
-- Cosmétiques (G7). Le catalogue est dans le code (cosmetics/catalog.ts, versionné) ; la base ne
-- garde que ce que chaque compte possède et a équipé. Aucun état de règles ici.
create table inventories (
  user_id text not null references "user" ("id") on delete cascade,
  item_id text not null,
  source text not null check (source in ('shop', 'achievement', 'event', 'purchase')),
  acquired_at timestamptz not null default now(),
  primary key (user_id, item_id)
);
create table loadouts (
  user_id text not null references "user" ("id") on delete cascade,
  slot text not null,
  item_id text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, slot)
);
-- Grand livre : les dépenses en boutique (origine « spent »), une fois par objet et par compte.
alter table ledger drop constraint ledger_origin_check;
alter table ledger add constraint ledger_origin_check
  check (origin in ('earned', 'purchased', 'refund', 'adjustment', 'spent'));
alter table ledger add column item_id text;
create unique index ledger_item_once on ledger (user_id, item_id, reason) where item_id is not null;
`,
  },
  {
    id: '009_payments',
    sql: `
-- Paiements réels (G8). Aucune donnée de carte : elles restent chez le prestataire.
-- Consentement distinct (exécution immédiate + perte du droit de rétractation), journalisé :
-- qui, quand, quel lot, quel texte (version). Conservé comme les achats.
create table payment_consents (
  id bigserial primary key,
  user_id text not null references "user" ("id") on delete restrict,
  sku text not null,
  text_version text not null,
  accepted_at timestamptz not null default now()
);
create index payment_consents_user_idx on payment_consents (user_id, accepted_at desc);

-- Tentatives refusées avant tout paiement (âge, e-mail, consentement, débit…), sans donnée carte.
create table payment_attempts_blocked (
  id bigserial primary key,
  user_id text not null references "user" ("id") on delete cascade,
  sku text,
  reason text not null,
  created_at timestamptz not null default now()
);
create index payment_attempts_blocked_user_idx on payment_attempts_blocked (user_id, created_at desc);

-- Achat : un lot d'Éclats. État : pending -> fulfilled (ou expired) ; remboursement et litige
-- suivis à part. Un seul achat « pending » par compte.
alter table purchases add column eclats integer not null default 0 check (eclats >= 0);
alter table purchases add column consent_id bigint references payment_consents (id) on delete restrict;
alter table purchases add column catalog_version integer;
alter table purchases add column payment_intent_id text;
alter table purchases add column receipt_number text unique;
alter table purchases add column fulfilled_at timestamptz;
alter table purchases add column expires_at timestamptz;
alter table purchases add column refund_requested_at timestamptz;
alter table purchases add column refunded_cents integer not null default 0;
alter table purchases add column eclats_withdrawn integer not null default 0;
alter table purchases add column eclats_unrecovered integer not null default 0;
alter table purchases add column dispute_status text;
create unique index purchases_external_once on purchases (provider, external_id)
  where external_id is not null;
create unique index purchases_intent_once on purchases (payment_intent_id)
  where payment_intent_id is not null;
create unique index purchases_one_pending on purchases (user_id) where state = 'pending';

-- Un achat ne crédite qu'une fois (index unique), quel que soit le chemin (webhook, retour).
create unique index ledger_purchase_once on ledger (purchase_id)
  where purchase_id is not null and reason = 'purchase';

-- Événements du prestataire déjà traités (remboursements, litiges) : rejouer ne change rien.
create table payment_events (
  event_id text primary key,
  type text not null,
  received_at timestamptz not null default now()
);

-- Litige ouvert : les Éclats du compte sont gelés (aucune dépense) jusqu'à sa clôture.
alter table balances add column eclats_frozen boolean not null default false;
`,
  },
  {
    id: '010_admin',
    sql: `
-- Administration (déploiement de test) : rôle, octrois tracés, journal des actions.
alter table "user" add column "role" text not null default 'user' check ("role" in ('user', 'admin'));
alter table ledger drop constraint ledger_origin_check;
alter table ledger add constraint ledger_origin_check
  check (origin in ('earned', 'purchased', 'refund', 'adjustment', 'spent', 'admin'));
alter table inventories drop constraint inventories_source_check;
alter table inventories add constraint inventories_source_check
  check (source in ('shop', 'achievement', 'event', 'purchase', 'admin'));
create table admin_actions (
  id bigserial primary key,
  admin_id text not null references "user" ("id") on delete restrict,
  action text not null,
  target_user_id text references "user" ("id") on delete set null,
  target text,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index admin_actions_recent on admin_actions (created_at desc);
`,
  },
  {
    id: '011_progression',
    sql: `
-- Expérience (lot 5a). Seules les parties éligibles en rapportent ; l'XP gagnée par partie est
-- inscrite sur la ligne de game_rewards (clé compte + partie), ce qui rend le crédit idempotent.
-- Les parties traitées avant cette migration gardent 0 XP : pas d'attribution rétroactive.
alter table game_rewards add column xp integer not null default 0 check (xp >= 0);

-- Total d'XP par compte, version incrémentée à chaque crédit comme pour balances. La ligne sert
-- aussi de verrou : le traitement d'une partie la verrouille avant de lire les totaux du jour.
create table user_progress (
  user_id text primary key references "user" ("id") on delete cascade,
  xp integer not null default 0 check (xp >= 0),
  version integer not null default 0,
  updated_at timestamptz not null default now()
);
`,
  },
  {
    id: '012_waiting_rooms',
    sql: `
-- Salles d'attente (partie pas encore commencée) : gardées pendant un redémarrage du serveur,
-- pour que le lien partagé reste valable et que chacun retrouve sa place. Aucune donnée
-- personnelle : code, options, sièges et pseudos affichés.
create table waiting_rooms (
  code text primary key,
  game text not null check (game in ('chess', 'ludo')),
  options jsonb not null,
  members jsonb not null,
  updated_at timestamptz not null default now()
);
`,
  },
  {
    id: '013_chat_reports',
    sql: `
-- Signalements du chat (en ligne, lot 4). Le chat n'est jamais gardé, sauf l'extrait minimal
-- joint à un signalement (derniers messages de la personne signalée), effacé après 30 jours
-- (voir chat/reports.ts). Un invité n'est connu que par son jeton d'onglet, aléatoire.
create table chat_reports (
  id bigserial primary key,
  room_code text not null,
  game text not null check (game in ('chess', 'ludo')),
  reason text not null check (reason in ('insulte', 'spam', 'autre')),
  reporter_user_id text references "user" ("id") on delete set null,
  reporter_player_id text not null,
  reported_user_id text references "user" ("id") on delete set null,
  reported_player_id text not null,
  reported_name text not null,
  messages jsonb not null,
  created_at timestamptz not null default now()
);
create index chat_reports_created on chat_reports (created_at);
`,
  },
];

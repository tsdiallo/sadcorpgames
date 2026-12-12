# Salle de jeux 3D — échecs et Ludo

Application web (SPA) qui propose deux jeux en 3D dans le navigateur, accessibles depuis un hub
commun : **les échecs** et **le Ludo**. Rendu Three.js, règles en modules TypeScript purs.

> **État : phase 3, sous-étape G6 livrée** (succès et monnaie gagnée en jouant, parties
> arbitrées contre l'ordinateur), en attente de validation. MVP (A à D), phase 2 (E) et G1 à G5
> validés. Aucun paiement réel à ce stade.

## Lancement

Prérequis : Node.js ≥ 20.19 (testé avec Node 24) et npm ≥ 10. Le dépôt utilise les
**npm workspaces** (pnpm n'est pas requis).

```bash
npm install
npm run dev          # serveur de dev : http://localhost:5173
```

| Script                             | Effet                                                        |
| ---------------------------------- | ------------------------------------------------------------ |
| `npm run dev`                      | Serveur de développement Vite (front).                       |
| `npm run build`                    | Typecheck puis build de production dans `apps/web/dist`.     |
| `npm run preview`                  | Sert le build de production : http://localhost:4173          |
| `npm test`                         | Tests Vitest de tous les paquets.                            |
| `npm run typecheck`                | `tsc` strict sur tous les paquets.                           |
| `npm run lint`                     | ESLint.                                                      |
| `npm run test:visual -w @jeux/web` | Régression visuelle des cosmétiques (Playwright, local).     |
| `npm run format`                   | Prettier (`format:check` pour vérifier sans écrire).         |
| `npm run server`                   | Serveur de jeu (WebSocket + comptes), port 8080. Lit `.env`. |
| `npm run build:server`             | Bundle du serveur : `apps/server/dist/server.cjs`.           |

`npm install` copie aussi le moteur Stockfish dans `apps/web/public/stockfish/` (script
`apps/web/scripts/copy-stockfish.mjs`, relancé avant chaque `dev` et `build`, voir « Stockfish »).

Le serveur de dev et `preview` écoutent aussi sur le réseau local (`host: true`), pour essayer
depuis un téléphone sur le même Wi-Fi.

## Repli SPA (routes `/`, `/chess`, `/ludo`)

Vite est configuré en `appType: 'spa'` : en dev **et** en `preview`, toute route inconnue renvoie
`index.html`, donc recharger `/chess` ou `/ludo` ne donne pas de 404 (vérifié avec `curl` sur les
deux serveurs). Pour un autre hébergement statique, configurer la même règle : toute requête qui
ne correspond pas à un fichier → `/index.html` (status 200).

## Architecture

```
apps/web/                 Vite + Three.js + UI HTML
  src/main.ts             routes / , /chess , /ludo
  src/router.ts           routeur History API, fondu entre écrans, écrans d'erreur
  src/hub/                accueil, page 404
  src/ui/                 aide DOM, dialogues (<dialog>), toasts
  src/scene/              WebGLRenderer unique, socle 3D commun (BoardStage), interpolations,
                          libération GPU, mesure des FPS, overlay ?debug=1
  src/chess/              vue 3D, pièces procédurales, sélection, store, écrans
  src/chess/engine/       client UCI, Worker Stockfish, niveaux, adversaire IA
  src/ludo/               plateau en croix, vue 3D, dé, écrans du Ludo
  scripts/                copie du moteur, calibration des niveaux
  public/stockfish/       moteur copié depuis node_modules (non versionné, régénéré)
  src/persist/            sauvegarde locale (localStorage) et préférences
  src/a11y/               région aria-live, préférence « réduire les animations »
  src/account/            écrans du compte (phase 3) : connexion, inscription, mes données
apps/server/src/          serveur de jeu (étape E) et comptes (phase 3)
  accounts/               Better Auth, règles d'âge et de pseudo, Argon2id, e-mails, routes
  db/                     migrations SQL versionnées (PostgreSQL)
packages/chess-core/      règles d'échecs pures (wrapper typé de chess.js) + tests
packages/ludo-core/       règles du Ludo, IA heuristique, événements + tests (voir son README)
```

Étape E : `apps/server` (serveur de jeu : HTTP statique, `/health`, WebSocket `/ws`, salles,
autorité sur les coups via chess-core et ludo-core) et `packages/protocol` (messages client ↔
serveur validés par zod, délais partagés).

Principes appliqués :

- **Règles hors du rendu.** `chess-core` n'importe ni DOM ni Three.js (règle ESLint qui l'interdit).
  La vue 3D affiche un état déjà validé et remonte des intentions (« clic sur e4 »).
- **État JSON versionné** (`schemaVersion: 1`) : position initiale + liste des coups ; tout le reste
  (FEN, PGN, trait, statut, échec) est recalculé par chess.js. Une sauvegarde relue est **rejouée
  coup par coup** : un coup illégal ou une FEN invalide l'invalide.
- **Animations en file** : chaque nouvel état est mis en file ; un coup est animé puis la position
  est recalée sur la FEN validée. Un coup joué pendant une animation n'est jamais perdu.

## Choix techniques (options laissées ouvertes par le cahier des charges)

| Sujet       | Choix                                                                              | Justification                                                                                                                                                                                                       |
| ----------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Monorepo    | npm workspaces                                                                     | npm est déjà présent avec Node ; aucun outil supplémentaire à installer. Les paquets internes sont consommés en source TypeScript.                                                                                  |
| Couche UI   | HTML + CSS + TypeScript, sans framework (`ui/dom.ts`, ~40 lignes)                  | L'UI est faite de quelques panneaux et dialogues : un framework n'apporterait que du poids. Les dialogues natifs `<dialog>` donnent focus piégé et touche Échap. Aucune injection HTML possible (texte uniquement). |
| État client | Reducer maison (`store.ts`)                                                        | Une vingtaine de lignes : état sérialisable, transitions pures testables, abonnements explicites. Redux Toolkit ou Zustand n'ajouteraient rien à cette échelle.                                                     |
| Pièces 3D   | Géométries procédurales                                                            | Aucun fichier binaire, donc aucune question de licence d'asset ; poids 3D quasi nul. Silhouettes distinctes (boule, créneaux, mitre, couronne, croix, tête de cheval de profil).                                    |
| Rendu       | Un seul `WebGLRenderer`, rendu à la demande                                        | Le canvas est déplacé d'un écran à l'autre ; chaque écran libère sa scène (géométries, matériaux, textures). On ne redessine que pendant une animation ou après un changement.                                      |
| IA d'échecs | Stockfish dans un Web Worker, client UCI maison (`engine/uci.ts`, sans dépendance) | Le client UCI est indépendant du transport : le même code pilote le Worker dans le navigateur et un processus Node dans le script de calibration.                                                                   |
| Socle 3D    | `scene/board-stage.ts`, partagé par les deux jeux                                  | Caméra cadrée, rendu à la demande, vue libre, détection des taps, transitions et mesure des FPS sont écrits une seule fois (ils étaient dupliqués entre échecs et Ludo à l'étape C).                                |
| Ombres      | Désactivées                                                                        | Coupées sur mobile par défaut (section 4.5) ; non activées sur bureau à l'étape A, pour garder un seul chemin de rendu.                                                                                             |

Ambiguïtés tranchées (une phrase chacune) :

- **Abandon en hotseat** : c'est le camp **au trait** qui abandonne.
- **Nulle par accord en hotseat** : le camp au trait propose, un dialogue demande à l'autre camp d'accepter ou de refuser.
- **Annuler le coup** : annule un demi-coup ; possible après un mat ou une nulle constatés par chess.js, pas après un abandon ou une nulle par accord.
- **Sauvegarde** : une partie en cours est sauvegardée après chaque action validée ; une partie terminée efface la sauvegarde (rien à reprendre).
- **Notation** : l'historique affiche les initiales françaises (R, D, T, F, C) ; l'export PGN reste en notation anglaise standard, relisible par chess.js.
- **Coordonnées** : dessinées sur le cadre de l'échiquier, retournées quand la vue passe du côté des Noirs.
- **« Tourner le plateau »** : activé par défaut, désactivable dans la configuration et en partie.
- **Thème** : sombre par défaut ; bouton « Thème clair / sombre » sur l'accueil, choix mémorisé et appliqué avant le premier rendu (pas de flash).
- **Densité de pixels** : `min(devicePixelRatio, 2)` ; sur mobile, plafonnée à 1,5 pour la session dès que la moyenne des 30 dernières images d'animation passe sous 30 FPS.
- **Audio et glisser-déposer des pièces** : non livrés (optionnels selon le cahier des charges).
- **Contre l'IA, « Annuler le coup »** : revient avant le dernier coup de l'humain (son coup et la réponse du moteur) ; désactivé pendant la réflexion.
- **Contre l'IA, pas de bouton « Proposer nulle »** : seules les nulles constatées par chess.js existent ; l'abandon reste possible à tout moment (il interrompt la réflexion).
- **Contre l'IA, orientation** : le plateau reste du côté de l'humain (l'option « Tourner le plateau » est masquée).
- **Couleur « Au hasard »** : tirée au moment de commencer, puis enregistrée dans la partie.
- **Délai minimal de réflexion** : 0,4 à 0,6 s selon le niveau (aucun en Expert), pour que la réponse ne soit pas instantanée ; sans effet sur la force.
- **Coup moteur inattendu** : s'il n'est pas dans la liste des coups légaux de chess-core (jamais observé), il est remplacé par un coup légal au hasard et signalé en console.
- **Ludo, choix du pion** : toujours manuel, même s'il n'existe qu'un seul coup légal (pas de jeu automatique) ; un tap sur le pion ou un bouton du panneau le joue.
- **Ludo, plusieurs humains sur l'appareil** : quand le tour passe à un autre humain, un bandeau « C’est au tour de … » demande de confirmer « j’ai pris l’appareil » avant de pouvoir lancer.
- **Ludo, rythme de l'IA** : 0,45 s avant un lancer, 0,35 s avant un choix, après la fin des animations, pour qu'on puisse suivre son tour.
- **Ludo, dé** : tirage par `crypto.getRandomValues` sans biais modulo ; la valeur est tirée, appliquée par ludo-core, puis seulement animée.
- **Ludo, 3ᵉ six** : un lancer bonus encore dû au moment du 3ᵉ six d'affilée est perdu (le tour se termine), voir `packages/ludo-core/README.md`.
- **Position de test** : `/chess?fen=…` démarre une partie depuis une FEN (outil du script de test manuel) ; elle remplace la sauvegarde dès le premier coup.

## Règles d'échecs et fins de partie

`chess.js` (1.4.0) est la seule source de vérité : coups légaux, roque, prise en passant,
promotion, échec, mat, pat. **Les nulles automatiques affichées sont celles que constate chess.js,
pas une réclamation selon le règlement FIDE** : triple répétition, règle des 50 coups et matériel
insuffisant sont déclarés dès que chess.js les détecte, sans réclamation d'un joueur.

En particulier, la nulle pour **matériel insuffisant** de chess.js (roi contre roi, roi + fou ou
cavalier contre roi, fous de même couleur) peut différer légèrement de la notion FIDE de
« position morte » : on suit chess.js et on ne réimplémente pas d'arbitre FIDE.

Fins de partie gérées : `checkmate`, `stalemate`, `draw-fifty`, `draw-threefold`, `draw-material`,
`draw-agreement`, `resigned` (`aborted` est prévu dans le type pour le jeu en ligne).

### Positions de test (FEN)

Ces positions sont aussi dans `packages/chess-core/src/positions.ts` et couvertes par les tests.
Ouvrir l'URL indiquée (serveur de dev) puis jouer le coup.

| Cas                   | FEN                                  | Coup à jouer          | Résultat attendu           |
| --------------------- | ------------------------------------ | --------------------- | -------------------------- |
| Pat                   | `7k/8/6K1/8/8/8/5Q2/8 w - - 0 1`     | Dame f2 → f7          | « Pat », partie nulle      |
| Matériel insuffisant  | `4k3/8/8/8/8/8/3p4/4K3 w - - 0 1`    | Roi e1 × d2           | « Matériel insuffisant »   |
| Règle des 50 coups    | `8/8/8/4k3/8/8/R7/4K3 w - - 99 60`   | Tour a2 → a3          | « Règle des 50 coups »     |
| Roque à travers échec | `4k3/8/8/8/8/8/5r2/R3K2R w KQ - 0 1` | Roi e1                | g1 non proposé, c1 proposé |
| Promotions            | `k7/2P5/8/8/8/8/5p2/K7 w - - 0 1`    | c7 → c8, puis f2 → f1 | Dialogue de promotion      |

URL : `http://localhost:5173/chess?fen=` suivi de la FEN (les espaces peuvent rester tels quels,
le navigateur les encode), par exemple
`http://localhost:5173/chess?fen=7k/8/6K1/8/8/8/5Q2/8 w - - 0 1`.

Triple répétition depuis la position initiale : Cg1-f3, Cg8-f6, Cf3-g1, Cf6-g8, deux fois de suite
(au 8e demi-coup).

## Stockfish : intégration et niveaux

### Intégration

- Paquet npm **`stockfish@19.0.1`** (épinglé), variante **`stockfish-19-lite-single`** :
  `.js` (28 ko) + `.wasm` (1,8 Mo). Chargement rapide, aucun en-tête COOP/COEP ni
  `SharedArrayBuffer` requis, donc compatible avec un hébergement statique simple et Safari.
- `scripts/copy-stockfish.mjs` copie les deux fichiers côte à côte (plus la licence du moteur) dans
  `apps/web/public/stockfish/`. Il vérifie la version 19.0.1 et tourne en `postinstall`, `predev`
  et `prebuild`. Le dossier copié n'est pas versionné.
- Types MIME vérifiés (`curl`) en dev **et** en preview : `.js` → `text/javascript`,
  `.wasm` → `application/wasm`.
- Chargement par `new Worker('/stockfish/stockfish-19-lite-single.js')` (URL relative au site),
  jamais par `require` / `import` du module npm : le moteur n'est pas dans le bundle.
- Avant de lancer le Worker, une requête `HEAD` vérifie que le `.wasm` est servi avec le bon type.
  Sans cette vérification, un `.wasm` absent n'était détecté qu'au bout de 15 s : l'échec de
  compilation a lieu dans le Worker et ne déclenche pas son événement `error` (le repli SPA
  renvoie même `index.html` à la place du fichier).
- Un seul moteur à la fois. Quitter la partie (accueil, nouvelle partie, erreur) envoie
  `stop` + `quit` puis `terminate()` au Worker ; les messages reçus ensuite sont ignorés.

Options UCI **réellement exposées** par `stockfish-19-lite-single` (relevé de la réponse à `uci`) :
`Threads` (bloqué à 1), `Hash`, `Clear Hash`, `Ponder`, `MultiPV`, **`Skill Level` (0–20)**,
`Move Overhead`, `nodestime`, `UCI_Chess960`, **`UCI_LimitStrength`**, **`UCI_Elo` (1320–3190)**,
`UCI_ShowWDL`, `EvalFile`. `Skill Level` et `UCI_Elo` sont bien **honorées** :
à profondeur 1 identique, Skill 0 perd 4 parties sur 4 contre Skill 20 ; avec
`UCI_LimitStrength` + `UCI_Elo 1320`, le moteur perd 20 parties sur 20 contre sa pleine force.
Les niveaux n'utilisent que `Skill Level` : même à son minimum, `UCI_Elo 1320` reste bien trop
fort pour un débutant (il bat largement le niveau Débutant, voir le tableau ci-dessous).

### Niveaux (calibrés, figés)

Réglages dans `apps/web/src/chess/engine/levels.ts`. « Hasard » est la part de coups choisis
uniformément parmi les coups légaux, sans interroger le moteur.

| Niveau        | Hasard | Skill Level | Limite de recherche  |
| ------------- | ------ | ----------- | -------------------- |
| Très facile   | 40 %   | 0           | profondeur 1, 50 ms  |
| Débutant      | 30 %   | 0           | profondeur 2, 80 ms  |
| Intermédiaire | 12 %   | 2           | profondeur 3, 100 ms |
| Avancé        | 0 %    | 10          | 500 ms               |
| Expert        | 0 %    | 20          | 1 500 ms             |

**Méthode de calibration.** `npm run calibrate -w @jeux/web -- <joueurA> <joueurB> [parties]`
joue des parties complètes en Node, avec le même moteur, le même client UCI et la même table de
niveaux que l'application. Les couleurs alternent, et une partie qui dépasse 300 demi-coups est
déclarée nulle. Faute de joueurs humains, la référence « joueur faible » est un programme
volontairement naïf (`weak` dans le script) :

- il prend la pièce la plus chère disponible ;
- il évite de laisser une pièce en prise au coup suivant ;
- il joue le mat en un quand il le voit ;
- il joue 15 % de coups au hasard ;
- il ne voit ni fourchette ni combinaison.

Il bat le jeu au hasard 19–0 (1 nulle) sur 20 parties.

| Partie (graine 1)                             | Parties | V-N-D du premier | Score de l'adversaire |
| --------------------------------------------- | ------- | ---------------- | --------------------- |
| Très facile contre joueur faible              | 40      | 7 – 11 – 22      | **69 %**              |
| Débutant contre joueur faible                 | 40      | 20 – 5 – 15      | **44 %**              |
| Intermédiaire contre joueur faible            | 40      | 34 – 4 – 2       | 10 %                  |
| Intermédiaire contre Stockfish `UCI_Elo 1320` | 20      | 7 – 1 – 12       | 63 %                  |
| Avancé contre Intermédiaire                   | 20      | 20 – 0 – 0       | 0 %                   |
| Avancé contre Stockfish `UCI_Elo 1320`        | 20      | 20 – 0 – 0       | 0 %                   |
| Expert contre Avancé                          | 10      | 10 – 0 – 0       | 0 %                   |

Lecture : le joueur faible gagne la majorité de ses parties contre « Très facile », et
encore un peu moins de la moitié contre « Débutant ». Chaque niveau domine nettement le précédent.
**Limite assumée** : le « joueur faible » est un programme ; la sensation face à un humain
débutant reste à confirmer en relecture (étape 21 du script de test).

## Ludo

Règles, index figés, événements et IA : voir [`packages/ludo-core/README.md`](packages/ludo-core/README.md).

Plateau en croix de 15 × 15 cases (`apps/web/src/ludo/layout.ts`, testé) :

- **Écuries** : Rouge en haut à gauche, Vert en haut à droite, Jaune en bas à droite, Bleu en bas
  à gauche, soit l'ordre horaire vu du dessus.
- **Couleurs** : les quatre sont très distinctes, et chaque pion porte en plus sa lettre
  (R, V, J, B), pour ne pas dépendre de la seule couleur.
- **Cases sûres** : des étoiles marquent les cases 8, 21, 34 et 47 ; les départs sont colorés et
  étoilés.
- **Géométrie classique** : chaque départ est une case en retrait du bout de son bras (Rouge en
  (1, 6), à côté de son écurie) ; l'entrée de couloir est la case du milieu du bout de bras, deux
  cases avant le départ. Un pion fait donc 50 pas du départ à son entrée (voir le README de
  ludo-core). Choix validé par le relecteur : ce sont ces index (départs 0/13/26/39, étoiles
  8/21/34/47, entrées 50/11/24/37) qui sont figés pour la suite, phase 3 comprise.
- **Couleurs absentes** : leur quartier est grisé et n'a pas de pions.
- **Joueur qui a la main** : il est mis en avant, sa couleur devenant intense et lumineuse sur tout
  le plateau (écurie, départ, couloir, triangle).
  - Un contour lumineux entoure son écurie, ses pions s'illuminent, et le bandeau ainsi que sa
    ligne dans le panneau prennent sa couleur.
  - Les autres couleurs sont atténuées mais restent distinctes, et la lettre des pions reste le
    second repère.
  - À la fin de la partie, c'est le gagnant qui est mis en avant.
- **Angles intérieurs** : le parcours y passe en diagonale, comme sur un plateau classique.

La vue 3D consomme `events[]` puis recale l'état sur ludo-core. Pendant ces animations, qui sont
un état d'UI et non une phase du moteur, les actions sont désactivées.

- **Lancer du dé** : animation scriptée, sans moteur physique, d'environ 1 s.
  - Le dé part du côté du joueur qui lance et tombe en roulant dans le sens de sa trajectoire.
  - Il rebondit trois fois en perdant de la hauteur, glisse, puis s'arrête à un endroit et sous
    un angle différents à chaque lancer. Son coin le plus bas ne traverse jamais le plateau, et
    une ombre suit le dé.
  - La valeur est tirée et appliquée **avant** l'animation, qui calcule l'orientation finale pour
    la montrer.
  - Le panneau (« … », « Le dé roule… »), l'historique et l'annonce vocale ne révèlent le résultat
    qu'à l'arrêt du dé.
- **Hasard** : `crypto.getRandomValues` avec rejet du biais modulo. Un test vérifie l'uniformité
  (χ² sur 60 000 lancers). Une mesure sur 600 000 lancers donne de 16,60 % à 16,78 % par face.
  - Rappel : la probabilité de ne faire aucun 6 en 3 lancers est de 58 %.
  - Les longues attentes en début de partie, quand tous les pions sont à l'écurie, sont donc
    normales avec la règle « sortie sur 6 uniquement ».
- **Pions** : un pion saute vers sa case ; un pion pris s'efface puis réapparaît dans son écurie.
  Le déplacement **case par case** relève de l'étape D.

La partie locale est sauvegardée après chaque lancer et chaque coup ; le hub propose de la
reprendre.

## Étape D : animations, transitions, finitions

- **Transitions entre phases** :
  - à l'entrée d'un jeu, le plateau arrive en travelling (caméra haute et lointaine qui descend
    vers la vue de jeu, 700 ms) avec un fondu ;
  - en quittant, il s'éloigne et s'efface (450 ms) pendant le fondu de la page (420 ms) ;
  - une navigation demandée pendant une transition n'est pas perdue, elle est jouée ensuite ;
  - le `WebGLRenderer` unique reste monté, et chaque phase libère sa scène (géométries,
    matériaux, textures, contrôles, écouteurs).
- **Ludo, case par case** : un pion avance le long du chemin fourni par `events[]`, un petit saut
  par case (190 ms par case). Les angles intérieurs de la croix se franchissent en diagonale. Un
  pion pris s'élève, s'efface puis réapparaît en grandissant dans son écurie. Le lancer de dé
  reste celui de l'étape C.
- **Échecs** : déplacement en arc court (300 ms), prise distincte (la pièce s'élève, rétrécit et
  s'efface), roque animant roi et tour, promotion qui apparaît après l'arrivée du pion.
- **Réduire les animations** (`prefers-reduced-motion: reduce`) :
  - déplacements instantanés ;
  - un pion de Ludo s'efface et réapparaît directement à l'arrivée ;
  - transitions de phase en simple fondu d'opacité.
- **Mobile en portrait** : une barre d'actions est épinglée en bas de l'écran, dans la zone du
  pouce. Le reste du panneau défile au-dessus.
  - Échecs : Bouger la vue, Annuler, Abandonner, Accueil.
  - Ludo : Lancer le dé, Bouger la vue, Accueil.

  Sur bureau, la barre est en haut du panneau.

- **Caméra** : verrouillée par défaut dans les deux jeux. « Bouger la vue » active une orbite
  bornée (jamais sous le plateau), « Recadrer » revient en douceur à la vue de jeu. Un tap hors
  de ce mode sélectionne toujours.
- **Mesures** : avec `?debug=1` (gardé pour la session, `?debug=0` pour l'enlever), un overlay
  affiche les FPS pendant les animations, la densité de pixels et la mémoire GPU suivie par
  Three.js.

Vérifié dans le navigateur intégré :

- trois allers-retours accueil → échecs → accueil → Ludo → accueil, sans croissance :
  - en jeu, 8 géométries et 2 textures aux échecs, 6 géométries et 12 textures au Ludo,
    identiques à chaque passage ;
  - au retour à l'accueil, 0 géométrie, aucun canvas monté, et 1 texture constante qui ne
    s'accumule pas ;
- environ 145 FPS pendant les animations sur bureau ;
- barres d'actions entièrement visibles à 360 × 667, en haut comme en bas de page.

## Étape E : multijoueur en ligne (réseau local)

### Lancer

Deux façons, au choix :

```bash
# 1. Développement : serveur de jeu + front Vite (le WebSocket /ws est relayé par Vite)
npm run server       # terminal 1 : http://localhost:8080 (WebSocket /ws, /health)
npm run dev          # terminal 2 : http://localhost:5173

# 2. Image Docker : un seul processus sert le front, /health et /ws
docker compose up --build   # http://localhost:8080
```

Depuis un autre appareil du même réseau (téléphone, second ordinateur) : ouvrir
`http://<IP-de-cette-machine>:5173` (mode 1) ou `:8080` (mode 2). L'IP se lit avec `ipconfig`
(Windows) ou `ip addr` (Linux). Le pare-feu doit autoriser le port. Configuration par variables
d'environnement, sans secret : voir [`.env.example`](.env.example) (`PORT`, `HOST`,
`ALLOWED_ORIGINS`). **Pas de TLS** : un déploiement public en WSS est hors périmètre de cette étape.

Test de fumée d'un serveur lancé (deux vrais clients WebSocket, coup illégal refusé, origine
étrangère rejetée) : `node apps/server/scripts/smoke.mjs http://localhost:8080`.

### Jouer en ligne

- **Échecs** : écran de configuration → « En ligne (réseau local) » → « Créer une salle ». Un code
  de 6 caractères s'affiche (alphabet sans caractères ambigus), avec un lien direct
  `/chess/room/CODE`. L'autre joueur saisit le code ou ouvre le lien. La partie commence quand les
  deux sièges sont occupés. Nulle proposée / acceptée, abandon.
- **Ludo** : même principe (`/ludo/room/CODE`), de 2 à 4 humains ; les places libres sont tenues
  par l'IA. Le dé est tiré **par le serveur** (`crypto.randomInt`).
- Un visiteur de trop reçoit « Cette salle est complète ».

### Comportement en ligne

- **Autorité du serveur** : chaque coup ou lancer est validé par chess-core / ludo-core côté
  serveur ; le client n'applique que l'état renvoyé (`events[]` numérotés pour le Ludo). Un coup
  illégal est refusé avec un message.
- **Identité d'onglet** : identifiant anonyme aléatoire en `sessionStorage` (un nouvel onglet = un
  nouveau joueur), avec une copie en `localStorage` valable 90 s pour survivre à une fermeture
  accidentelle ; aucune donnée personnelle. Recharger la page rejoint le même siège.
- **Déconnexion** : le siège est gardé **3 minutes** (24 h pour un compte depuis G5) (veille du téléphone, changement
  d'application, perte réseau ; reconnexion automatique, bandeau « Reconnexion… »). Passé ce
  délai :
  - échecs : la partie est **annulée** (personne ne gagne) ;
  - Ludo : le siège est **repris par l'IA** et la partie continue.
- **Inactivité au trait** : avertissement après 4 minutes, puis au bout de **5 minutes** :
  - échecs : défaite par abandon ;
  - Ludo : le siège est repris par l'IA.
- **Salle** : détruite après 15 minutes sans aucune activité.
- **Redémarrage du serveur** : les salles sont en mémoire, elles sont perdues ; les clients
  affichent « Cette salle n'existe plus » et reviennent au choix du mode. _Depuis G5, une
  partie **commencée** est persistée et recréée au redémarrage ; un joueur connecté à un compte
  garde sa place 24 h (voir « Phase 3 — G5 »)._
- **Protections** : origine WebSocket vérifiée (même hôte, ou liste `ALLOWED_ORIGINS`, jamais
  `*`) ; messages limités à 4 Ko et validés par schéma ; 20 messages de jeu par seconde et
  6 créations / entrées de salle par minute et par adresse IP ; ping applicatif toutes les 15 s.

## Bonus livrés avec l'étape E

- **Glisser-déposer (échecs)** : saisir une pièce et la lâcher sur sa case d'arrivée ; mêmes coups
  légaux qu'au tap (le tap reste disponible). Un lâcher illégal ramène la pièce à sa case ; une
  promotion ouvre le choix habituel.
- **Ombres portées** (bureau uniquement, coupées sur mobile) : pièces, pions et dé projettent une
  ombre douce sur le plateau. Au Ludo, l'ombre simulée du dé est alors masquée.
- **Sons** : synthétisés par WebAudio (aucun fichier audio, donc aucune question de licence) :
  pose et prise de pièce, échec, roulement du dé calé sur ses rebonds, un pas par case, arrivée
  d'un pion. Bouton « Son : activé / coupé » sur l'accueil, choix mémorisé ; **coupé par défaut
  sur appareil tactile**. Rien ne joue avant un premier geste de l'utilisateur.
- **Stockfish multi-thread** : pour le niveau **Expert uniquement**, la variante
  `stockfish-19-lite.js` (même version 19.0.1) est chargée avec 2 à 4 threads (cœurs du
  processeur moins un, plafond 4). Elle exige une page isolée : le serveur de jeu, `npm run dev`
  et `npm run preview` envoient `Cross-Origin-Opener-Policy: same-origin` et
  `Cross-Origin-Embedder-Policy: require-corp`. Sans isolation (autre hébergement) ou en cas
  d'échec, repli automatique sur lite-single. Les autres niveaux, calibrés en lite-single, y
  restent.
- **Classement complet (Ludo)** : option à la création de la partie ; la partie continue après le
  premier arrivé jusqu'à ce qu'il ne reste qu'un joueur, et l'écran de fin affiche le classement.
- **PWA** : manifeste, icônes (générées par `apps/web/scripts/make-icons.mjs`, sans asset tiers),
  service worker `sw.js`, enregistré **uniquement en production** :
  - pages : réseau d'abord, `index.html` en cache si hors ligne ;
  - fichiers statiques de la même origine : cache d'abord ;
  - jamais mis en cache : `/ws`, `/health`, requêtes autres que GET, autres origines. Le jeu en
    ligne demande donc toujours le réseau.

  Installable depuis le navigateur (« Installer l'application ») ; le jeu local et contre
  Stockfish fonctionne ensuite hors ligne.

## Phase 3 — G1 : comptes et authentification

Le jeu reste **entièrement jouable sans compte** (local, contre Stockfish, et en ligne avec un code
de salle, comme à l'étape E). Le compte est facultatif ; il servira aux amis, succès, monnaie et
reprise de parties des sous-étapes suivantes.

### Lancer avec les comptes

```bash
cp .env.example .env        # puis remplir POSTGRES_PASSWORD, DATABASE_URL, BETTER_AUTH_SECRET
docker compose up -d db     # PostgreSQL 17 (publié sur 127.0.0.1:5432 seulement)
npm run server              # terminal 1 : applique les migrations puis écoute sur :8080
npm run dev                 # terminal 2 : http://localhost:5173/compte
```

Ou tout en Docker : `docker compose up --build` (serveur + base), puis `http://localhost:8080`.
Le serveur **refuse de démarrer** sans `DATABASE_URL` ni `BETTER_AUTH_SECRET` (message clair) :
les comptes ne vivent jamais en mémoire seule. Les salles de jeu, elles, restent en mémoire.

Aucun secret n'est dans le dépôt : `.env` est ignoré par git, `.env.example` ne contient que des
champs vides ou des exemples. Le secret se génère avec
`node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.

### Choix techniques

- **Better Auth 1.7.29** (licence MIT, notice dans [`licenses/better-auth.LICENSE.md`](licenses/better-auth.LICENSE.md)),
  branché sur le serveur Node existant (`toNodeHandler`) sous `/api/auth/*`. Plugins : `username`
  (pseudo unique) et `magicLink`.
- **PostgreSQL, sans ORM** : Better Auth parle à la base par son adaptateur Kysely intégré (pilote
  `pg`) ; nos quelques tables passent par des requêtes SQL paramétrées. Un ORM n'apportait rien à
  ce volume. **Migrations versionnées** dans `apps/server/src/db/migrations.ts`, appliquées au
  démarrage sous verrou consultatif et notées dans `schema_migrations` ; une migration publiée ne
  change jamais. Le SQL des tables de Better Auth a été généré par
  `npm run schema:print -w @jeux/server`, puis complété (valeurs par défaut, contraintes).
- **Mots de passe : Argon2id** (recommandation OWASP) via `@node-rs/argon2`, à la place du scrypt
  par défaut de Better Auth : 19 MiB, 2 passes, 1 fil (minimum OWASP). Les paramètres sont dans
  chaque haché (format PHC) et pourront être relevés sans invalider les anciens. Longueur : 10 à
  128 caractères.
- **Sessions en base, révocables** : le cache de session en cookie reste désactivé (défaut), donc
  une session révoquée est refusée à la requête suivante. Cookie `jeux.session_token` HttpOnly,
  SameSite=Lax (nécessaire au retour de Google), Secure dès que `BETTER_AUTH_URL` est en https.
  Aucun jeton dans localStorage ni sessionStorage.
- **Liste des sessions sans jeton** : les routes `list-sessions` et `revoke-session` de Better Auth
  (qui renvoient les jetons au JavaScript de la page) sont fermées. Elles sont remplacées par
  `GET /api/account/sessions` (identifiant, dates, « Chrome sur Windows ») et
  `POST /api/account/sessions/revoke` (par identifiant, limité à ses propres sessions).
- **Télémétrie Better Auth** : désactivée explicitement.

### Moyens de connexion

| Moyen                    | Comportement                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E-mail + mot de passe    | Inscription : pseudo, e-mail, mot de passe, année de naissance. Connexion par e-mail.                                                                                                                                                                                                                                                                                 |
| Lien magique             | **Connexion seulement** (jamais de création de compte : il faut un pseudo et une déclaration d'âge). Valable 10 min, à usage unique. Réponse identique que le compte existe ou non.                                                                                                                                                                                   |
| Google (OAuth)           | Activé si `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` sont fournis (URI de redirection : `<BETTER_AUTH_URL>/api/auth/callback/google`). **Pas d'inscription implicite** : « Créer mon compte avec Google » transmet pseudo et année avec la demande ; « Se connecter avec Google » ne sert qu'aux comptes existants. Le nom et la photo Google ne sont jamais repris. |
| Mot de passe oublié      | Lien à usage unique valable **1 heure** ; le changement ferme toutes les sessions.                                                                                                                                                                                                                                                                                    |
| Vérification de l'e-mail | Lien envoyé à l'inscription (valable 24 h). Un compte non vérifié peut jouer ; la vérification sera exigée pour payer (G8).                                                                                                                                                                                                                                           |
| Passkeys, 2FA            | Optionnels dans le cahier des charges : pas encore câblés (prévus quand le plugin officiel sera intégré).                                                                                                                                                                                                                                                             |

**E-mails** : le prestataire n'est pas choisi (point ouvert). L'envoi passe par une interface
isolée (`apps/server/src/accounts/mailer.ts`). En développement (`MAIL_TRANSPORT=dev`, interdit en
production), les messages restent en mémoire du serveur et s'affichent sur
**`/dev/mailbox`** ; avec `MAIL_TRANSPORT=none`, rien n'est envoyé. Aucune adresse ni aucun lien
n'est écrit dans les journaux.

**Google** n'a pas pu être vérifié ici faute d'identifiants OAuth réels : le parcours est codé et
documenté, à tester avec des identifiants de développement (étape 63 du script).

### Âge déclaré

On demande **seulement une année de naissance** : ni date complète, ni pièce d'identité. Une année
ne donne pas l'âge au jour près ; l'interprétation retenue est **prudente** : l'âge minimal possible
(année courante − année de naissance − 1) doit être d'au moins **15 ans** pour créer un compte (et
de 18 ans pour payer, en G8). Un joueur de 15 ans né en fin d'année peut donc devoir attendre le
1ᵉʳ janvier ; si le relecteur préfère, on peut demander aussi le mois. Un âge refusé l'est avec un
message clair (« Tu peux jouer sans compte ») et sans création de compte. L'année ne peut pas être
modifiée ensuite.

### Pseudo et préférences

- Pseudo : 3 à 20 caractères, lettres (accents compris), chiffres, « _ » et « - » ; unique sans
  tenir compte de la casse ; le préfixe `retire_` est réservé aux comptes supprimés. Le nom affiché
  est toujours le pseudo.
- Préférences : avatar (liste fermée, pas d'envoi d'image), visibilité du statut (amis seulement
  par défaut, tout le monde, invisible), thème, réduction des mouvements (appliquée aux animations
  comme la préférence du système).

### Limites de débit

Stockées en base (elles survivent à un redémarrage), par adresse IP de la connexion (un en-tête
envoyé par le client ne peut pas la remplacer) :

| Action                                   | Limite               |
| ---------------------------------------- | -------------------- |
| Connexion (e-mail ou pseudo)             | 5 par minute         |
| Inscription                              | 3 par minute         |
| Lien magique, mot de passe oublié        | 3 par 15 minutes     |
| Réinitialisation, renvoi de vérification | 5 et 3 par 15 min    |
| Export, suppression de compte            | 5 par heure (compte) |
| Autres routes de compte                  | 100 par minute       |

### Mes données (RGPD)

- **Données collectées** : pseudo, e-mail, mot de passe haché, année de naissance, préférences ;
  pour chaque session : dates, agent utilisateur et adresse IP (sécurité, jamais affichée dans
  l'interface) ; journal de sécurité (type et date seulement). Aucune donnée n'est revendue.
- **Export** : « Télécharger mes données » produit un JSON (profil, préférences, sessions, moyens de
  connexion sans secret, journal, écritures d'achat ; les rubriques des étapes suivantes — amis,
  parties, inventaire, soldes — sont présentes et vides).
- **Suppression = anonymisation** (transaction unique) : pseudo remplacé par « Joueur retiré »,
  e-mail, année et préférences effacés, mot de passe et liaison Google supprimés, toutes les
  sessions fermées, journal purgé. Plus aucune connexion n'est possible, par aucun moyen. La ligne
  du compte est **conservée** (les parties des adversaires y renvoient ; `GET /api/players/:id`
  renvoie « Joueur retiré ») ainsi que les **écritures d'achat** : la table `purchases` existe dès
  G1, avec une clé étrangère `on delete restrict` qui interdit toute suppression physique d'un
  compte ayant des achats. Leur durée de conservation reste à confirmer par un conseil ; elles ne
  sont pas effacées automatiquement.

## Phase 3 — G2 : serveur public (WSS), ticket, test de charge

### Préproduction en HTTPS / WSS

L'hébergeur public n'est pas encore choisi (point ouvert). La préproduction tourne donc en local,
**derrière un vrai TLS** : un reverse proxy **Caddy 2.11.9** termine le TLS avec son autorité de
certification locale et relaie HTTP et WebSocket vers le serveur de jeu. Rien n'est exposé sur
Internet.

```bash
docker compose -f docker-compose.yml -f docker-compose.tls.yml up --build
# https://localhost:8443  (et wss://localhost:8443/ws)
```

- **Accès direct fermé** : en mode TLS, le port 8080 du serveur n'est plus publié ; seul Caddy
  l'atteint. Le serveur lit alors l'adresse du client dans `X-Forwarded-For` (`TRUST_PROXY=1`),
  que Caddy réécrit lui-même : un client ne peut pas choisir l'adresse vue par les limites de
  débit. Sans `TRUST_PROXY`, cet en-tête est ignoré.
- **Certificat** : il vient de l'autorité locale de Caddy, que navigateurs et Node ne
  connaissent pas. Pour l'accepter :
  - récupérer la racine avec
    `docker compose -f docker-compose.yml -f docker-compose.tls.yml cp proxy:/data/caddy/pki/authorities/local/root.crt deploy/caddy-root.crt`
    (le fichier est ignoré par git) ;
  - l'installer dans le magasin de certificats du système, ou accepter l'avertissement du
    navigateur ;
  - pour Node : `NODE_EXTRA_CA_CERTS=deploy/caddy-root.crt`.
- **Cookies** : avec `BETTER_AUTH_URL` en https, le cookie de session devient
  `__Secure-jeux.session_token` (attribut Secure).
- **Réseau local en HTTPS** : `TLS_SITE_ADDRESSES="localhost:8443, 192.168.1.20:8443"` (adresse de
  la machine) et `TLS_PUBLIC_URL`.
- **Vrai domaine plus tard** : remplacer l'adresse dans [`deploy/Caddyfile`](deploy/Caddyfile) et
  retirer `tls internal`. Caddy obtient alors seul un certificat public ; activer aussi HSTS (ligne
  prête, commentée).
- **Journaux d'accès** de Caddy désactivés : aucune adresse IP conservée inutilement.

### Ticket WebSocket à usage unique

- **Délivrance** : un joueur connecté obtient un ticket par `POST /api/account/ws-ticket` (cookie
  de session, origine vérifiée, 30 par minute et par compte). Il le présente en ouvrant
  `/ws?ticket=…`.
- **Consommation** : le serveur le consomme de façon atomique. Un ticket absent de la base,
  **expiré (30 s)**, **déjà utilisé** ou appartenant à un compte supprimé est refusé :
  l'ouverture échoue en **HTTP 401**, sans jamais se rabattre en invité.
- **Stockage** : seule l'empreinte SHA-256 du ticket est en base ; les tickets expirés sont purgés.
- **Usage** : il ne sert qu'à ouvrir une connexion, ce n'est pas le cookie de session. Le client
  en redemande un avant **chaque** ouverture, reconnexions comprises.
- **Sans ticket** : connexion en **invité**, avec l'identité d'onglet de l'étape E, inchangée.

### Joueur identifié par son compte

- Le siège suit le **compte**, plus l'onglet. Le pseudo remplace « Blancs » ou « Rouge ».
- Deux onglets (ou appareils) du même compte sont **le même joueur** : un seul siège. Le dernier
  onglet ouvert le reprend, l'autre est prévenu (« ouverte dans un autre onglet… ») et ne se
  reconnecte plus seul. Fermer l'ancien onglet ne déconnecte pas le siège repris.
- Un invité ne peut pas prendre le siège d'un compte avec un identifiant de siège.
- Limites de débit du jeu en ligne : **par compte** pour un joueur connecté (plusieurs joueurs
  peuvent partager une adresse derrière un même routeur), par adresse IP pour un invité.

### Fin de partie enregistrée

Chaque partie en ligne arbitrée par le serveur reçoit un **`games.id`** (UUID) au démarrage. À sa
fin (mat, nulle, abandon, partie interrompue, arrivée au Ludo), elle est enregistrée dans `games`
(type, statut, gagnant, classement, nombre de coups, dates) et `game_players` (siège, compte /
invité / IA). C'est cet identifiant qui servira aux gains et succès (G6). La reprise et le
revisionnage (G5) ajouteront l'état complet de la partie.

### Test de charge

Rapport complet et commandes : **[`docs/charge-g2.md`](docs/charge-g2.md)**. Résumé des mesures
réelles (un seul processus Node, un PostgreSQL, TLS par Caddy, sur un ordinateur portable) :

| Scénario                                          | Latence d'un coup p95 | Erreurs | Parties enregistrées |
| ------------------------------------------------- | --------------------- | ------- | -------------------- |
| 100 clients wss authentifiés, 25 parties d'échecs | **46 ms**             | **0 %** | 25 / 25              |
| 100 clients, 50 parties (charge doublée)          | 271 ms                | 0 %     | 50 / 50              |

À charge doublée, le serveur sature un cœur. La cause est identifiée dans le rapport : la partie
est rejouée depuis le début à chaque coup. Rien à faire pour la cible de 100 joueurs. Comme
convenu, la diffusion du statut d'amis et les écritures du ledger s'ajouteront au même script en
G3 et G6. Aucun cluster n'est ajouté ; pour plus tard, une piste (sessions collantes ou bus de
messages entre processus) est seulement notée ici.

## Phase 3 — G3 : amis

Écran **« Amis »** (`/amis`, lien sur l'accueil une fois connecté, avec le nombre de demandes
reçues). Il faut un compte ; le jeu reste jouable sans.

### Ce qu'on peut faire

- **Chercher un joueur** par son pseudo, exact ou par son début (« zel » trouve « Zelda »),
  sans tenir compte de la casse, **3 caractères minimum**. **Jamais par e-mail** : une adresse
  tapée ne trouve rien. Les comptes supprimés n'apparaissent pas, ni ceux qui m'ont bloqué.
- **Demandes d'ami** : envoyer, accepter, refuser, annuler. Demander à quelqu'un qui m'a déjà
  envoyé une demande accepte directement l'amitié.
- **Retirer** un ami (avec confirmation).
- **Bloquer / débloquer** :
  - le blocage coupe l'amitié (et toute demande en cours) ;
  - il cache le statut **dans les deux sens** ;
  - il interdit les nouvelles demandes dans les deux sens (et, en G4, les invitations) ;
  - le joueur bloqué ne voit pas qu'il l'est : le message reste neutre (« Impossible d'envoyer une
    demande à ce joueur ») ;
  - un joueur qui m'a bloqué disparaît de mes recherches.
- Pas de groupes au premier livrable.

### Limites anti-spam

Valeurs de départ, à calibrer (`FRIEND_LIMITS` dans `apps/server/src/friends/service.ts`) :

| Limite                                                  | Valeur                                   |
| ------------------------------------------------------- | ---------------------------------------- |
| Recherches                                              | rafale de 5, puis 10 par minute (compte) |
| Demandes envoyées                                       | 20 par heure                             |
| Demandes envoyées encore en attente                     | 50 au plus                               |
| Nouvelle demande vers le même joueur (après annulation) | pas avant 24 h                           |
| Nouvelle demande vers un joueur qui l'a refusée         | pas avant 7 jours                        |
| Amis par compte                                         | 200                                      |
| Actions (accepter, bloquer…)                            | rafale de 20, puis 60 par minute         |

Le journal des demandes et des refus qui sert à ces limites est purgé après 30 jours.

### Statut en temps réel et confidentialité

- **Statuts** : en ligne, hors ligne, **en partie** (« En partie : échecs » ou « Ludo », jamais le
  détail du plateau). Un point de couleur l'accompagne, mais le texte est toujours affiché (la
  couleur n'est jamais le seul indice).
- **Qui voit mon statut** (« Mon compte » → Préférences) :
  - **Mes amis seulement** (défaut) ;
  - **Tout le monde** : visible aussi dans les résultats de recherche ;
  - **Invisible** : je parais **hors ligne pour tout le monde, même en partie**.
- **Comment c'est fait** :
  - tant qu'un compte est connecté, l'application garde un WebSocket de présence ouvert (avec
    ticket), sur tous les écrans ;
  - le serveur suit les connexions et les parties en mémoire ;
  - à chaque changement (connexion, déconnexion, début ou fin de partie, changement de
    confidentialité, ami ajouté ou bloqué), il envoie le nouveau statut **visible** aux amis
    connectés, seulement s'il a changé pour eux ;
  - la liste se relit en HTTP à chaque (re)connexion.
- **Suppression de compte** : amis, demandes, blocages et journal anti-spam sont effacés ;
  l'export « Mes données » contient maintenant les amis et les joueurs bloqués.

### Test de charge avec le statut d'amis

Le test de charge de G2 a été relancé : chaque compte de test a 20 amis. Résultats complets dans
[`docs/charge-g2.md`](docs/charge-g2.md) :

- **jeu** : p95 d'un coup à **48 ms**, 0 % d'erreurs, 25/25 parties enregistrées ;
- **statut d'amis** : 3 042 messages diffusés ; un joueur qui rejoint une partie apparaît
  « en partie » chez ses amis en **205 ms au p95**, alors que les 25 parties démarrent au même
  instant.

## Phase 3 — G4 : parties entre amis

### Inviter

- **Où** : dans la **salle d'attente** d'une partie en ligne (échecs ou Ludo), un panneau
  « Inviter des amis » liste tes amis avec leur statut. Un bouton « Inviter » par ami ; on peut
  en inviter plusieurs.
- **Qui peut inviter** : tout membre de la salle connecté à un compte, tant que la partie n'a pas
  commencé. On n'invite que ses **amis** : jamais un non-ami ni un joueur bloqué (dans un sens
  ou dans l'autre).
- **Places** : 2 aux échecs ; au Ludo, le nombre d'humains annoncé, les autres places restant à
  l'IA comme à l'étape E.
- **Démarrage** : la partie commence dès que les humains attendus sont là, comme avant.
- **Salle privée** : elle n'est listée nulle part ; on la rejoint par invitation ou par son
  **code de 6 caractères**, qui reste valable pour un non-ami ou un invité sans compte. Le mode
  « sur invitation seulement » (code refusé) est un point ouvert du cahier des charges : il n'est
  pas proposé.

### Recevoir

- **Ami connecté** : une carte apparaît tout de suite, sur n'importe quel écran (« Bravo t'invite
  à une partie d'échecs » — **Rejoindre / Refuser / Plus tard**). Sans réponse, la carte s'efface
  au bout de **2 minutes** ; l'invitation reste dans la cloche.
- **Ami hors ligne** : l'invitation est **gardée en base**. À son retour, l'accueil affiche
  « 🔔 Invitations à jouer » avec Rejoindre / Refuser.
  - Si la salle n'est plus disponible, il le voit clairement : « Invitation expirée », « Cette
    salle n'existe plus », « La partie a déjà commencé sans toi » ou « La salle est complète ».
  - Il peut alors « Effacer » l'invitation.
  - Pas d'e-mail d'invitation : le prestataire d'e-mail n'est pas choisi.
- **Durée de validité** : **10 minutes** sans réponse, à calibrer (`INVITE_LIMITS` dans
  `apps/server/src/invites/service.ts`). Au-delà, l'invitation expire et l'hôte le voit.
- **Ami déjà en partie** :
  - il voit « En partie » (s'il n'est pas invisible) et reçoit quand même l'invitation, déposée
    sans l'arracher à sa partie ;
  - il ne peut l'accepter qu'une fois sa partie finie : « Tu as déjà une partie en cours » ;
  - un compte n'occupe **jamais deux sièges de parties en cours**, que ce soit par invitation ou
    par code. Il peut seulement revenir dans la sienne.

### File des sièges

Quand plusieurs amis acceptent alors qu'il ne reste pas assez de places :

1. **Le premier qui accepte est servi** : une place lui est réservée pendant **60 s**, le temps
   d'arriver. Une place réservée n'est proposée à personne d'autre, code de salle compris.
2. **Les suivants sont refusés** avec un message clair : « Trop tard : toutes les places de cette
   salle sont prises. » **Choix documenté et stable : pas de mode spectateur.**
3. Un siège déjà pris n'est **jamais écrasé**. Si l'ami réservé n'arrive pas dans les 60 s, sa
   place est rendue.
4. **L'hôte voit la file** en direct, avec chaque invité et son état : en attente, a accepté
   (n° 1, n° 2…), a refusé, sans réponse (expirée), annulée, trop tard. Il peut annuler une
   invitation en attente.
5. Un refus, une expiration ou un « trop tard » ne détruit jamais la salle.

### Protections

- Invitations : rafale de 10, puis 30 par 10 minutes et par compte ; 10 en attente au plus par
  salle.
- Une invitation est liée à **une salle précise** (identifiant interne) : si un même code est
  réattribué plus tard à une autre salle, l'ancienne invitation ne mène pas dedans.
- Suppression de compte : ses invitations sont effacées.

## Phase 3 — G5 : historique, reprise, revisionnage

### Parties persistées

Chaque partie **en ligne** arbitrée par le serveur est enregistrée en base :

- **au démarrage** : ligne `games` (statut « en cours ») et ses sièges (compte, invité ou IA) ;
- **pendant la partie** : un **instantané complet** de la salle (état de jeu, sièges et, pour le
  Ludo, **tous** les événements depuis le début), réécrit au plus une fois par seconde, hors du
  chemin du coup ;
- **à la fin** : statut, gagnant, classement, nombre de coups et dernier instantané.

Une partie contre un ami ou un invité apparaît chez **chaque compte** qui l'a jouée. Les parties
**locales** (contre l'ordinateur dans le navigateur, à deux sur un appareil) restent dans le
navigateur comme avant : le serveur ne les a pas arbitrées.

### Reprendre une partie en cours

- **Invité** : rien ne change, sa place est gardée **3 minutes** (étape E).
- **Joueur connecté à un compte** : sa place est gardée **24 heures** (`TIMINGS.accountResume`,
  à calibrer).
  - Il peut fermer l'onglet, changer d'appareil, revenir le lendemain.
  - L'accueil affiche « Une partie … en ligne t'attend — Reprendre », et « Mes parties » montre
    la partie « En cours » avec un bouton « Reprendre ».
  - Pendant son absence, le délai d'inactivité de 5 minutes ne s'applique pas quand c'est à lui
    de jouer : c'est le délai de reprise qui court. Le délai d'inactivité reprend dès son retour.
  - L'adversaire voit « s'est déconnecté. Sa place est gardée 24 h : il pourra reprendre la
    partie plus tard ».
- **Redémarrage du serveur** : les parties en cours sont **recréées au démarrage** depuis leur
  dernier instantané, sous leur code de salle (« 1 partie(s) en cours reprise(s) » dans le
  journal). Chacun y retrouve son siège et la position.
  - L'instantané est revérifié par chess-core (coups rejoués) ou ludo-core.
  - Les invités d'une partie reprise ont 3 minutes pour revenir.
- **Personne ne revient en 24 h** : la partie est close « interrompue ».
- Un compte n'a jamais deux parties en cours à la fois (G4).

### Historique et revisionnage

- **« Mes parties »** (`/parties`, lien sur l'accueil une fois connecté) :
  - les parties en ligne, les plus récentes d'abord, filtrables Toutes / Échecs / Ludo ;
  - pour chacune : jeu, résultat (victoire, défaite, nulle, place au Ludo, interrompue, en
    cours), adversaires (pseudo, « Invité » ou « Ordinateur »), date, nombre de coups ;
  - 20 par page, bouton « Voir plus ».
- **« Revoir »** (`/parties/:id`) : un plateau **2D** léger et lisible sur téléphone.
  - Curseur : début / précédent / suivant / fin, glissière, liste cliquable, flèches du clavier.
  - Le coup ou l'événement courant est décrit en phrase.
  - **Échecs** :
    - position après chaque coup (FEN calculée par le serveur), dernier coup surligné ;
    - plateau tourné du côté du joueur ;
    - **PGN** copiable et téléchargeable (`.pgn`), relisible par chess.js (vérifié par un test).
  - **Ludo** :
    - le plateau est le même dessin que la texture 3D, vu de dessus, avec la lettre de chaque
      pion ;
    - les positions sont reconstruites depuis la file **complète** des événements, par la
      fonction pure `tokensAfter` de ludo-core ;
    - un test vérifie, à chaque étape de parties simulées entières, que la position rejouée est
      exactement l'état réel.
- **Confidentialité** : une partie n'est visible que des comptes qui l'ont jouée (sinon 404).
- **Suppression de compte** : ses parties sont gardées pour les adversaires, qui voient
  « Joueur retiré ».

## Phase 3 — G6 : succès et monnaie gagnée

**Aucun paiement réel dans cette sous-étape.** « Jetons » et « Éclats » sont des noms de travail.

### Deux soldes, jamais convertis

| Solde  | D'où il vient                                                      | À quoi il servira (G7)                       |
| ------ | ------------------------------------------------------------------ | -------------------------------------------- |
| Jetons | Gagnés en jouant des parties arbitrées et en débloquant des succès | Cosmétiques du catalogue standard            |
| Éclats | Ici : quelques succès seulement (5 à 20). En G8 : surtout achetés  | Cosmétiques, y compris « payant uniquement » |

- **Aucune conversion** entre les deux, dans aucun sens : il n'en existe ni route ni écran.
- Les soldes ne servent qu'aux cosmétiques : **aucun effet** sur les règles, l'IA, le jumelage
  ou le jeu.
- **Grand livre append-only** (`ledger`) : chaque mouvement avec sa raison, son origine (gagné,
  et plus tard acheté, remboursé…), la partie (`games.id`) ou le succès.
- **Double crédit impossible** : des index uniques l'empêchent pour une même partie ou un même
  succès.

### Quand gagne-t-on ?

Uniquement à la fin d'une partie **arbitrée par le serveur**, et **jamais deux fois** pour la
même partie (`games.id`) :

- parties en ligne entre joueurs (comptes ou invités, mais seuls les comptes sont payés) ;
- **échecs contre Stockfish en « partie arbitrée »** :
  - nouvelle case à cocher dans le mode « Contre l'ordinateur » ;
  - le moteur reste dans le navigateur, qui envoie aussi les coups de l'ordinateur ;
  - le serveur valide chacun : seulement à son tour, seulement s'il est légal ;
  - l'ordinateur ne propose ni n'accepte de nulle ;
- **Ludo seul contre l'ordinateur en ligne** (« Seul contre l'ordinateur », 1 humain) : dés et
  IA sur le serveur.

Jamais :

- une partie locale, que le serveur n'a pas arbitrée (elle reste jouable, sans gain) ;
- une PGN envoyée après coup : aucune route ne crédite quoi que ce soit, le client ne fait que
  lire ses soldes ;
- une partie **trop courte**, en coups **ou** en minutes, pour aucun des joueurs : échecs
  < 20 demi-coups ou < 2 min ; Ludo < 50 événements ou < 3 min. Les abandons express ne
  rapportent donc rien ;
- une partie interrompue.

### Barème de départ (indicatif, à calibrer)

Valeurs dans `apps/server/src/rewards/rules.ts`, publiées aussi par `GET /api/rewards/rules`.

| Partie                                 | Victoire     | Défaite, nulle ou partie finie sans gagner |
| -------------------------------------- | ------------ | ------------------------------------------ |
| Échecs contre un humain                | 40           | 15                                         |
| Échecs contre Stockfish (tous niveaux) | 15           | 5                                          |
| Ludo entre humains (2 / 3 / 4 joueurs) | 50 / 60 / 70 | 20                                         |
| Ludo seul contre l'ordinateur          | 20           | 8                                          |

- Contre l'ordinateur, **toujours moins** que contre un humain.
- Le gain **ne dépend pas du niveau** de l'IA ou de Stockfish.
- **Anti-farm** (valeurs de départ) :
  - au-delà de 15 parties éligibles dans la journée, gains divisés par 2 ;
  - plafond de **600 Jetons de parties par jour** et par compte ;
  - le joueur est prévenu (« gains réduits », « plafond du jour atteint »).

### Succès

27 succès (catalogue versionné dans `apps/server/src/rewards/catalog.ts`), calculés **uniquement
côté serveur** à partir de la partie arbitrée et de l'historique éligible du compte :

- **Échecs** :
  - Premier pas, Première victoire, Les Blancs / Les Noirs l'emportent ;
  - Mat du jour (gagner par mat), Roque utilitaire, Promotion, Résistant (nulle) ;
  - Marathon (10 parties), Grand marathon (50), Série (3 victoires d'affilée) ;
  - Respect de l'adversaire (5 parties contre des humains sans abandonner) ;
  - Élève et Mentor (battre Stockfish « Très facile » / « Débutant ») : succès d'exploit, **sans
    récompense**, car il ne doit pas y avoir de gain lié au niveau.
- **Ludo** :
  - Premier 6, Dernière ligne droite (entrer au couloir), Compte exact (amener un pion) ;
  - Prise nette, Chasseur (5 prises dans une partie), Relance (lancer bonus de prise) ;
  - Malchance maîtrisée (3ᵉ six annulé puis victoire) ;
  - Victoire à deux / trois / quatre ;
  - Fidèle (10 parties), Très fidèle (50), Table d'amis (gagner avec un ami à la table).
- **Récompenses** :
  - chaque succès se débloque **une fois** et verse, une fois, de 20 à 200 Jetons ;
  - quelques-uns ajoutent 5 à 20 Éclats ;
  - les récompenses de succès ne comptent pas dans le plafond quotidien : elles sont uniques par
    nature.
- **« Feuille de partie »** (revoir une partie jusqu'au bout) est **écarté** : cela se passe dans le
  navigateur, le serveur ne pourrait le savoir que par une auto-déclaration, interdite.

### Ce que voit le joueur

- **En fin de partie** : un message, par exemple « +40 Jetons — Succès : Mat du jour », ou la
  raison de l'absence de gain (« Partie trop courte : pas de gain ni de succès »).
- **Sur l'accueil** : ses soldes (« 🏆 120 Jetons · 5 Éclats »).
- **Écran « Succès »** (`/succes`) : soldes, succès par jeu (débloqués avec la date, à venir avec
  leur récompense et une barre de progression pour les compteurs), derniers gains.
- **Mes données** : l'export contient soldes, grand livre et succès.
- **Suppression de compte** : les succès sont effacés ; le grand livre est conservé, comme les
  écritures d'achat.

## Phase 3 — G7 : cosmétiques et boutique

Purement cosmétique : aucun objet ne change une règle, un dé, l'ordinateur ou une chance. Pas de
tirage au sort (pas de « loot box ») : chaque objet a un prix affiché. La boutique accepte les
Jetons gagnés en jouant et les Éclats (gagnés par les succès, ou achetés par lots depuis G8).

### Catalogue

- **Versionné** (`CATALOG_VERSION`), défini dans le code du serveur
  (`apps/server/src/cosmetics/catalog.ts`), servi par `GET /api/catalog` (sans compte) et
  `GET /api/cosmetics` (avec possession, équipement et soldes).
- **Emplacements** : échiquier, pièces d'échecs, plateau de Ludo, pions, dé, aura de prise,
  traînée, finisher (mat ou arrivée d'un pion), pack de sons, cadre de profil. Un objet de base
  gratuit par emplacement de jeu ; aucun effet par défaut.
- **Raretés** : commun, rare, épique, légendaire.
- **Saisons** : « Fondation » (permanente), « Été 2026 » (passée) et « Hiver 2027 » (à venir).
  Les objets limités d'une saison passée **restent visibles** au catalogue, marqués « Saison
  passée — plus en vente » ; ceux d'une saison à venir sont marqués « À venir ».
- **Assets** : aucun. Tout est procédural (couleurs, matériaux, nuages de points, oscillateurs
  Web Audio), donc aucune licence tierce à suivre.

### Prix de départ (à calibrer)

| Rareté     | Jetons | Éclats | Payant uniquement (Éclats) |
| ---------- | ------ | ------ | -------------------------- |
| Commun     | 100    | —      | —                          |
| Rare       | 250    | —      | 150                        |
| Épique     | 1200   | 300    | 400                        |
| Légendaire | 3000   | 700    | 900                        |

Avec le barème de G6 (40 Jetons par victoire en ligne, plafond de 600 par jour), un commun
s'obtient en une soirée, un légendaire en deux à trois semaines de jeu régulier. Tout objet
standard s'obtient avec des Jetons (joueur gratuit) ; seuls quelques objets « payant uniquement »
demandent des Éclats.

### Achat et équipement : le serveur décide

- `POST /api/cosmetics/buy { itemId, currency }` : dans une transaction, débit conditionnel du
  solde (jamais négatif), écriture « spent » au grand livre (montant négatif, objet référencé,
  index unique : un objet ne se paie qu'une fois), ajout à l'inventaire. Refus : objet introuvable,
  objet de base, hors saison, déjà possédé, monnaie non acceptée, solde insuffisant.
- `POST /api/cosmetics/equip { slot, itemId | null }` : refus d'un objet **non possédé** (même si
  le client l'affiche) ou du mauvais emplacement ; `null` revient à l'objet de base.
- Limite : 20 demandes par minute et par compte. L'export « Mes données » contient l'inventaire
  et l'équipement.

### Ce que voient les autres (choix documenté)

- **Soi-même** : tous ses cosmétiques (plateau, set, pions, dé, sons, aura, traînée, finisher).
- **Les autres joueurs** : seulement le **set d'échecs** ou les **pions** de chacun (le matériau ;
  au Ludo la couleur du joueur reste toujours la sienne, pour la lisibilité). Jamais leurs
  particules ni leurs sons : chacun garde ses images par seconde et son ambiance sonore. Le
  serveur ne transmet d'ailleurs que ces deux identifiants dans l'état de la salle.
- À deux sur un appareil, les cosmétiques du compte s'appliquent aux deux camps ; contre
  l'ordinateur, seulement au camp humain.

### Effets et performance

- **Aura de prise** à mes prises, **traînée** derrière mes pièces et pions, **finisher** au mat ou à
  l'arrivée d'un pion : des nuages de points (un appel de dessin par effet), chargés à la demande
  avec la scène (le module de la boutique et les styles n'alourdissent pas l'accueil).
- **Durée plafonnée à 1 s** par effet de particules (1,5 s pour un moment fort complet) : rien
  ne l'attend, la partie continue.
- **Pool réutilisable** : au plus 6 systèmes de particules simultanés au bureau, 4 sur mobile,
  200 particules par emplacement, recyclés (aucune géométrie créée en cours de partie).
- **Priorité** : mes effets d'abord, puis ceux des adversaires ; à rang égal, finisher > moment
  > aura > traînée. Quand le pool est plein, l'effet le moins prioritaire cède sa place ou est
  > ignoré (jamais mis en file).
- **Niveau de détail mobile** : 40 % des particules, jamais plus de 60 par effet ; les effets des
  adversaires sont encore divisés par deux.
- **« Réduire les animations »** (système ou compte) : aucun effet animé ; les skins statiques
  restent.
- **Banc d'essai** : `?fxbench=legendary&debug=1` équipe localement (aperçu, jamais côté serveur)
  l'objet le plus rare de chaque emplacement et déclenche aura, traînée et finisher toutes les
  250 ms ; l'overlay affiche FPS, effets en cours, pic, effets ignorés et particules. Mesure sur
  la machine de développement : 144 FPS (plafond de l'écran) aux échecs et au Ludo, pic de
  2 effets, environ 40 effets ignorés en 10 s ; en émulation mobile, 14 particules par effet
  au lieu de 36, géométries stables (aucune fuite). Sur un mobile d'entrée de gamme, viser
  ≥ 30 FPS avec ce même banc.

### Rang de chasseur (Ludo)

Chaque pion gagne un rang à chacune de ses prises dans la partie ; s'il est pris, il revient au
rang 0. Purement visuel : aucune règle ne lit le rang.

| Rang | Ce qu'on voit                                                                                                                     |
| ---- | --------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Lueur au pied du pion                                                                                                             |
| 2    | En plus, un anneau d'aura                                                                                                         |
| 3+   | En plus, la forme évoluée du skin (couronne par défaut, étoile pour Comète, flamme pour Lanternes) et une traînée quand il avance |

- **Tenu par les règles :** le compteur `hunts` vit dans l'état de la partie (`ludo-core`). En
  ligne, c'est donc le serveur qui le calcule, et une reconnexion le retrouve tel quel. Une
  ancienne sauvegarde sans ce champ reste valide (rang 0 partout).
- **Lisible par tous, sans la couleur seule :** une pastille porte le chiffre du rang et autant
  d'encoches, même en mode réduit. Les montées et pertes de rang sont annoncées aux lecteurs
  d'écran (« Le pion R1 passe au rang 2. »).
- **Montée de rang :** courte pause visuelle (320 ms), trois notes qui montent, vibration légère
  sur mes pions. **Perte de rang :** les marques éclatent à la couleur du pion pendant qu'il
  rentre à l'écurie. Rien n'attend ces effets ; en mode réduit, ni pause ni éclats.
- **Forme évoluée :** champ facultatif `hunter` du manifeste d'un skin de pions
  (`{ form, accent }`, formes `couronne`, `etoile`, `flamme`, `ailes`).

### Moments forts (Lot 4)

| Jeu    | Moment                  | Ce qu'on voit                                                               |
| ------ | ----------------------- | --------------------------------------------------------------------------- |
| Ludo   | Prise                   | Impact, pion éjecté en arc jusqu'à l'écurie, éclats à la couleur du capteur |
| Ludo   | Sortie avec un 6        | Petit flash                                                                 |
| Ludo   | Pion à la maison        | Feu d'artifice discret                                                      |
| Ludo   | Série de prises         | Bannière « Combo ×2 », « ×3 »… en haut du cadre, hors plateau               |
| Ludo   | Dernier pion à 1 case   | Tension : lumière qui se resserre, battement sourd au lancer                |
| Ludo   | Victoire                | Finisher, flash, trois notes                                                |
| Échecs | Prise                   | Aura de prise équipée                                                       |
| Échecs | Échec                   | Pulsation rouge autour du roi, léger tremblement de caméra                  |
| Échecs | Promotion               | Transformation lumineuse (flash doré, éclats)                               |
| Échecs | Roque                   | Glissé fluide, la tour suit le roi avec 60 ms d'écart                       |
| Échecs | Mat                     | Ralenti, puis le roi tombe sur le côté vers le bord le plus proche          |
| Échecs | Pièces au repos         | Respiration légère et reflet qui glisse (coupés en mode réduit)             |
| Échecs | Temps critique (< 20 s) | Tension à la pendule seulement, jamais selon l'évaluation ni le matériel    |

- **Courbes communes** dans `scene/motion.ts` (anticipation, impact, retour) ; chaque moment dure
  moins de 1,5 s (mesuré : roque 374 ms, promotion 673 ms, échec 305 ms, prise 480 ms, mat
  1236 ms).
- **Passer d'un tap** : un appui sur le plateau termine tout de suite les animations en cours et
  en attente (état final appliqué) ; le moment suivant reprend son rythme normal.
- **Jamais bloquant, toujours local** : le serveur n'attend aucune animation ; passer une animation
  chez soi ne change rien chez les autres.
- **Mode réduit** : ni tremblement de caméra, ni flash, ni pièces vivantes ; la tension reste,
  sans fondu (ce n'est pas un mouvement).
- **Lisibilité** : aucun effet ne cache une case ni une pièce ; la bannière dit tout en texte
  (`role="status"`), la couleur n'est qu'un liseré.
- **Pire cas** (4 joueurs en Légendaire, prise pendant une évolution) : au bureau, au plus 6 effets
  et 720 particules, image médiane de 7 ms ; en mobile émulé, au plus 4 effets et 208 particules.
  Testé par `visual/moments.visual.ts`.

### Voix, leitmotiv et emotes (Lot 5)

Répliques courtes aux moments forts, dites par un **pack de voix** équipé comme un cosmétique
(emplacement « Voix » de la boutique) :

| Moment                             | Réplique (pack de base) |
| ---------------------------------- | ----------------------- |
| Prise (échecs, Ludo)               | « I got you! »          |
| Échec                              | « Échec ! »             |
| Mat, ou victoire d'un autre (Ludo) | « Bien joué » (perdant) |
| Deux prises de suite (Ludo)        | « Combo ! »             |
| Pion à la maison (Ludo)            | « On rentre ! »         |

| Pack         | Prix          | Voix                                                       |
| ------------ | ------------- | ---------------------------------------------------------- |
| Commentateur | Objet de base | Synthèse du navigateur, débit vif                          |
| Robot        | 250 Jetons    | Synthèse grave et métallique, précédée d'un bip (WebAudio) |
| Griot        | 250 Jetons    | Synthèse grave et posée, répliques en wolof (validées)     |
| Ma voix      | Inclus        | Enregistrements du joueur, sur cet appareil seulement      |

- **Sources gratuites et locales** : `speechSynthesis` du navigateur, aucun fichier de voix dans
  le dépôt, aucun service payant ni en ligne (détails dans `ASSETS_LICENCES.md`).
- **Répliques validées** : chaque réplique a un drapeau `validated` (`apps/web/src/voice/packs.ts`).
  Une réplique non validée n'est jamais dite : le pack retombe sur la réplique de base.
- **« Ma voix »** : l'atelier (bouton « Enregistrer mes répliques » de la boutique) enregistre
  2,5 s au plus par réplique avec le micro, dans IndexedDB. Rien n'est envoyé : le serveur refuse
  de publier ce pack aux autres joueurs, qui entendent alors le Commentateur s'ils ont activé les
  voix des autres. Objet `included` du catalogue : possédé par tous, sans achat ni écriture au
  grand livre.
- **Réglages** (menu ☰) : volume des voix séparé de la musique et des effets ; voix hors ligne
  activées, voix en ligne **coupées par défaut**, voix des autres joueurs coupées par défaut.
- **Anti-spam** : au plus une réplique toutes les 5 s ; une réplique de trop est abandonnée, sans
  file d'attente. Seuls les coups en direct parlent (jamais un rattrapage).
- **Sous-titre** : chaque réplique s'affiche brièvement en bas du cadre, hors plateau.
- **Leitmotiv** : chaque Légendaire a un motif de 3 notes (champ `leitmotiv` du manifeste,
  obligatoire pour un Légendaire et réservé à eux), décliné en prise, montée de rang (Ludo) et
  victoire ; toujours sous 1,5 s, joué seulement chez celui qui l'a équipé. Bouton « ♫ Leitmotiv »
  dans la boutique.
- **Emotes sans voix** : 👏 Bravo, 🤔 Je réfléchis, 🔥 En feu, 👋 Salut, dans le tiroir de
  discussion. Animées (coupées en mode réduit), validées par le serveur comme les réactions : liste
  fermée, même limite de débit, aucun texte libre.

### Régression visuelle des cosmétiques

Chaque vignette de la boutique (rendue depuis le modèle 3D) et deux scènes habillées (échecs,
Ludo) sont comparées à une image de référence suivie dans le dépôt
(`apps/web/visual/references/`). Un écart de plus de 1 % des pixels fait échouer le test ; le
rapport liste toutes les vignettes en écart, avec l'image obtenue et la différence dans
`apps/web/test-results/` (non suivi).

```bash
npm run test:visual -w @jeux/web          # comparer
npm run test:visual:update -w @jeux/web   # accepter un changement voulu, puis relire les images
```

- Uniquement en local : un Vite dédié (port 5174) sert la page de banc
  `apps/web/visual/banc.html`, hors build ; aucune requête vers un serveur distant, aucun compte.
- Rendu reproductible : Chrome installé sur la machine (`channel: 'chrome'`, aucun navigateur
  téléchargé), WebGL logiciel SwiftShader, échelle 1, animations réduites, hasard à graine fixe et
  horloge figée pour les effets de particules.
- Les références dépendent du moteur de rendu : les régénérer après une mise à jour de Chrome ou
  de Three.js si tout change d'un bloc, en vérifiant les images avant de les commiter.

## Phase 3 — G8 : paiements réels

On n'achète que des **Éclats**, par lots au contenu et au prix affichés (100, 400, 1 000). Pas de
tirage au sort, pas de Jetons à vendre, pas de conversion entre Jetons et Éclats, aucun avantage
de jeu. Le code des paiements est dans `apps/server/src/payments/`.

### Prestataire et choix techniques

- **Stripe Checkout** (page de paiement hébergée par Stripe) : aucune donnée de carte ne passe par
  le serveur ni par le navigateur de l'application. Appels REST directs (`fetch`, sans SDK) :
  création de session avec une clé d'idempotence (`Idempotency-Key`), relecture de session.
- **Prestataire isolé derrière une interface** (`PaymentProvider`) : Stripe ; un **simulateur**
  pour le développement (`PAYMENTS_PROVIDER=simulator`, interdit en production) qui émet des
  webhooks **signés au format Stripe**, traités par exactement le même code.
- **Un seul événement de fulfilment** : `checkout.session.completed` (carte uniquement, donc pas
  de paiement à notification différée). `checkout.session.expired` clôt un achat abandonné.
- **Retour de page = même chemin que le webhook** : `/achats/retour?session_id=…` demande au
  serveur de relire la session chez le prestataire, puis appelle la même fonction `fulfil`.
  Crédit **une seule fois** : transition d'état conditionnelle (`pending` → `fulfilled`) dans une
  transaction, plus un index unique sur le grand livre (`ledger_purchase_once`). Rejouer le
  webhook, recharger la page de retour ou les deux en même temps ne crédite qu'une fois.
- **Webhook** `POST /api/payments/webhook` : traité **avant** toute authentification par cookie ;
  signature HMAC-SHA256 vérifiée sur le **corps brut** (en-tête `Stripe-Signature`, tolérance
  5 minutes, comparaison en temps constant) avant toute analyse JSON. Non signé, mal signé ou
  modifié : 400, rien n'est crédité. Chaque événement n'est traité qu'une fois (`payment_events`).

### Avant de payer (refusé côté serveur, chaque refus journalisé)

| Règle                                          | Refus                                                                    |
| ---------------------------------------------- | ------------------------------------------------------------------------ |
| Âge déclaré : 18 ans au moins (compte dès 15)  | 403 `too-young`, message clair ; rappel que les Jetons restent possibles |
| Adresse e-mail vérifiée                        | 403 `email-unverified`                                                   |
| Case de consentement distincte, non pré-cochée | 409 `no-consent` ; texte versionné, enregistré (qui, quand, quel lot)    |
| Un seul paiement en attente par compte         | 409 `pending-exists` (index unique), expiré après 30 minutes             |
| 5 créations de paiement par 10 minutes         | 429 `rate-limited`                                                       |

Les tentatives refusées vont dans `payment_attempts_blocked` (compte, lot, motif, date ; aucune
donnée de carte). L'âge est vérifié sur l'année de naissance déclarée, au plus prudent (âge
minimal possible).

### Reçu, rétractation, remboursements, litiges

- **Reçu** (`/achats/:id`, et par e-mail) : numéro `R<année>-<n>`, contenu, montant TTC, vendeur,
  texte du consentement accepté (version et date) et **modèle de formulaire de rétractation**.
  Les champs de facture (numéro, HT, taux de TVA) sont des emplacements vides : aucun taux n'est
  inventé, à compléter avec un conseil.
- **Demande de remboursement** depuis « Mes achats » : état `refund_requested`, à traiter dans le
  tableau de bord Stripe.
- **`charge.refunded`** : retrait des Éclats du lot au prorata du montant remboursé (cumulatif,
  rejouable sans effet), plafonné au solde disponible ; la part déjà dépensée est notée
  `eclats_unrecovered` (les objets restent).
- **`charge.dispute.created`** : les Éclats du compte sont **gelés** (refus `frozen` à l'achat).
  **`charge.dispute.closed`** : gagné ou alerte close → dégel ; perdu → retrait comme un
  remboursement total, puis dégel. Rien n'est automatisé au-delà : la réponse au litige se fait
  dans le tableau de bord Stripe.

### Prix

Les paliers 100 / 400 / 1 000 Éclats sont une structure de travail. Les **prix en euros sont un
point ouvert** : les valeurs par défaut (1,99 €, 6,99 €, 14,99 €) sont des **prix de test**,
remplaçables par `PAYMENT_PACK_PRICES_CENTS`.

### Pages légales (brouillons)

`/mentions-legales`, `/cgv` (CGV / CGU) et `/confidentialite`, liées depuis le pied de page de
l'accueil. Ce sont des **brouillons à faire relire par un conseil**. L'identité de l'éditeur vient
de `LEGAL_PUBLISHER`, `LEGAL_ADDRESS`, `LEGAL_CONTACT_EMAIL` et `LEGAL_HOST` ; sans ces variables,
des emplacements entre crochets sont affichés.

### Tester

- **Sans compte Stripe** : `PAYMENTS_PROVIDER=simulator` dans `.env`. « Payer » mène à une page de
  paiement simulée (`/dev/paiement/…`) ; le reçu propose « Rembourser » et les trois issues de
  contestation, envoyées comme des webhooks signés.
- **Avec Stripe en mode test** (compte et clés à créer par vous ; jamais de clé `sk_live_` hors
  production, le serveur la refuse) : `PAYMENTS_PROVIDER=stripe`, `STRIPE_SECRET_KEY=sk_test_…`,
  puis `stripe listen --forward-to localhost:8080/api/payments/webhook` (Stripe CLI) et copier le
  `whsec_…` affiché dans `STRIPE_WEBHOOK_SECRET`. Carte de test : celles de la documentation Stripe.
  Remboursement et litige : depuis le tableau de bord (mode test) ou
  `stripe trigger charge.refunded` / `stripe trigger charge.dispute.created`.
- En production, créer l'endpoint dans le tableau de bord (`<adresse publique>/api/payments/webhook`)
  avec les cinq événements listés dans `.env.example`.

## Script de test manuel (≈ 15 minutes)

À faire sur bureau (Chrome, Firefox, Safari ou Edge récents) puis sur un téléphone en portrait
(ou les outils de développement en 360 × 667). Les appareils de référence pour les mesures de
performance (Android 2022 d'entrée ou milieu de gamme, iPhone récent) concernent l'étape D.

1. **Installation** : `npm install`, `npm test`, `npm run typecheck`, `npm run lint` → tout est vert.
2. **Hub** : `npm run dev`, ouvrir `/`. Deux cartes « Échecs » et « Ludo » ; mention GPL-3.0 en pied de page. Aucune erreur dans la console.
3. **Repli SPA** : recharger `/chess`, puis `/ludo`, puis une adresse inconnue (`/xyz` → « Page introuvable »). Refaire avec `npm run build && npm run preview` (port 4173).
4. **Ludo** : la carte mène à une page d'attente avec retour à l'accueil.
5. **Mat du berger** : « Commencer la partie », jouer e4, e5, Fc4, Cc6, Dh5, Cf6, D×f7. Le plateau tourne vers le joueur au trait à chaque coup. À la fin : « Échec et mat — Les Blancs gagnent », plus aucune pièce sélectionnable.
6. **Sélection** : cliquer une pièce → disques (cases libres) et anneaux (prises). Cliquer une autre de ses pièces change la sélection ; cliquer une case illégale annule.
7. **Échec** : après une mise en échec, anneau rouge sous le roi et « Échec ! » dans le bandeau ; un coup qui laisserait le roi en échec n'est pas proposé.
8. **Prise en passant** : e4, a6, e5, d5 → e5×d6 est proposé (anneau). Refaire en jouant un autre coup d'abord : il n'est plus proposé.
9. **Promotions** : position « Promotions » ci-dessus. c7 → c8 ouvre le dialogue (Dame cochée par défaut, confirmation obligatoire ; « Annuler » ne joue rien). Tester les quatre pièces (Annuler le coup entre chaque essai), puis la promotion noire f2 → f1.
10. **Pat, 50 coups, matériel insuffisant, roque interdit** : positions du tableau ci-dessus.
11. **Historique et PGN** : l'historique affiche la notation ; « Copier le PGN » puis coller le texte dans un lecteur PGN (ou vérifier qu'il est conforme) ; le test unitaire `l’export est relisible par chess.js` le garantit.
12. **Abandon** : « Abandonner » → confirmation → l'autre camp gagne.
13. **Nulle par accord** : « Proposer nulle » → refuser (la partie continue), puis accepter (partie nulle).
14. **Revoir / annuler** : « Revoir le dernier coup » rejoue l'animation ; « Annuler le coup » revient en arrière.
15. **Caméra** : pendant la partie, un glisser sur le plateau ne fait pas tourner la vue. « Bouger la vue » : glisser fait tourner (jamais sous le plateau), molette / pincement zoome, les taps ne sélectionnent plus. « Recadrer » ramène la vue et rend le tap à la sélection.
16. **Sauvegarde** : jouer deux coups, « Accueil » → confirmation → le hub propose « Reprendre la partie » → la position et le trait sont restaurés. « Nouvelle partie » demande confirmation et efface la sauvegarde.
17. **Mobile (360 px de large)** : plateau entier visible, commandes sous le plateau, aucune commande principale masquée ; un double-tap sur le plateau ne zoome pas la page.
18. **Erreur WebGL** : désactiver WebGL (Firefox : `webgl.disabled` dans `about:config`) puis ouvrir `/chess` et commencer → message « La 3D n’a pas pu démarrer » et bouton de retour, sans écran blanc.

Étape B (contre Stockfish) :

19. **Configuration** : `/chess` → « Contre l’ordinateur » → choisir sa couleur (Blancs, Noirs, Au hasard) et un des 5 niveaux → « Commencer la partie ».
20. **Réflexion** : après ton coup, le bandeau affiche « L’adversaire réfléchit… ». Pendant ce temps, cliquer une pièce ne sélectionne rien et « Annuler le coup » est grisé ; « Accueil » et « Abandonner » restent utilisables. En niveau Expert (1,5 s de réflexion), faire défiler le panneau et utiliser « Bouger la vue » : tout reste fluide.
21. **Partie complète** : jouer une partie entière en « Très facile » puis en « Débutant » ; le moteur joue toujours un coup légal. En jouant prudemment, la victoire doit être à ta portée.
22. **Noirs** : choisir les Noirs ; l’ordinateur joue le premier coup tout seul et le plateau reste orienté de ton côté.
23. **Annuler** : « Annuler le coup » retire ton dernier coup et la réponse du moteur.
24. **Reprise** : quitter en cours de partie, puis « Reprendre la partie » depuis l’accueil : la position, ta couleur et le niveau sont restaurés.
25. **WASM absent** : pendant que `npm run dev` tourne, renommer `apps/web/public/stockfish/stockfish-19-lite-single.wasm`, puis commencer ou reprendre une partie contre l’ordinateur → en moins de 2 s, « L’adversaire n’a pas pu démarrer », avec les prérequis, « Retour à l’accueil » et « Réessayer ». Remettre le fichier, puis « Réessayer » relance la partie.
26. **Arrêt du Worker** : DevTools → onglet Sources (Chrome) ou Debugger (Firefox), section Threads / Workers : un Worker `stockfish-19-lite-single.js` existe pendant la partie et disparaît après « Accueil ».

Étape C (Ludo) :

27. **Configuration** : `/ludo` → 2, 3 ou 4 joueurs ; à 2, seules Rouge et Jaune apparaissent ; à 3, pas de Bleu. Pour chaque couleur : Humain, Ordinateur normal ou facile.
28. **Partie à 2** (Rouge humain, Jaune IA) : Rouge commence. Lancer le dé (bouton ou clic sur le dé) ; sans 6, aucun pion ne sort et le tour passe ; sur un 6, les pions jouables ont un anneau blanc et sont listés dans le panneau ; un 6 donne un lancer bonus (« Lancers restants »).
29. **Dé** : le dé est lancé depuis le côté du joueur, roule et rebondit, puis s'arrête ; le résultat n'apparaît dans le panneau et l'historique qu'à l'arrêt, et il est identique à la face du dessus.
30. **IA** : Jaune joue seul ses lancers et ses choix, puis rend la main ; l'interface reste fluide.
31. **Prise et bonus** : quand un pion s'arrête sur une case non sûre occupée par un adversaire, ce dernier rentre à l'écurie et l'historique affiche « prend … » puis « Lancer bonus (prise) ».
32. **Partie à 4** (Rouge humain, 3 IA) jusqu'à un gagnant : le panneau annonce « … gagne ! ».
33. **Plusieurs humains** : avec deux couleurs humaines, le bandeau « j’ai pris l’appareil » apparaît à chaque changement de joueur humain.
34. **Reprise** : quitter en cours de partie (confirmation), puis « Reprendre la partie » sur le hub.

Étape D (animations, transitions, finitions) :

35. **Échecs** : une pièce se déplace en arc vers sa case ; une prise fait s'élever et disparaître la pièce prise (différent d'un déplacement).
36. **Ludo** : un pion avance case par case (on peut compter les sauts) ; un pion pris s'efface puis réapparaît dans son écurie.
37. **Transitions** : accueil → échecs, accueil → Ludo et retour : le plateau arrive en travelling avec un fondu et repart en s'éloignant ; pas de coupure nette.
38. **Fuites** : ouvrir `/?debug=1`, faire plusieurs allers-retours ; au retour à l'accueil, géométries et textures reviennent à la même valeur (DevTools Memory : pas de croissance continue).
39. **Réduire les animations** : activer l'option du système (Windows : Paramètres → Accessibilité → Effets visuels → Effets d'animation désactivés ; ou DevTools → Rendering → `prefers-reduced-motion: reduce`) : déplacements instantanés, transitions en simple fondu.
40. **Téléphone en portrait** : Lancer le dé, jouer un pion, Abandonner, Accueil et Bouger la vue sont atteignables au pouce sans zoomer (barre épinglée en bas).
41. **Caméra** : verrouillée par défaut ; « Bouger la vue » puis « Recadrer » ; un tap hors de ce mode sélectionne.
42. **FPS** : sur un Android 2022 d'entrée ou milieu de gamme et un iPhone récent, ouvrir le jeu avec `?debug=1` et faire avancer un pion : l'overlay doit indiquer au moins 30 FPS ; si la mesure descend sous 30, la densité passe à 1,5 (« plafonnée »).
43. **Thème** : sur l'accueil, « Thème clair » puis « Thème sombre » ; le choix est conservé après rechargement, y compris le fond des scènes 3D.

**Étape E — en ligne (deux appareils ou deux onglets ; `npm run server` + `npm run dev`, ou `docker compose up --build`) :**

44. **Salle d'échecs** : onglet A → Échecs → En ligne → Créer une salle ; noter le code. Onglet B (ou téléphone sur le même Wi-Fi) → saisir le code. La partie commence ; un coup joué en A apparaît en B.
45. **Lien direct** : ouvrir `/chess/room/CODE` dans l'onglet B : il rejoint la même salle.
46. **Salle complète** : un 3ᵉ onglet sur le même code affiche « Cette salle est complète ».
47. **Rechargement** : recharger l'onglet A en pleine partie : il retrouve son siège et la position.
48. **Coupure** : arrêter le serveur : bandeau de reconnexion ; le relancer : la salle n'existe plus, message clair et retour au choix du mode.
49. **Nulle et abandon** : proposer la nulle en A, l'accepter en B ; nouvelle salle, abandonner : l'autre est déclaré gagnant.
50. **Ludo en ligne** : créer une salle de Ludo à 3 ; deux onglets rejoignent, la 3ᵉ place est tenue par l'IA ; le dé est le même sur tous les onglets.
51. **Siège perdu** (Ludo) : fermer un onglet humain et attendre 3 minutes : son siège passe à l'IA, la partie continue.
52. **Docker** : `docker compose up --build`, puis `http://localhost:8080/health` répond et `node apps/server/scripts/smoke.mjs` réussit.

**Bonus :**

53. **Glisser-déposer** : saisir un cavalier et le lâcher sur une case légale (coup joué) puis sur une case illégale (retour à sa case).
54. **Sons** : sur l'accueil, « Son : activé » ; jouer un coup, une prise, lancer le dé ; « Son : coupé » rend le jeu silencieux, choix conservé après rechargement.
55. **Ombres** : sur bureau, pièces, pions et dé ont une ombre douce ; sur téléphone, aucune.
56. **Stockfish multi-thread** : niveau Expert, DevTools → Réseau : `stockfish-19-lite.js` est chargé (au lieu de `-lite-single`) ; dans la console, `crossOriginIsolated` vaut `true`.
57. **PWA** : `npm run build && npm run preview` ; DevTools → Application : manifeste valide, service worker actif ; passer hors ligne et recharger : l'accueil s'affiche, une partie locale ou contre Stockfish reste jouable.

**Phase 3 — G1 (comptes) : `docker compose up -d db`, `npm run server`, `npm run dev`, puis `http://localhost:5173/compte` :**

58. **Sans compte** : l'accueil propose « Se connecter » ; une partie locale, contre Stockfish et en ligne avec un code fonctionne comme avant.
59. **Inscription** : pseudo, e-mail, mot de passe (10 caractères ou plus), année de naissance. Avec une année trop récente (moins de 15 ans) : message « Il faut avoir au moins 15 ans… », aucun compte créé. Avec une année valide : l'écran « Mon compte » s'affiche, l'accueil montre le pseudo.
60. **Vérification** : `/dev/mailbox` montre « Confirme ton adresse e-mail » ; ouvrir le lien : « adresse confirmée ».
61. **Redémarrage** : arrêter puis relancer `npm run server` ; recharger : toujours connecté (session en base).
62. **Sessions** : se connecter au même compte dans un autre navigateur ; dans le premier, « Sessions ouvertes » en montre deux ; « Révoquer » l'autre : il est déconnecté à son rechargement.
63. **Lien magique et Google** : « Recevoir un lien de connexion » (lien dans `/dev/mailbox`, une seule utilisation). Google seulement avec des identifiants OAuth de développement dans `.env` : « Créer mon compte avec Google » puis « Se connecter avec Google ».
64. **Mot de passe oublié** : lien dans `/dev/mailbox`, choisir un nouveau mot de passe ; l'ancien ne marche plus, les autres sessions sont fermées.
65. **Limites** : six mauvais mots de passe d'affilée : « Trop d'essais » au sixième.
66. **Préférences** : avatar, visibilité du statut, thème, réduire les mouvements ; enregistrées après rechargement.
67. **Mes données** : « Télécharger mes données » donne un JSON lisible (pas de mot de passe ni de jeton).
68. **Suppression** : recopier son pseudo, confirmer : retour à l'accueil, « Se connecter » ; la connexion avec l'ancien e-mail échoue.

**Phase 3 — G2 (WSS, ticket, charge) :**

69. **HTTPS** : `docker compose -f docker-compose.yml -f docker-compose.tls.yml up --build` ; `https://localhost:8443` s'ouvre (après acceptation du certificat local) ; `http://localhost:8080` ne répond plus.
70. **Compte en ligne** : connecté, créer une salle d'échecs en ligne : le siège porte ton pseudo. DevTools → Réseau : `POST /api/account/ws-ticket` puis `wss://…/ws?ticket=…`.
71. **Ticket** : rejouer à la main l'adresse `wss://…/ws?ticket=…` déjà utilisée (outil WebSocket) : refus 401. Sans `ticket`, connexion invité acceptée.
72. **Deux onglets** : ouvrir le lien de la salle dans un second onglet du même navigateur : il reprend le siège, le premier affiche « ouverte dans un autre onglet… ». Le siège n'est pas dupliqué.
73. **Invité** : dans une fenêtre privée (sans compte), rejoindre la salle avec le code : il joue comme à l'étape E.
74. **Charge** : suivre « Refaire le test » de `docs/charge-g2.md` ; la sortie affiche les 4 contrôles du ticket « OK », 25/25 parties, le p95 et le taux d'erreurs.

**Phase 3 — G3 (amis) : deux comptes, A dans un navigateur et B dans un autre (ou une fenêtre privée) ; `npm run server` + `npm run dev` :**

75. **Recherche** : sur `/amis` de A, taper 2 lettres : « au moins 3 caractères » ; taper le début du pseudo de B : il apparaît ; taper l'e-mail de B : aucun résultat. Taper très vite une dizaine de recherches : « Trop de demandes ».
76. **Demande** : A clique « Demander en ami » ; chez B, l'accueil montre « 👥 Amis 1 » ; sur `/amis`, B accepte : les deux listes montrent l'autre, sans recharger.
77. **Statut** : B sur l'accueil : A le voit « En ligne » ; B lance une partie en ligne (salle complétée par un invité) : « En partie : échecs » ; B ferme son onglet : « Hors ligne ».
78. **Invisible** : B passe en « Invisible » dans Mon compte : A le voit « Hors ligne », même pendant une partie. « Tout le monde » : un compte C non-ami voit le statut de B dans sa recherche ; « Mes amis seulement » : C ne le voit plus.
79. **Refus et annulation** : C demande B, B refuse : C ne peut pas redemander (« refusé récemment »). A annule une demande à C puis redemande : « Réessaie demain ».
80. **Blocage** : A bloque B : ils ne sont plus amis ; ni A ni B ne peut redemander l'autre ; B ne trouve plus A en recherche ; aucun ne voit le statut de l'autre. A débloque B : demande de nouveau possible.
81. **Retrait** : retirer un ami (confirmation) : il disparaît des deux côtés.

**Phase 3 — G4 (parties entre amis) : comptes A, B et C amis entre eux, dans des navigateurs distincts :**

82. **Invitation en direct** : A crée une salle d'échecs en ligne et invite B (connecté, sur l'accueil) : la carte « A t'invite… » apparaît chez B ; « Rejoindre » : B entre dans la salle, la partie commence. Chez A, la file montre « B — a accepté (n° 1) ».
83. **Hors ligne** : B ferme son navigateur ; A crée une nouvelle salle et invite B ; B revient : l'accueil affiche « 🔔 Invitations à jouer » ; « Rejoindre » fonctionne. Si A a quitté sa salle entre-temps : « Cette salle n'existe plus », bouton « Effacer ».
84. **Déjà en partie** : B joue une partie ; A l'invite : B voit l'invitation sans quitter sa partie ; « Rejoindre » répond « Tu as déjà une partie en cours » ; après sa partie, « Rejoindre » marche.
85. **File des sièges** : A (échecs) invite B et C ; B accepte (place prise), puis C accepte : « Trop tard : toutes les places de cette salle sont prises ». Chez A : « B — a accepté (n° 1) », « C — trop tard ». Une fenêtre sans compte qui tape le code reçoit « Cette salle est complète ».
86. **Refus et expiration** : B refuse : A voit « a refusé », la salle reste ouverte. Une invitation sans réponse expire après 10 minutes (« sans réponse ») ; la carte, elle, disparaît après 2 minutes.
87. **Code et blocage** : un non-ami rejoint toujours avec le code. A bloque B : B n'apparaît plus dans le panneau d'invitation de A, et une invitation déjà reçue disparaît de la cloche de B.
88. **Ludo à 3 humains** : A crée une salle de Ludo (4 places, 3 humains) et invite B et C ; les deux acceptent, la partie commence avec la 4ᵉ couleur à l'IA.

**Phase 3 — G5 (historique, reprise, revisionnage) : deux comptes A et B :**

89. **Reprise après fermeture** : A et B jouent une partie d'échecs en ligne ; après quelques coups, A ferme son onglet. B voit « sa place est gardée 24 h ». A rouvre le site (même compte, autre onglet ou autre appareil) : l'accueil affiche « Une partie d'échecs en ligne t'attend — Reprendre » ; A retrouve son siège et la position.
90. **Redémarrage du serveur** : pendant une partie, arrêter puis relancer `npm run server` (ou le conteneur). Le journal affiche « 1 partie(s) en cours reprise(s) » ; A et B reprennent la partie au même coup.
91. **Historique** : finir la partie ; « 📜 Mes parties » de A et de B la montre (résultat de chacun, adversaire, date). Les filtres Échecs / Ludo trient la liste.
92. **Revoir** : « Revoir » ; parcourir avec ◀ ▶, la glissière, la liste et les flèches du clavier ; « Copier le PGN » puis le coller dans un outil d'échecs (lichess.org/paste, par exemple) : la partie est relue à l'identique.
93. **Revoir une partie de Ludo** : même chose ; les pions bougent case par case dans le bon ordre, les pions pris retournent à l'écurie.
94. **Confidentialité** : un compte C qui ouvre l'adresse `/parties/<id>` d'une partie de A et B reçoit « Partie introuvable ».

**Phase 3 — G6 (succès et monnaie) : comptes A et B :**

95. **Partie éligible** : A et B jouent une partie d'échecs en ligne d'au moins 20 demi-coups et 2 minutes, puis B abandonne. Chez A : « +40 Jetons — Succès : Premier pas, Première victoire, … » ; chez B : « +15 Jetons — Succès : Premier pas ». L'accueil et l'écran « Succès » montrent les soldes à jour.
96. **Partie trop courte** : nouvelle partie, abandon au 3ᵉ coup : « Partie trop courte : pas de gain ni de succès », chez les deux joueurs ; soldes inchangés.
97. **Contre Stockfish** : Échecs → Contre l'ordinateur → cocher « Partie arbitrée par le serveur » → Commencer. L'ordinateur joue (son coup passe par le serveur). Une victoire ou une défaite assez longue rapporte 15 ou 5 Jetons, quel que soit le niveau ; une partie locale (case décochée) ne rapporte rien.
98. **Ludo seul contre l'ordinateur** : Ludo → En ligne → « Seul contre l'ordinateur » : la partie démarre aussitôt ; à la fin, les gains « contre l'ordinateur » s'affichent.
99. **Une seule fois** : recharger, revenir sur l'écran « Succès » : aucun gain en double ; l'export « Mes données » liste chaque mouvement du grand livre.
100.  **Aucune conversion** : aucun écran ni aucune route ne permet d'échanger des Jetons contre des Éclats ou l'inverse.

**Phase 3 — G7 (cosmétiques) : compte A avec au moins 100 Jetons :**

101. **Catalogue public** : sans compte, ouvrir « 🛍 Boutique » : le catalogue s'affiche par emplacement, avec raretés, saisons et prix ; un lien invite à se connecter pour acheter.
102. **Saison passée** : filtre « Été 2026 (passée) » : « Sable d'été » est visible, marqué « Saison passée — plus en vente », sans bouton d'achat ; « Hiver 2027 (à venir) » : « Solstice » marqué « À venir ».
103. **Achat** : avec A, acheter « Bois sombre » (100 Jetons) : « acheté », solde diminué de 100 ; « Possédé » et « Équiper » apparaissent. Un objet trop cher affiche « Solde insuffisant » au clic.
104. **Équiper** : « Équiper » ; ouvrir une partie d'échecs : l'échiquier a les couleurs de l'objet. Rien d'autre ne change (règles, IA, chronologie).
105. **Refus serveur** : dans la console du navigateur, `fetch('/api/cosmetics/equip', {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({slot:'chess-set', itemId:'set-obsidienne'})})` : réponse 409 « Tu ne possèdes pas cet objet. », équipement inchangé.
106. **Ce que voient les autres** : A équipe un set ; B rejoint une partie d'échecs en ligne de A : B voit les pièces de A avec ce set, mais aucune aura ni traînée quand A joue.
107. **Banc d'essai** : `/chess?fxbench=legendary&debug=1`, partie à deux : effets en boucle ; l'overlay indique au plus « effets 2/2 » et des effets ignorés ; même chose sur `/ludo?fxbench=legendary&debug=1`. En émulation mobile, moins de particules par effet.
108. **Réduire les animations** : activer l'option (compte ou système) puis relancer le banc : aucun effet, les skins restent.

**Phase 3 — G8 (paiements, `PAYMENTS_PROVIDER=simulator`) : compte majeur M avec e-mail vérifié, compte mineur J (année de naissance = année en cours − 16) :**

109. **Mineur** : avec J, « 🛍 Boutique » : un avis rappelle la règle des 18 ans ; « Acheter » sur un lot, cocher la case, « Payer » : refus « réservés aux 18 ans et plus » dans la fenêtre ; aucun achat créé.
110. **Consentement** : avec M, « Acheter » sur 100 Éclats : la case est décochée et « Payer » grisé ; cocher la case active le bouton.
111. **Paiement** : « Payer » mène à la page simulée ; le solde d'Éclats est inchangé ; « Payer (simulé) » : retour, puis reçu `R2026-…` ; solde +100 ; un e-mail de reçu arrive dans `/dev/mailbox`.
112. **Reçu** : il contient le texte du consentement et sa date, le formulaire de rétractation et les champs de facture « à compléter ».
113. **Rejeu** : recharger plusieurs fois `/achats/retour?session_id=<même session>` : solde inchangé. Dans la console : `fetch('/api/payments/webhook', {method:'POST', body:'{}'})` : 400.
114. **Un seul en attente** : lancer un achat, revenir à la boutique sans payer, en lancer un second : « Un paiement est déjà en cours ». « Annuler » sur la page simulée libère.
115. **Contestation** : sur le reçu, « Ouvrir une contestation » : acheter un objet en Éclats est refusé (« gelés ») ; « Contestation gagnée » : l'achat redevient possible.
116. **Remboursement** : « Mes achats » → « Demander un remboursement » : état « Remboursement demandé ». Sur le reçu, « Rembourser » : état « Remboursé », Éclats du lot retirés (dans la limite du solde).
117. **Payant uniquement** : un objet « Éclats uniquement » n'a pas de bouton Jetons ; via la console, `fetch('/api/cosmetics/buy', …{itemId:'board-maitre', currency:'jetons'})` : 409.
118. **Pages légales** : pied de page de l'accueil → mentions légales, CGV / CGU, confidentialité : emplacements entre crochets si `LEGAL_*` n'est pas renseigné.

## Critères de l'étape A

| Critère                                                     | Vérification                                    |
| ----------------------------------------------------------- | ----------------------------------------------- |
| Install + dev lancent le front                              | `npm install && npm run dev`                    |
| `test` et `typecheck` passent                               | 43 tests (33 règles + 10 sélection/notation)    |
| GPL-3.0, `COPYING.txt`, notices                             | voir « Licence »                                |
| Aucun secret ni donnée personnelle                          | dépôt sans clé, sans `.env`, pseudos génériques |
| Hub Échecs / Ludo, routes `/`, `/chess`, `/ludo` sans 404   | étapes 2 à 4 du script                          |
| Pas de `ludo-core`, `apps/server`, `protocol`               | arborescence                                    |
| Jouable à 360 px                                            | étape 17                                        |
| Mat → `checkmate`, message, plus de coup                    | test unitaire + étape 5                         |
| Coups légaux seulement (échec, roque, en passant)           | tests unitaires + étapes 6 à 8, 10              |
| Promotion : 4 choix, Blancs et Noirs                        | tests unitaires + étape 9                       |
| Pat et nulles automatiques via chess.js, FEN documentées    | tests unitaires + tableau ci-dessus             |
| Historique, PGN copiable et relisible                       | test unitaire + étape 11                        |
| Abandon                                                     | test unitaire + étape 12                        |
| Tap = sélection, pas de zoom double-tap, caméra verrouillée | `touch-action: none` sur le canvas + étape 15   |

## Critères de l'étape B

| Critère                                                                                        | Vérification                                                                               |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| WASM lite-single de `stockfish@19.0.1` copié dans `public/`, bon MIME, chargé par `new Worker` | `copy-stockfish.mjs`, `curl` (dev et preview), `worker-transport.ts`                       |
| UI fluide pendant un coup moteur (Worker)                                                      | étape 20                                                                                   |
| Partie complète possible contre chaque niveau, coups toujours légaux                           | calibration (centaines de parties complètes), étapes 21–22                                 |
| Un joueur faible peut gagner en Très facile et Débutant ; réglages calibrés et figés           | tableau de calibration ci-dessus                                                           |
| Pas de second coup pendant la réflexion ; quitter toujours possible                            | étape 20, garde `humanCanPlay` dans `chess-screen.ts`                                      |
| WASM retiré → erreur compréhensible, retour au hub, pas d'écran blanc                          | étape 25 (vérifié dans le navigateur)                                                      |
| Quitter arrête le Worker, plus de messages UCI ensuite                                         | étape 26 ; tests `UciEngine` ; vérifié dans le navigateur (`terminate()`, 0 message après) |
| README : GPL-3.0, `COPYING.txt`, variante, version, source, options UCI                        | sections « Stockfish » et « Licence »                                                      |
| Tests                                                                                          | 62 tests : 38 `chess-core`, 24 web (client UCI, IA, store, sélection)                      |

## Critères de l'étape C

| Critère                                                                                                                                                     | Vérification                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Tests des index : départs, étoiles, entrées, 50 pas, cases sûres                                                                                            | `packages/ludo-core/src/board.test.ts`                                               |
| Tests de règles : sortie sur 6, 3ᵉ six, prise et bonus, 6 qui prend, compte exact, prises (empilées, case sûre), pas de barrière, tour passé, Rouge premier | `packages/ludo-core/src/rules.test.ts`                                               |
| `events[]` avec `seq`, pas de phase « animating »                                                                                                           | `rules.test.ts` (« expose events[] numérotés… »)                                     |
| Parties 2 joueurs (humain contre IA) et 4 joueurs (1 humain + 3 IA) jusqu'à un gagnant                                                                      | `ai.test.ts` (parties simulées) + parties jouées dans le navigateur, étapes 28 et 32 |
| À 3 joueurs, la 4ᵉ couleur n'apparaît pas                                                                                                                   | `rules.test.ts`, `ai.test.ts`, étape 27                                              |
| Le dé affiché est la valeur appliquée                                                                                                                       | la vue anime vers la valeur de l'état, puis se recale dessus ; étape 29              |
| L'IA (normale) joue seule sans bloquer l'UI                                                                                                                 | étape 30                                                                             |
| Tests                                                                                                                                                       | 126 tests : 38 `chess-core`, 57 `ludo-core`, 31 web                                  |

## Critères de l'étape D

| Critère                                                                  | Vérification                                                           |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| Pièce d'échecs visiblement déplacée ; prise animée différemment          | étape 35                                                               |
| Pion de Ludo case par case, en suivant `events[]`                        | `walk()` dans `ludo/view3d.ts` ; étape 36                              |
| Transitions hub ↔ échecs ↔ Ludo sans coupure, sans fuite                 | étapes 37–38 ; allers-retours mesurés (voir « Étape D »)               |
| `prefers-reduced-motion` raccourcit ou supprime les déplacements         | étape 39                                                               |
| Actions essentielles au pouce en portrait                                | barre épinglée ; mesuré à 360 × 667 ; étape 40                         |
| Caméra verrouillée, « Bouger la vue », recadrage                         | étape 41                                                               |
| 30 FPS sur les appareils de référence, densité plafonnée à 1,5 si besoin | étape 42 — **à mesurer sur les appareils réels** (non disponibles ici) |
| Thème sombre / clair                                                     | étape 43                                                               |

## Critères de l'étape E

| Critère                                                            | Vérification                                                                   |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| Serveur WebSocket, autorité sur les coups (chess-core / ludo-core) | `apps/server/src/server.test.ts` ; étape 44 ; coup illégal refusé (smoke test) |
| Salle par code, lien direct, salle complète                        | étapes 44–46                                                                   |
| Reconnexion : même siège, grâce de 3 min, puis annulation / IA     | tests serveur ; étapes 47, 51                                                  |
| Inactivité au trait (avertissement, puis abandon / IA)             | tests serveur                                                                  |
| Origine vérifiée, messages bornés et validés, limites de débit     | tests serveur et protocole ; smoke test (origine étrangère rejetée)            |
| docker-compose fonctionnel, `/health`                              | étape 52                                                                       |
| Aucun secret, `.env.example` sans valeur réelle, pas de TLS public | `.env.example`, Dockerfile                                                     |
| Bonus : glisser-déposer, ombres, sons, Stockfish multi-thread, PWA | étapes 53–57                                                                   |
| Tests                                                              | 161 tests : 39 `chess-core`, 61 `ludo-core`, 8 `protocol`, 18 serveur, 35 web  |

## Critères de G1 (phase 3)

| Critère                                                                                           | Vérification                                                                                                |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| PostgreSQL requis ; inscription et sessions survivent à un redémarrage                            | test « sessions en base… redémarrage » ; démarrage refusé sans `DATABASE_URL` ; étape 61                    |
| `better-auth` épinglé en 1.7.29 ; mot de passe jamais en clair                                    | `apps/server/package.json` ; tests Argon2id et « mot de passe haché »                                       |
| Inscription, connexion, déconnexion, reset, lien magique                                          | tests d'intégration ; étapes 59–64                                                                          |
| OAuth Google                                                                                      | codé et documenté ; **non vérifié ici** (identifiants requis), étape 63                                     |
| Déclaration d'âge exigée ; moins de 15 ans refusé                                                 | tests unitaires et d'intégration ; étape 59                                                                 |
| Révocation d'une session en base ; plus d'API authentifiée ensuite                                | test « révocation d'une session » ; étape 62                                                                |
| Export JSON ; suppression : plus de connexion, profil anonymisé, « Joueur retiré », achats prévus | tests « export JSON » et « suppression : anonymisation » ; étapes 67–68                                     |
| On joue encore en invité (local et code de salle)                                                 | smoke test WebSocket ; étape 58                                                                             |
| Abus de connexion / reset limités                                                                 | tests « une rafale… est limitée (429) » ; étape 65                                                          |
| Aucun secret dans git ; `.env.example` sans valeur réelle ; notice MIT de Better Auth             | `.gitignore`, `.env.example`, `licenses/`                                                                   |
| Tests                                                                                             | 183 tests : 39 `chess-core`, 61 `ludo-core`, 8 `protocol`, 40 serveur (dont 15 sur PostgreSQL réel), 35 web |

Les tests d'intégration des comptes créent une base temporaire `jeux_test_…` sur le PostgreSQL de
`DATABASE_URL` (lu dans `.env`), puis la suppriment. Sans PostgreSQL joignable, ils sont ignorés et
le signalent.

## Critères de G2 (phase 3)

| Critère                                                                                          | Vérification                                                                                                 |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Client distant en WSS (TLS) avec ticket à usage unique (~30 s) émis par l'API HTTP               | test de charge par Caddy (`wss://`) ; tests « ticket WebSocket » ; étapes 69–70                              |
| Ticket expiré, réutilisé ou absent : refusé                                                      | tests sur PostgreSQL (expiré, réutilisé, inconnu) ; contrôles 401 du test de charge ; étape 71               |
| Test de charge exécuté et rapporté : 100 clients authentifiés, 25 parties, p95 et taux d'erreurs | [`docs/charge-g2.md`](docs/charge-g2.md) (p95 46 ms, 0 %) ; statut d'amis et ledger en G3 / G6 comme convenu |
| Un seul processus Node et un PostgreSQL ; aucun cluster dans le code                             | `docker-compose.yml` ; note « pour plus tard » seulement                                                     |
| Ports du protocole v2 conservés ; invités inchangés                                              | `/ws` et `/health` inchangés ; smoke test ; étape 73                                                         |
| Tests                                                                                            | 195 tests : 39 `chess-core`, 61 `ludo-core`, 8 `protocol`, 52 serveur (dont 18 sur PostgreSQL réel), 35 web  |

## Critères de G3 (phase 3)

| Critère                                                                                       | Vérification                                                                                                |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Recherche par pseudo : refus sous 3 caractères ; rafale rejetée ; pas de recherche par e-mail | tests « recherche… » et « routes HTTP » ; étape 75                                                          |
| Demande, acceptation, refus, retrait, blocage : cas nominaux                                  | tests « demande, acceptation, retrait », « refus », « annulation » ; étapes 76, 79, 81                      |
| Blocage dans les deux sens : pas de demande, pas de statut, plus de recherche                 | test « blocage dans les deux sens » ; étape 80 (invitations : G4)                                           |
| Statut selon la confidentialité ; invisible = hors ligne même en partie                       | tests « statut… », « diffusion en temps réel » ; étapes 77–78 ; vérifié dans le navigateur                  |
| Limites anti-spam                                                                             | tests « limites », « refus… 7 jours », « délai de 24 h » ; tableau ci-dessus                                |
| Test de charge avec la diffusion du statut d'amis                                             | [`docs/charge-g2.md`](docs/charge-g2.md), section « Relance en G3 »                                         |
| Tests                                                                                         | 207 tests : 39 `chess-core`, 61 `ludo-core`, 8 `protocol`, 64 serveur (dont 29 sur PostgreSQL réel), 35 web |

## Critères de G4 (phase 3)

| Critère                                                                                   | Vérification                                                                                                |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Invitation à un ami en ligne : notification, acceptation, entrée en salle, partie jouable | test « ami connecté… partie jouable » ; vérifié dans le navigateur (carte, Rejoindre, partie) ; étape 82    |
| Ami hors ligne : visible à sa reconnexion ; message clair si la salle a expiré            | tests « ami hors ligne… », « salle expirée ou disparue » ; étape 83                                         |
| Ami déjà en partie : pas d'éjection ; il traite l'invitation ensuite                      | test « ami déjà en partie… » ; étape 84                                                                     |
| Trop-plein : premier accepté servi, suivant refusé avec un message ; aucun double siège   | test « trop de places demandées… » ; étape 85                                                               |
| Un non-ami rejoint encore avec le code de la v2                                           | test « refus : … le code marche encore » ; étape 87                                                         |
| Blocage : pas d'invitation dans les deux sens                                             | test « pas d'invitation vers un non-ami ni entre joueurs bloqués » ; étape 87                               |
| Refus, expiration : hôte informé, salle conservée                                         | tests « refus… », « place réservée non utilisée… » ; étape 86                                               |
| Tests                                                                                     | 216 tests : 39 `chess-core`, 61 `ludo-core`, 8 `protocol`, 73 serveur (dont 38 sur PostgreSQL réel), 35 web |

## Critères de G5 (phase 3)

| Critère                                                                                 | Vérification                                                                                                                                                         |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Une partie en ligne figée au milieu se reprend après fermeture d'onglet, avec le compte | tests « compte déconnecté… reprise » et « partie figée… redémarrage du serveur » ; vérifié dans le navigateur (fermeture, redémarrage, « Reprendre ») ; étapes 89–90 |
| Une partie terminée se revoit coup par coup ; PGN relisible par chess.js                | test « historique… » (mat du berger relu par chess.js) ; vérifié dans le navigateur ; étapes 91–92                                                                   |
| Ludo : revisionnage fidèle (events[])                                                   | tests `tokensAfter` (chaque étape = état réel) et « Ludo : tous les événements sont gardés » ; étape 93                                                              |
| La partie apparaît chez chaque compte concerné ; visible d'eux seuls                    | test « historique… » (gagnant et perdant ; 404 pour un tiers) ; étape 94                                                                                             |
| Pas de régression de charge                                                             | [`docs/charge-g2.md`](docs/charge-g2.md), « Relance en G5 » (p95 40,5 ms, 0 %)                                                                                       |
| Tests                                                                                   | 225 tests : 39 `chess-core`, 65 `ludo-core`, 8 `protocol`, 78 serveur (dont 41 sur PostgreSQL réel), 35 web                                                          |

## Critères de G6 (phase 3)

| Critère                                                                                                                | Vérification                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gain ou succès refusé si la partie n'est pas arbitrée, déjà payée, ou sous le seuil (coups ou minutes), des deux côtés | tests « partie trop courte ou interrompue », « une partie ne paie qu'une fois », règles d'éligibilité ; vérifié dans le navigateur ; étapes 96, 99 |
| Une PGN client, même légale, ne déclenche aucun gain                                                                   | test « aucune route ne crédite » (aucune route d'écriture) ; parties locales jamais envoyées                                                       |
| Gain contre Stockfish et contre l'IA Ludo inférieur au gain humain, indépendant du niveau                              | tests de règles (5 niveaux, même gain) et « contre Stockfish… » sur PostgreSQL ; étapes 97–98                                                      |
| Succès calculés côté serveur, une fois, récompense plafonnée                                                           | tests « partie entre humains… », « séries et compteurs » ; catalogue (20–200 Jetons, ≤ 20 Éclats)                                                  |
| Anti-farm : plafond quotidien, gains dégressifs                                                                        | tests `applyDailyLimits` et « plafond quotidien » (600 Jetons)                                                                                     |
| Aucune conversion entre Jetons et Éclats                                                                               | aucune route ni écran ; étape 100                                                                                                                  |
| Test de charge complet (ledger compris)                                                                                | [`docs/charge-g2.md`](docs/charge-g2.md), « Relance en G6 » : 150 écritures, p95 43,6 ms, 0 %                                                      |
| Tests                                                                                                                  | 244 tests : 39 `chess-core`, 65 `ludo-core`, 8 `protocol`, 97 serveur (dont 49 sur PostgreSQL réel), 35 web                                        |

## Critères de G7 (phase 3)

| Critère                                                    | Vérification                                                                                                                                                |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Le serveur refuse d'équiper un objet non possédé           | test « équiper : refus si non possédé » (PostgreSQL) ; vérifié dans le navigateur (409) ; étape 105                                                         |
| Catalogue de la saison passée visible                      | test « saison passée : visible au catalogue, mais plus en vente » ; étape 102                                                                               |
| Aura de prise affichée, règles inchangées                  | test « même partie avec les skins de base et avec des légendaires : même résultat » ; aura déclenchée seulement par mes prises ; étape 107                  |
| Finisher dans la durée v2                                  | test catalogue (≤ 700 ms) ; plafond `FX_MAX_MS` dans `scene/effects.ts` (test) ; rien n'attend le finisher                                                  |
| 30 FPS avec des légendaires partout, LOD et plafond actifs | banc `?fxbench=legendary&debug=1` : 144 FPS, pic 2 effets, effets en trop ignorés ; mobile : 14 particules par effet au lieu de 36 ; tests `particleBudget` |
| Choix de ce que voient les adversaires documenté           | section « Ce que voient les autres » ; seuls set et pions transmis dans l'état de la salle                                                                  |
| Pas d'argent réel, pas de tirage, pas d'avantage           | Jetons et Éclats gagnés uniquement ; prix affichés ; aucune route de conversion                                                                             |
| Tests                                                      | 258 tests : 39 `chess-core`, 65 `ludo-core`, 8 `protocol`, 108 serveur (dont 55 sur PostgreSQL réel), 38 web                                                |

## Critères de G8 (phase 3)

| Critère                                                         | Vérification                                                                                                                   |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 15–17 ans : paiement refusé côté serveur, message, journalisé   | test « 15–17 ans : refus côté serveur… » (PostgreSQL) ; vérifié dans le navigateur (403, message dans la fenêtre) ; étape 109  |
| Pas de paiement sans case cochée journalisée ; formulaire joint | tests « e-mail non vérifié, ou case… », « consentement journalisé… », reçu avec formulaire ; étapes 110, 112                   |
| Crédit seulement après confirmation ; webhook non signé rejeté  | test « crédit seulement après confirmation ; webhook non signé ou faux… » ; route HTTP : 400 sans signature ; étapes 111, 113  |
| Rejeu du webhook et du retour : un seul crédit                  | test « rejouer le webhook et le retour de page… » (dont retour et webhook simultanés) ; vérifié dans le navigateur ; étape 113 |
| Payant uniquement : Jetons refusés ; standard en Jetons         | test « objet payant uniquement… » ; étape 117                                                                                  |
| Aucun avantage de jeu, aucune boîte à probabilité               | lots = Éclats seulement, contenu et prix affichés ; test « lots : Éclats seulement… »                                          |
| Webhook sans cookie, signature sur le corps brut                | traité avant l'authentification (`index.ts`) ; test « route HTTP du webhook… » (corps ré-encodé = 400) ; tests de signature    |
| Remboursement suivi ; litige branché et documenté               | tests remboursement (demande, total, partiel cumulatif, Éclats déjà dépensés) et litige (gel, gagné, perdu) ; étapes 115, 116  |
| Tests                                                           | 281 tests : 39 `chess-core`, 65 `ludo-core`, 8 `protocol`, 131 serveur (dont 68 sur PostgreSQL réel), 38 web                   |

## Licence

Ce projet est distribué sous **GNU General Public License v3.0** (`GPL-3.0-only`). Le texte
complet est dans [`COPYING.txt`](COPYING.txt). Le code source correspondant de l'application est
ce dépôt.

Bibliothèques tierces distribuées avec le build, dont les notices d'origine sont conservées
(copiées dans `dist/licenses/` à chaque build ; celle de Stockfish dans `dist/stockfish/COPYING.txt`) :

| Bibliothèque | Version | Licence      |
| ------------ | ------- | ------------ |
| chess.js     | 1.4.0   | BSD-2-Clause |
| three        | 0.187.0 | MIT          |
| stockfish    | 19.0.1  | GPL-3.0      |

Le serveur et le protocole utilisent aussi `ws` (MIT) et `zod` (MIT) ; les comptes, Better Auth
(MIT, notice dans [`licenses/`](licenses/better-auth.LICENSE.md)), `pg` (MIT) et
`@node-rs/argon2` (MIT). La liste complète des paquets embarqués dans le serveur et leurs notices
est produite à chaque build dans `apps/server/dist/licenses/` (toutes MIT, ISC ou BSD-2-Clause).

Ces licences sont compatibles avec un dépôt GPL-3.0. Aucun asset tiers (modèle, texture, son,
icône) n'est inclus : pièces, plateaux, sons et icônes sont générés par le code.

### Stockfish

Le moteur est **stockfish.js 19.0.1** (port WebAssembly de Stockfish 19, GPL-3.0), variante
`stockfish-19-lite-single`, et `stockfish-19-lite` (multi-thread) pour le niveau Expert sur une
page isolée (voir « Bonus »). Code source correspondant :
https://github.com/nmrugg/stockfish.js/tree/v19.0.1 (et celui de Stockfish lui-même :
https://github.com/official-stockfish/Stockfish). C'est cette licence GPL-3.0 qui impose celle
du dépôt ; le code de l'application est ce dépôt, sous la même licence.

Le moteur complet multi-thread (≈ 94 Mo) n'est pas utilisé : trop lourd pour le budget de
chargement.

## Hors périmètre

Paiements, publicité, réseaux sociaux (comptes, serveur public et amis arrivent avec la phase 3) ; variantes d'échecs et de Ludo
non décrites ; chat vocal, tournois, classement persistant, matchmaking ; moteur physique ;
backend lourd. Ces sujets relèvent de la phase 3 (cahier des charges
distinct), qui ne commence qu'après la validation de l'étape E.

## MVP, phase 2 et phase 3

- **MVP** : A (fondations + échecs hotseat) → B (Stockfish) → C (Ludo local) → D (animations, transitions, polish responsive). Chaque étape attend la validation du relecteur.
- **Phase 2** : E (multijoueur WebSocket en LAN, docker-compose) → F (reprise formalisée, accessibilité, performance, PWA optionnelle).
- **Phase 3** (cahier des charges distinct) : G1 (comptes, PostgreSQL) → G2 (serveur public WSS, ticket, test de charge) → G3 (amis) → G4 (parties entre amis) → G5 (historique, reprise) → G6 (succès, monnaie gagnée) → G7 (cosmétiques) → G8 (paiements réels). Même règle : validation du relecteur à chaque sous-étape.

## Exploitation Railway

Voir le [guide des contrôles de disponibilité, des sauvegardes et de la restauration](deploy/operations.md).

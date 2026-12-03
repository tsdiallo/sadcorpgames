# Refonte du front : plan en lots

Étape 0 : état des lieux et plan. Rien n'est codé tant que le plan n'est pas validé. Ensuite, un seul lot à la fois, avec une validation entre chaque lot.

Maquette statique : [maquette.html](maquette.html). Captures : `captures-refonte/` (dossier non suivi par git).

## 0. Ce qui est déjà appliqué (branche `mobile-minimal`)

Ces 9 commits sont au-dessus de `main` (64beae8). Ils sont **déployés sur Railway**, mais pas fusionnés dans `main` et pas poussés sur GitHub.

| Commit  | Contenu                                                                                                                     | Utile pour                             |
| ------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| 37450a5 | Le service worker ne met plus en cache `/api/` (cache `jeux3d-v2`)                                                          | —                                      |
| c0d66e9 | La case touchée vient de l'état logique du jeu (e2/e1 correct au toucher)                                                   | —                                      |
| 9b3b66e | Caméra : 1 doigt = toucher, 2 doigts = zoom et rotation, bouton « Recentrer », densité de pixels plafonnée à 1,5 sur mobile | Lot 2 (le bouton passe dans le tiroir) |
| 6bf2d57 | `ui/game-layout.ts` : plateau plein cadre, au plus 3 actions, panneau « Menu » repliable                                    | Lot 2 le remplace                      |
| ac31f85 | Accueil minimal : titre, deux cartes, menu ☰                                                                               | Lot 3 l'habille                        |
| 9d2840a | Réglages des échecs réduits à mode, couleur et niveau ; case « arbitrée » désactivée sans compte                            | —                                      |
| 064ec4e | Plateau grisé et touchers ignorés pendant « Chargement de l'adversaire… », **contre l'IA locale seulement**                 | Lot 1 le complète                      |
| f449233 | Pas d'appel à `/api/cosmetics` sans session                                                                                 | —                                      |
| 9fc1e33 | Revisionnage du Ludo : noms de couleurs tirés de la source unique                                                           | —                                      |

Déjà présent avant ce travail, et repris tel quel :

- **PWA :** `manifest.webmanifest` existe déjà (`display: standalone`). Il manque les balises Apple dans `index.html`.
- **Sons :** `ui/sound.ts` produit les effets en Web Audio (aucun fichier). La musique de fond n'existe pas.
- **Thèmes :** clair et sombre par variables CSS (`ui/theme.ts`, `styles/main.css`).
- **Monnaie et succès :** grand livre et succès (migration `007_rewards`). L'idempotence passe par des index uniques, l'anti-farm par un plafond quotidien et des gains dégressifs (`rewards/rules.ts`).
- **Profil et amis :** amis (`004_friends`), avatar (`user.avatar`), visibilité de présence (`statusVisibility`), cosmétique « cadre » (emplacement `frame` du catalogue).
- **Mesure des fps :** `?debug=1` affiche les fps et la densité de pixels. C'est l'outil pour la mesure sur ton téléphone.

## Règles communes à tous les lots

- **Git :** une branche par lot, tirée de `mobile-minimal` (ou de `main` une fois `mobile-minimal` fusionnée), et de petits commits.
- **Contenu :** aucune donnée personnelle ni aucun secret. GPL-3.0 inchangée. Aucun framework CSS ou UI.
- **Jeu :** règles des jeux, arbitrage serveur, grand livre et boutique inchangés. Tout achat reste cosmétique.
- **Vérification :**
  - tests Vitest ;
  - captures avant/après en 390×844 et en bureau 1440×900 ;
  - fps mesurés **sur ton téléphone** avec `?debug=1`, plancher 30 fps : je fournis l'adresse réseau local et le protocole, tu lis le chiffre.
- **Rien sans ton accord :** ni déploiement Railway ni migration en production. Attention : les migrations s'appliquent **au démarrage du serveur** (`db/migrate.ts`). Déployer le lot 5, c'est donc migrer la production, et je te le redemanderai explicitement, sauvegarde de la base comprise.

---

## Lot 1 — Corrections

- **Branche :** `refonte-1-corrections`.
- **Dépendances :** aucune.
- **Migration :** aucune.
- **Serveur :** un champ ajouté à une réponse existante (voir le succès « ? »).

### Plateau grisé pendant « Chargement de l'adversaire… »

- **Fichier :** `chess/chess-screen.ts`.
- **Constat :** c'est déjà fait contre l'IA locale. En **partie arbitrée** (Stockfish tourne dans le navigateur, le serveur valide), rien n'attend le moteur : on peut toucher le plateau avant qu'il soit prêt.
- **Correction :**
  - `humanCanPlay` et la classe `is-waiting` attendent aussi le moteur de la partie arbitrée ;
  - la pastille affiche « Chargement de l'adversaire… » ;
  - une seule fonction pure `opponentReady(...)`, testée.

### Partie arbitrée affichée comme « en ligne / Salle … »

- **Fichiers :** `chess/chess-screen.ts`, `ludo/ludo-screen.ts`.
- **Échecs :**
  - quand `online.aiOpponent` existe, le titre devient « Échecs — contre l'IA » ;
  - le sous-titre devient « Niveau X · partie arbitrée · Tu joues les Blancs », sans code de salle ;
  - le bouton « Proposer nulle » est retiré.
- **Ludo :** même logique quand le seul humain joue contre l'IA du serveur.
- **Inchangé :** le bandeau réseau (connexion perdue ou rétablie) reste.

### Succès « ? » pour les crédits admin

- **Fichiers :**
  - `rewards/service.ts`, côté serveur : `recent[]` renvoie en plus le champ `origin`, qui existe déjà en base ;
  - `account/achievements-screen.ts`.
- **Constat :** l'écran affiche « succès « ? » » pour tout ce qui n'est pas une partie. Sont touchés les crédits admin, mais aussi les achats en boutique et les remboursements.
- **Correction :** un libellé par origine :
  - « Partie » ;
  - « Succès « … » » ;
  - « Crédit admin » ;
  - « Achat en boutique » ;
  - « Achat d'Éclats » ;
  - « Remboursement ».
- **Tests :** de la table des libellés et de la réponse du serveur.

### Onglets Admin « Achats » et « Journal » vides

- **Fichier :** `admin/admin-screen.ts`.
- **Constat :** pendant le chargement, la liste est vide. « Journal » n'a aucun état vide.
- **Correction :** trois états clairs dans chaque onglet :
  - « Chargement… » ;
  - vide : « Aucun achat pour l'instant. » et « Aucune action journalisée pour l'instant. » ;
  - erreur, avec un bouton « Réessayer ».

### Texte « même réseau Wi-Fi »

- **Fichiers :**
  - `net/lobby.ts:181` : « Donne ce code… (même réseau Wi-Fi ou local) » ;
  - `ludo/ludo-screen.ts:380` : « … sur le même réseau … npm run server » ;
  - `ludo/ludo-screen.ts:484` : « En ligne (réseau local) ».
- **Correction :** « Partage le lien de la partie » (bouton « Copier le lien » mis en avant, code en second) et « En ligne ». La mention de `npm run server` sort de l'interface ; elle est déjà dans le README.

### Lettres des couleurs du Ludo (V/B)

- **Constat :** dans le code, une seule source (`COLOR_LETTERS` : R, V, J, B) alimente le plateau, les pions, la légende et les sièges. Je n'ai pas trouvé deux lettres différentes. Le texte d'aide (« À 2 joueurs : Rouge contre Jaune… sans Bleu ») ne donne aucune lettre, alors que les écuries absentes affichent quand même V et B en gris.
- **Ce que je propose :**
  - le texte d'aide cite les lettres : « Rouge (R) contre Jaune (J) ; à 3, sans Bleu (B) » ;
  - les écuries absentes perdent leur lettre ;
  - un test vérifie que chaque lettre citée dans l'aide est celle de `COLOR_LETTERS`.
- **Si tu as vu autre chose :** une capture me suffit.

**Captures :** échecs en partie arbitrée, onglets Admin vides, salle d'attente, réglages du Ludo, en 390×844 et en bureau.

---

## Lot 2 — Plein écran et zéro pollution en partie

- **Branche :** `refonte-2-plein-ecran`.
- **Dépendances :** aucune.
- **Migration :** aucune.

### Disposition

- **Fichier :** `ui/game-layout.ts`, réécrit.
- Le plateau occupe tout l'écran (`100dvh`, zones sûres). Il ne reste à l'écran que :
  - une **pastille d'état** flottante en haut à gauche : « À toi », « L'IA réfléchit… », et l'horloge le jour où elle existe ;
  - un **bouton ☰** en haut à droite.
- La barre d'actions disparaît.
- **Tiroir** (`ui/drawer.ts`, nouveau) : `<dialog>` modal, fermé par défaut à toutes les tailles. Il se présente en feuille du bas en portrait et en panneau latéral en paysage ou sur bureau.
- **Contenu du tiroir :**
  - historique et PGN ;
  - options ;
  - Recentrer ;
  - Plein écran ;
  - Annuler le coup ;
  - Abandonner ;
  - journal et compteurs du Ludo ;
  - Accueil.
- **Accessibilité :** fermeture par Échap ou par un toucher hors du tiroir, focus piégé puis rendu au bouton ☰.

### Plein écran

- **Fichier :** `ui/fullscreen.ts`, nouveau.
- Bouton « Plein écran » : `document.documentElement.requestFullscreen()`, sur un geste seulement, jamais automatiquement.
- Le bouton est masqué si l'API manque (iPhone).
- **Sur iPhone :** une ligne d'aide unique dans le tiroir, « Partager → Sur l'écran d'accueil », pour l'appli en mode autonome.
- **`index.html` :** ajouter `apple-mobile-web-app-capable`, `apple-mobile-web-app-status-bar-style` (`black-translucent`) et `apple-touch-icon`. Le manifeste a déjà `display: standalone`.

### Ludo

- **Le dé :**
  - il passe en surimpression discrète, un bouton rond de 56 px, près de l'écurie du joueur actif ;
  - sa position vient de la projection 3D→écran du centre de l'écurie : `BoardStage.project()`, recalculée quand la caméra bouge ;
  - toucher le dé le lance ; c'est un vrai bouton, utilisable au clavier.
- **Le tour :**
  - un halo de couleur (anneau lumineux) sur l'écurie du joueur actif, dans `ludo/view3d.ts` ;
  - l'annonce courte « Au tour de Vert » dans la zone `aria-live`, qui existe déjà.
- **Option « Animations rapides »** (réglages du Ludo, mémorisée) :
  - les durées des déplacements et les délais de l'IA (`AI_ROLL_DELAY`, `AI_CHOOSE_DELAY`, pas de 300 ms) passent par un facteur ;
  - une fonction pure `aiTurnBudget(events, fast)` est testée : un tour d'IA prend moins de 2 s, même avec 6 + 6 + prise.

### Échecs

- **Fichier :** `chess/view3d.ts`.
- **Aujourd'hui :** le dernier coup est un aplat coloré, l'échec un anneau rouge.
- **Dernier coup :**
  - une lumière douce sur les deux cases (matériau émissif, plus un `SpotLight` à cône serré sur la case d'arrivée) ;
  - un **contour** de case (cadre fin) pour qui distingue mal les couleurs.
- **Échec :** halo rouge pulsé sur le roi (fixe si « Réduire les mouvements » est actif), avec un contour double.

**Tests :**

- tiroir : ouverture, fermeture, retour du focus ;
- budget de temps de l'IA du Ludo ;
- choix de l'écurie active ;
- fps sur ton téléphone pendant un tour d'IA rapide.

---

## Lot 3 — Direction artistique « verre liquide »

- **Branche :** `refonte-3-direction-artistique`.
- **Dépendances :** aucune.
- **Migration :** aucune.
- **Fichiers :**
  - `styles/main.css`, réorganisé en jetons de design ;
  - `ui/theme.ts`, pour la détection des appareils faibles ;
  - fond des scènes 3D accordé au nouveau fond (`scene/renderer.ts`).

### Fond

- Sombre et profond (#0b0e14 → #141a26), avec deux halos très diffus d'accent et de bleu nuit.
- **Sur l'accueil :** animation très lente, un cycle de 60 s (`@property` + `background-position`).
- **En partie :** fond figé.
- **« Réduire les mouvements » :** fond figé partout.

### Verre dépoli

- **Classe `.glass` :**
  - `backdrop-filter: blur(18px) saturate(140%)` ;
  - fond blanc à 6 % ;
  - bord intérieur d'1 px blanc à 14 % ;
  - coins de 20 px.
- **Où :** menus, tiroir hors partie, écrans hors partie (accueil, réglages, compte, boutique).
- **En partie, au-dessus du canvas :** `.glass-solid`, semi-opaque (fond à 95 %) **sans flou, toujours**. Basculer le flou au début et à la fin des animations ferait des à-coups. Le plus sûr pour les fps est de ne jamais flouter au-dessus du plateau.
- **Repli sans flou** (`html.no-blur`) dans trois cas :
  - `@supports not (backdrop-filter: blur(1px))` ;
  - appareil faible (`deviceMemory ≤ 4` ou `hardwareConcurrency ≤ 4`) ;
  - le moteur 3D s'est déjà mis en mode dégradé.

### Palette

| Rôle             | Sombre                       | Clair                           |
| ---------------- | ---------------------------- | ------------------------------- |
| Neutre (texte)   | #e8ecf4 / secondaire #a4adbf | #151922 / secondaire #4c5566    |
| Accent : or doux | #e3c27e                      | #8a5a00 (texte), #e3c27e (fond) |
| Succès           | #7fd8a4                      | #1d7a3e                         |
| Fond             | #0b0e14                      | #eef0f5                         |

- Le rouge d'erreur reste réservé aux messages d'erreur.
- Je recommande l'**or doux** plutôt que le bleu nuit. Il tranche sur le fond sombre, rappelle les Jetons et reste lisible en thème clair. La maquette le montre.

### Police

- Je recommande la **pile `system-ui`** : 0 Ko à télécharger, aucune licence à suivre.
- Deux graisses : 400 et 600.
- **Si tu préfères Inter :** les fichiers `woff2` vont dans `apps/web/public/fonts/` (environ 2 × 100 Ko, sous-ensemble latin) et la licence OFL dans `licenses/`.
- Pas de SF Pro.

### Micro-animations

- 150 à 250 ms, ressort léger : `cubic-bezier(.34, 1.3, .64, 1)`.
- Sur les boutons (appui), l'ouverture du tiroir et l'apparition de la pastille.
- Coupées si « Réduire les mouvements » est actif.

### Contraste

- Script testé `apps/web/scripts/contrast.ts` (Vitest). Pour chaque jeton de texte, il calcule le contraste sur la **pire composition** : le verre posé sur l'arrêt le plus clair du dégradé, avec le halo.
- Le test échoue sous 4,5:1 (3:1 pour le grand texte).

**Captures :** les 3 écrans × 2 thèmes × mobile et bureau, plus une capture avec `no-blur` forcé.

---

## Lot 4 — Musique de fond

- **Branche :** `refonte-4-musique`.
- **Migration :** aucune.

**À trancher avant de coder : deux options.**

|                  | A. Musique générative (Web Audio)                                     | B. Pistes générées par IA                                                                                                                                                                                                                          |
| ---------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fichiers         | Aucun (synthèse en direct)                                            | 3 pistes en Opus (`.webm`) + AAC (`.m4a`) pour l'ancien Safari, environ 96 kb/s, soit 0,7 Mo/min                                                                                                                                                   |
| Licence          | Aucune question : le code est sous GPL-3.0                            | Preuve obligatoire : outil, offre payante, date, lien vers les conditions d'usage commercial, dans `docs/musique/PROVENANCE.md`. En général, les offres gratuites de ces outils n'autorisent pas l'usage commercial : à vérifier le jour du choix. |
| Qui fait quoi    | Je code les 3 ambiances                                               | **Toi** : compte et abonnement à l'outil, génération des pistes (je ne peux pas créer de compte ni payer). Moi : conversion, intégration, fondus.                                                                                                  |
| Rendu            | Nappes et arpèges doux, sobres, jamais identiques ; moins « produit » | Plus riche et plus « produit », mais une boucle peut lasser                                                                                                                                                                                        |
| Coût             | Un peu de calcul (6 à 10 oscillateurs), à mesurer sur ton téléphone   | Téléchargement de 2 à 4 Mo, après le jeu                                                                                                                                                                                                           |
| Hors ligne (PWA) | Oui                                                                   | Oui si mis en cache                                                                                                                                                                                                                                |

**Ma recommandation : A.** Aucun risque de licence, rien à télécharger, et c'est cohérent avec les effets sonores déjà synthétisés. Je peux faire d'abord un prototype écoutable des 3 ambiances avant d'intégrer.

**Commun aux deux options :**

- **Module :** `ui/music.ts` (nouveau).
- **Ambiances :** « Calme », « Concentration » et « Grande salle », en boucle, avec un fondu de 2 s entre deux pistes.
- **Chargement et démarrage :** la musique se charge après le premier rendu du jeu (`requestIdleCallback`). Elle est coupée par défaut et ne démarre qu'après un geste.
- **Réglages :** volumes séparés pour la musique et les effets, dans `persist/settings.ts`, mémorisés. Ils vivent dans le tiroir et dans le menu ☰ de l'accueil.

**Tests :**

- état par défaut coupé ;
- persistance du choix ;
- pas de démarrage sans geste ;
- avec l'option B : taille des fichiers inférieure à 1 Mo par minute (test de build).

---

## Lot 5 — Gamification (serveur et client)

Je recommande de le découper en **4 sous-lots livrables séparément**. Chacun a sa migration, et chacun demande ton accord avant d'aller en production.

| Sous-lot | Contenu                                                   | Migration         |
| -------- | --------------------------------------------------------- | ----------------- |
| 5a       | XP, niveaux, écran de fin animé                           | `011_progression` |
| 5b       | Quêtes quotidiennes et série de jours                     | `012_quests`      |
| 5c       | Classement Elo (échecs, humains) et classement entre amis | `013_ratings`     |
| 5d       | Profil public, masquage, sortie des classements           | `014_profile`     |

### 5a — XP et niveaux

- **Règles :** dans `rewards/rules.ts`. L'XP ne vient **que** des parties arbitrées éligibles, avec la même fonction `eligibility()` et le même anti-farm que les Jetons (plafond quotidien, dégressivité). Elle est inférieure contre l'IA.
- **Niveaux :** fonction pure `levelFor(xp)`, courbe douce, par exemple 100 × n^1,5.
- **Idempotence :** la colonne `xp` est ajoutée à `game_rewards`, dont la clé primaire `(user_id, game_id)` garantit déjà un seul traitement par partie. Le total vit dans `user_progress (user_id, xp, version)`, avec version optimiste comme `balances`.
- **Écran de fin :** `ui/end-screen.ts`, nouveau.
  - Ordre d'affichage : résultat, puis barre d'XP qui se remplit, puis quête avancée, puis succès débloqué.
  - Avec « Réduire les mouvements » : affichage direct.
  - Les données arrivent par un message serveur `game_summary`, ajout dans `packages/protocol`.

### 5b — Quêtes et série

- **Quêtes :** 3 par jour. Le jour commence à **minuit heure de Paris**, calculé avec `Intl` et `Europe/Paris` (heure d'été comprise), par une fonction pure testée autour des changements d'heure.
- **Tirage :** déterministe par compte et par jour, dans un catalogue `quests/catalog.ts`. La victoire contre l'IA fait l'objet de quêtes distinctes qui rapportent moins : par exemple « Gagne contre un humain » +60 et « Gagne contre l'ordinateur » +25.
- **Série :** le compteur `play_streaks (current, best, last_day)` augmente d'un jour joué en partie éligible. Les paliers (3, 7, 14, 30 jours) sont payés une fois par série atteinte. Une série interrompue remet le compteur à zéro **sans rien retirer**.
- **Paiement :** par le grand livre, avec deux nouvelles raisons, `quest` et `streak`. Une colonne `ref text` et un index unique `(user_id, reason, ref)` rendent chaque paiement idempotent.
- **Ce qu'il n'y a pas :** aucune notification qui pousse à revenir, aucun coffre au hasard.

### 5c — Elo

- **Périmètre :** échecs en ligne, **deux comptes humains**, partie éligible.
- **Tables :** `chess_ratings (user_id, rating, games)` et `rating_events (game_id, user_id, delta)`, avec un index unique pour l'idempotence.
- **Calcul :** K = 32 pendant les 30 premières parties, puis 20.
- **Anti-collusion :** au-delà de 3 parties classées entre les deux mêmes comptes sur 7 jours glissants, le delta vaut 0, avec la note « pair-limit ». Seuil réglable, testé.
- **Classements :** général (top 100) et **entre amis** (table `friends` existante). Les profils masqués en sont exclus.

### 5d — Profil public

- **Contenu :** `GET /api/profile/:pseudo` renvoie le pseudo, l'avatar, le niveau, le cadre (cosmétique `frame` équipé) et jusqu'à 3 succès mis en avant.
- **Jamais renvoyés :** l'e-mail, l'année de naissance, ni aucun nom réel (test de la forme exacte de la réponse).
- **Masquage :** option « Masquer mon profil et me retirer des classements », dans la colonne `"profileHidden"`. Un profil masqué renvoie 404 aux autres.

**Tests :**

- règles pures : XP, niveaux, Elo, limite par paire, jour de Paris, tirage des quêtes ;
- service sur une base de test (`testing/db.ts`) : idempotence en traitant deux fois la même partie, deux traitements concurrents, plafond anti-farm appliqué à l'XP et aux quêtes ;
- migrations : application sur une base vide **et** sur une base remplie de données du lot précédent.

---

## Idées bonus (non codées, pour plus tard)

1. **Puzzle d'échecs du jour :**
   - une position tirée d'une liste libre de droits, ou générée et vérifiée par Stockfish dans le navigateur ;
   - même puzzle pour tous, réinitialisé à minuit à Paris ;
   - pourrait compter comme une quête.
2. **Revoir la partie avec les meilleurs coups :**
   - Stockfish analyse localement après la partie ;
   - courbe d'évaluation, et coups marqués « imprécision / erreur / gaffe » avec le meilleur coup en flèche sur le plateau 3D ;
   - aucun coût serveur.
3. **Émotes rapides en ligne :**
   - 6 émotes fixes (👍 bien joué, 😅, 🤔, ⏳, 🎉, 👋), sans texte libre, donc sans modération ;
   - limite d'envoi ;
   - un bouton pour couper les émotes de l'adversaire.
4. **Saisons avec passe gratuit :**
   - saison de 6 à 8 semaines, paliers d'XP qui débloquent des cosmétiques ;
   - **passe gratuit uniquement**, sans palier payant, pour rester loin du pay-to-win et des mécaniques d'argent.
5. **Tournoi entre amis :**
   - 4 à 8 amis, toutes rondes ou système suisse, parties arbitrées ;
   - tableau en direct ;
   - récompense cosmétique, sans mise de Jetons.

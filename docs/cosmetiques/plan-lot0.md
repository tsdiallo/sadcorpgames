# Cosmétiques — Lot 0 : bible visuelle et architecture

Étape 0 : plan et maquette, rien n'est codé avant ta validation. Maquette : [bible-visuelle.html](bible-visuelle.html), qui contient la bible, la grammaire des raretés, un exemple de manifeste et la « vue joueur ».

Point de départ : le correctif des lots 1.1 et 1.2 (branche `cosmetiques-1-corrections`, commit `d49cb99`, non déployé). Il a déjà apporté au moteur les finitions (vernis, irisation, satiné, teinte), l'environnement lumineux et les effets lisibles. Le Lot 0 s'appuie dessus.

## 1. Ce qui rend les objets réussis (référence de qualité)

J'ai relu les valeurs des trois objets que tu cites comme réussis. Ils suivent les mêmes quatre règles, et le reste du catalogue les respecte rarement.

| Objet               | Ce qu'il fait                                                                          | Règle que j'en tire                                                                                       |
| ------------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| **Solstice**        | Cases `#e8f1f8` / `#3b5778` : contraste d'environ 6,5 pour 1, une seule famille froide | **Valeurs franches** : au moins 4,5 pour 1 entre cases claires et foncées (vérifié par un test)           |
| **Plateau du soir** | Papier gris bleu désaturé posé sur un socle presque noir (`#1c2230`)                   | **Une masse sombre qui encadre** : le plateau « sort » de l'écran                                         |
| **Météore**         | Corps presque noir (`#2a1a14`), seule l'arête est incandescente (`#ff6a2a`)            | **L'émissif seulement sur du sombre**, et sur une petite surface : la lueur se lit parce qu'elle est rare |
| Les trois           | Deux ou trois teintes d'une même famille, plus un seul accent                          | **Une famille de teintes et un accent**, jamais un arc-en-ciel                                            |

Une cinquième règle vient du correctif : **la matière se raconte par le contraste de brillance** (mat contre vernis, rugueux contre poli). Une couleur seule ne suffit pas, comme l'a montré Atelier.

Ces cinq règles deviennent des **contrôles automatiques** dans le validateur de manifestes : contraste des cases, différence visible avec la base (déjà en place), et émissif refusé sur une couleur claire.

## 2. Grammaire des raretés, lisible sans étiquette

| Rareté         | Ce que l'objet apporte                                                      | Repère visuel sans couleur (accessibilité)         |
| -------------- | --------------------------------------------------------------------------- | -------------------------------------------------- |
| **Commun**     | une couleur ou une matière                                                  | vignette à coins droits, pastille ●                |
| **Rare**       | + un détail sculpté ou un motif (shader procédural)                         | coins arrondis, pastille ◆                         |
| **Épique**     | + un émissif animé et un effet de prise                                     | liseré qui respire lentement, pastille ✦           |
| **Légendaire** | + un modèle unique, une aura, un finisher et une signature sonore (3 notes) | socle en relief et leitmotiv au survol, pastille ♛ |

**Écart avec le catalogue actuel** (45 objets) : sur les 9 Légendaires, aucun n'a de modèle unique ni de signature sonore. « Obsidienne » n'est qu'une couleur avec du vernis, et « Couronne » qu'une gerbe de points. Je ne change **ni les prix ni les raretés** dans ce lot. Je propose de traiter ces écarts au Lot 2 :

- soit monter ces objets au niveau de leur rareté (un modèle unique pour les sets, un leitmotiv pour tous) ;
- soit les déclasser, ce qui modifie leur prix : c'est à toi de décider.

## 3. Cosmétiques pilotés par les données (manifestes)

**Aujourd'hui :**

- le catalogue est un fichier TypeScript (`apps/server/src/cosmetics/catalog.ts`) ;
- ses types sont recopiés côté client (`apps/web/src/cosmetics/store.ts`) ;
- chaque effet est câblé à la main dans les vues 3D.

**Demain :** un fichier JSON par objet, validé par un schéma partagé, et un moteur qui ne fait que lire ces fichiers.

- **Où :**
  - `packages/cosmetics/` (nouveau paquet du dépôt), qui contient le schéma zod, les types et le validateur, partagés entre le serveur et le client, ce qui supprime la copie des types ;
  - `packages/cosmetics/manifests/<id>.json`, un fichier par objet.
- **Champs :** `id`, `category`, `rarity`, `collection`, `season`, `name`, `description`, `price`, `look` (matières et motifs procéduraux ou modèle glTF), `assets[]`, `budget`, `licence` et `effects`.
  - `effects` décrit un effet par événement : `onCapture`, `onCheck`, `onPromote`, `onHome`, `onWin` et `onRankUp`.
  - Chaque effet est un **préréglage** du moteur, par exemple `burst`, `ring`, `trail`, `shatter`, `dissolve` ou `leitmotiv`, accompagné de ses paramètres.
- **Ajouter un skin** se fait donc en ajoutant un fichier JSON. Le moteur n'est modifié que pour un nouveau type d'effet, que tous les objets peuvent ensuite réutiliser.
- **Validation :**
  - au démarrage du serveur : un manifeste invalide est refusé et signalé dans les journaux, sans faire tomber le serveur ;
  - dans les tests et en CI : schéma, budget, licence, différence visible, contraste et effets disponibles en mode réduit.
- **Migration :** un script génère les 45 manifestes à partir de `catalog.ts`, avec **les mêmes identifiants**. Les inventaires et les équipements en base restent donc valables. **Aucune migration de base de données n'est nécessaire.**
- **Licences :**
  - le fichier `ASSETS_LICENCES.md` est créé, avec une entrée par fichier de `assets/` ;
  - un test échoue si un fichier n'y figure pas, ou si sa licence n'est pas CC0, CC-BY, MIT ou OFL.
  - Aujourd'hui, tout est procédural (zéro fichier). La seule entrée est « RoomEnvironment (Three.js, MIT) », qui est du code fourni avec Three.js et non un fichier.

### Budgets proposés (vérifiés par un test)

| Catégorie                | Triangles                                 | Appels de dessin      | Texture               | Poids                            |
| ------------------------ | ----------------------------------------- | --------------------- | --------------------- | -------------------------------- |
| Set d'échecs (6 modèles) | ≤ 3 000 par modèle, ≤ 5 000 en Légendaire | ≤ 12 pour tout le set | ≤ 512 px, ≤ 128 Ko    | glTF ≤ 150 Ko                    |
| Pions de Ludo            | ≤ 1 500 (≤ 3 000 en Légendaire)           | ≤ 4                   | ≤ 256 px              | ≤ 60 Ko                          |
| Plateau                  | ≤ 4 000                                   | ≤ 4                   | ≤ 1024 px             | ≤ 200 Ko                         |
| Effet (aura, traînée…)   | —                                         | ≤ 2 par effet         | une vignette partagée | ≤ 160 particules (60 sur mobile) |

Les décodeurs (meshopt, KTX2) sont chargés à la demande et comptés dans le poids. Je ne les ajoute que le jour où un vrai modèle glTF le justifie. Le procédural reste le choix par défaut.

## 4. Bus d'événements de jeu unique

**Aujourd'hui :**

- échecs : la vue 3D compare l'état précédent au nouveau ;
- Ludo : l'écran filtre `events[]` par `seq` ;
- les sons sont appelés depuis les vues, et les effets sont câblés à la main.

**Demain :** un seul module, `game-events.ts`, émet des événements typés. Les effets, les sons, les voix, les vibrations et les annonces d'accessibilité s'y abonnent.

- **Événements :**
  - échecs : `move`, `capture`, `check`, `promote`, `castle`, `mate`, `draw` ;
  - Ludo : `roll`, `enter` (sortie avec un 6), `capture`, `home`, `combo`, `win` ;
  - communs : `rankUp` (Lot 3), `timeCritical` (pendule seulement, jamais l'évaluation de la position).
- **Sources :**
  - Ludo : `events[]` et leur `seq`, ceux du serveur en ligne ou du moteur local hors ligne ;
  - échecs : l'historique `moves[]`, où le numéro du demi-coup tient lieu de `seq`.
  - En ligne, le bus n'est alimenté que par les `game_state` du serveur, jamais par une prédiction locale.
- **Pas de rejeu :**
  - le bus retient le dernier `seq` déjà joué ;
  - au premier état reçu (ouverture, reprise d'une partie sauvegardée, reconnexion, rattrapage), il avance son compteur **sans rien émettre** ;
  - si plusieurs coups arrivent d'un coup (retour d'arrière-plan), seuls les états finaux sont affichés, sans effets, sons ni voix.
  - **Test :** une reconnexion qui rejoue 12 événements n'en émet aucun, et le coup suivant en émet un seul.
- **Effets des autres :**
  - le bus indique à qui appartient l'événement (`mine` ou `other`) ;
  - le choix « masquer les effets des autres » et la priorité (mes effets d'abord) se décident à un seul endroit.

## 5. « Vue joueur » pour l'administrateur

- **Où :** un bouton « Voir comme un compte neuf » dans la boutique, visible seulement pour un administrateur.
- **Données :** un nouvel endpoint, `GET /api/admin/shop-preview`, renvoie le catalogue tel que le verrait un **compte neuf simulé** : objets de base seulement, solde de départ et équipement par défaut. Il n'accepte **aucun identifiant de compte** : la « vue en tant que » sur un compte réel est impossible par construction.
- **Lecture seule :**
  - un bandeau fixe indique « Vue joueur — lecture seule » ;
  - les boutons Acheter et Équiper sont désactivés ;
  - même si le client était modifié, le serveur ne reçoit aucune action, car rien n'est rattaché à un compte simulé.

## 6. Découpage et vérification

| Étape | Contenu                                                                                                   | Tests                                                                            |
| ----- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 0.a   | Paquet `packages/cosmetics` : schéma, validateur, 45 manifestes générés, `ASSETS_LICENCES.md` et son test | Les 45 manifestes valides ; résultat identique à `catalog.ts`                    |
| 0.b   | Serveur et client lisent les manifestes ; `catalog.ts` et les types recopiés disparaissent                | Boutique, équipement et achats inchangés (tests existants)                       |
| 0.c   | Bus d'événements ; vues, sons et effets branchés dessus                                                   | Pas de rejeu à la reconnexion ; mêmes événements en local et en ligne            |
| 0.d   | « Vue joueur » administrateur                                                                             | Refus sans rôle admin ; aucun identifiant de compte accepté ; boutons désactivés |

Chaque étape fait l'objet d'un commit, sur la branche `cosmetiques-0-architecture` créée à partir de `cosmetiques-1-corrections`. Je fournis des captures avant/après, sans déploiement. **Aucune migration de base de données.** Aucun changement visible pour les joueurs, sauf la vue joueur, réservée à l'administrateur.

## 7. Décisions qui t'appartiennent

1. Valider les **planches** de la maquette. Les collections **Afrique de l'Ouest**, **Tabaski** et **Korité** et le pack **Griot** restent des pistes : rien ne passe en production sans ta validation, motif par motif.
2. Écarts de rareté (section 2) : monter les objets à leur rareté, ou les déclasser (ce qui change leur prix). À trancher au Lot 2.
3. Les **budgets** de la section 3, ou d'autres valeurs.

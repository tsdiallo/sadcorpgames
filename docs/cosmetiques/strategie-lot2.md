# Cosmétiques — Lot 2 : stratégie

Document seulement, aucun code. Tout ce qui suit est une **proposition** : les points marqués
**À trancher** attendent ta décision, et rien ne part en production sans ton accord.

Point de départ, relevé dans le dépôt :

- **Catalogue :** 45 objets. 12 communs (dont 6 de base), 11 rares, 13 épiques et 9 légendaires.
- **Réservés à l'achat (Éclats) :** 3 légendaires (Couronne, Maître, Météore), 3 épiques et
  2 rares.
- **Gains :** de 5 à 70 Jetons par partie arbitrée. Plafond de 600 Jetons par jour, gains
  divisés par 2 au-delà de 15 parties. 27 succès à usage unique. L'XP n'affiche qu'un niveau
  (courbe 100 × (n − 1)^1,5, plafond quotidien de 900).
- **Saisons :** `packages/cosmetics/seasons.json` dans le dépôt, donc un redéploiement à chaque
  changement de date.
- **Visible par les autres :** seulement le set d'échecs et les pions.

## 1. Collections

Une collection = une famille de teintes et un accent, une matière signature, un finisher et un
leitmotiv de 3 notes (règles de la bible visuelle du Lot 0). Chacune compte environ 10 objets :
4 communs ou rares, 3 épiques et 3 légendaires.

| Collection             | Intention (une phrase)                                     | Matière signature                                                                                            | Finisher (mat, ou dernier pion rentré au Ludo)                                                                            | Leitmotiv (3 notes)                                       |
| ---------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| **Afrique de l'Ouest** | Le marché et l'atelier : tissus, terre, bronze qui a vécu. | Bogolan par shader (terre et ocre mats), bronze patiné aux arêtes polies, wax en accent                      | Le roi se défait en bandes de wax qui s'envolent ; au Ludo, les pions dansent en cercle sous le baobab                    | Kora, pentatonique ré, fa, la                             |
| **Japon**              | Le calme du laque et la trace du pinceau.                  | Laque noire profonde (vernis), veines d'or (émissif rare, sur du sombre)                                     | Un trait de sumi-e traverse l'écran, puis un sceau rouge. À chaque prise, la pièce se fissure en veines d'or (kintsugi)   | Koto, mi, la, si                                          |
| **Cosmos**             | Le vide qui attire.                                        | Noir bleuté mat, poussière d'étoiles dans la matière, accent violet                                          | La case du roi maté s'effondre en trou noir qui aspire les pièces **voisines seulement**                                  | Nappe synthé, do, sol, ré aigu                            |
| **Néon**               | La salle d'arcade la nuit.                                 | Plastique sombre satiné, arêtes émissives cyan et magenta                                                    | Prise en glitch et scanlines ; à la victoire, le plateau s'allume case par case                                           | Synthé carré, la, do, mi                                  |
| **Mythologie**         | Le marbre des temples, la colère des dieux.                | Marbre veiné poli contre pierre brute mate, accent or                                                        | Le roi se pétrifie puis se fend                                                                                           | Lyre, ré, la, ré octave                                   |
| **Givre et Feu**       | Deux éléments face à face.                                 | Set bicolore : givre translucide (blancs) contre roche en fusion (noirs), braise seulement dans les fissures | Choc thermique à chaque prise : vapeur quand le givre prend le feu, cristaux dans l'autre sens. Mat : le roi fond ou gèle | Clochettes (givre) contre basse (feu), sol, ré, sol grave |

Ce que je change dans les pistes, et pourquoi :

- **Cosmos :** le trou noir n'aspire que les pièces voisines du roi, et la position finale
  réapparaît juste après. Sinon on ne peut plus relire le mat. Pour toutes les collections, le
  finisher dure moins de 1,5 s, se passe d'un tap et ne cache jamais une case ni une pièce
  pendant la partie.
- **Néon :**
  - au plus 3 éclairs par seconde (seuil WCAG 2.3.1 des crises photosensibles) ;
  - glitch, scanlines et clignotements coupés en mode réduit ;
  - le plateau ne pulse qu'à la victoire, pas en continu « au rythme de la musique », pour ne
    pas gêner la lecture des cases pendant la partie.
- **Afrique de l'Ouest :** motifs bogolan **générés** (pas de copie de pièces existantes), puis
  validés par toi motif par motif, comme déjà convenu. Je retire le baobab du finisher d'échecs :
  il est réservé au Ludo pour que les deux jeux ne se répètent pas.
- **Givre et Feu :** c'est le seul set bicolore. Ses deux camps doivent rester lisibles comme
  « clair » et « foncé » : au moins 4,5:1 de contraste, contrôlé par le validateur actuel.

## 2. Raretés

La grammaire du Lot 0 est inchangée :

- **Commun :** une couleur ou une matière.
- **Rare :** en plus, un détail ou un motif.
- **Épique :** en plus, un émissif animé et un effet de prise.
- **Légendaire :** en plus, un modèle unique, une aura, un finisher et un leitmotiv.

Chaque rareté a aussi un repère qui ne dépend pas de la couleur : ●, ◆, ✦, ♛, plus la forme de la
vignette.

**Décidé (4 décembre 2026) : option A.** Les 9 légendaires actuels ne respectent pas cette grammaire ; on les monte à leur rareté. Les deux options étudiées :

- **A. Les monter à leur rareté (ma recommandation).**
  - Un leitmotiv pour chacun (Lot 5) et un modèle unique pour Obsidienne.
  - Couronne gagne une vraie forme : un anneau de couronne qui se pose, plus des points.
  - Ni les prix ni la propriété ne changent, et personne n'a payé trop cher.
  - En attendant, la règle est qu'**aucun nouveau légendaire n'entre en vente sans la grammaire
    complète**. Le validateur peut le vérifier.
- **B. Les déclasser en épiques.**
  - Leur prix baisse (de 3000 à 1200 Jetons).
  - Il faut alors rembourser la différence aux comptes qui les possèdent : une écriture
    « remboursé » au grand livre, et une migration de données en production.

## 3. Gains gratuits

Principe : **tout objet qui n'est pas réservé à l'achat s'obtient en jouant**, et rien ne
s'achète pour aller plus vite.

### Rythme (estimation avec le barème actuel)

Joueur régulier : 5 parties éligibles par jour, 4 jours par semaine, soit environ 25 Jetons et
35 XP par partie.

| Par semaine  | Par saison (13 semaines)  | Ce que ça permet                                                              |
| ------------ | ------------------------- | ----------------------------------------------------------------------------- |
| ≈ 500 Jetons | ≈ 6 500 Jetons (+ succès) | 1 légendaire et 2 épiques, ou 1 légendaire et une dizaine de communs ou rares |
| ≈ 700 XP     | ≈ 9 000 XP                | Le carnet de saison complet (7 500 XP), avec de la marge                      |

Un joueur qui joue moitié moins (≈ 4 500 XP) atteint le palier 18 sans les quêtes, donc l'épique
du palier 15. Avec les quêtes hebdomadaires, il termine le carnet. Ses ≈ 3 250 Jetons de la saison
suffisent aussi pour un légendaire.

### Carnet de saison gratuit

- **30 paliers de 250 XP**, débloqués par l'XP des parties arbitrées, avec le même plafond
  quotidien qu'aujourd'hui.
- Il n'existe **qu'une seule piste**, gratuite : pas de piste payante parallèle, et aucun palier
  ne s'achète.
- **Récompenses :**
  - des communs et des rares de la collection ;
  - des emotes (Lot 5) ;
  - un **épique au palier 15** ;
  - **le légendaire « du carnet » au palier 30**.
- Ce légendaire garantit qu'un joueur gratuit obtient **une légendaire par saison**.
- Les objets du carnet ne sont **jamais vendus en Éclats**, pour éviter l'achat sous la peur de
  rater. Ils reviennent gratuitement dans un « carnet rétro » un an plus tard.
- **Quêtes hebdomadaires :** 3 par semaine, par exemple « 3 parties de Ludo » ou « une
  promotion ».
  - Elles rapportent de l'XP de carnet hors plafond quotidien, environ 300 XP par semaine.
  - Elles ne donnent jamais de Jetons, donc le plafond anti-farm des Jetons ne change pas.
- Chaque collection reçoit aussi de nouveaux **succès** (par exemple « Kintsugi : 10 prises avec
  le set Japon »). Ils versent au plus 200 Jetons, comme aujourd'hui.

### Légendaires réservés à l'achat (Éclats)

- **Par saison :** 3 légendaires dans la collection.
  - 1 au palier 30 du carnet (gratuit) ;
  - 1 en Jetons ou en Éclats ;
  - **1 seul réservé aux Éclats**.
- Ce dernier n'est jamais le plus fort visuellement : c'est une variante de matière, par exemple
  « or » contre « bronze ».
- **Fondation :** en compte déjà 3. Je n'en ajoute aucun ; ils restent en vente tels quels.
- **À trancher :** le nombre de légendaires réservés aux Éclats par saison (je propose 1).

### Signature (gratuite)

- **Gravure** sous le roi (échecs) ou sur le pion préféré (Ludo), visible par l'adversaire.
- **Choix limité à deux formes**, jamais de texte libre :
  - **le pseudo du compte**, déjà nettoyé et unique ;
  - **ses initiales**, 2 ou 3 lettres A à Z tirées du pseudo.
- Le serveur ne stocke qu'un choix (`pseudo`, `initiales` ou `aucune`) et calcule le texte
  lui-même. Une modification du client ne peut donc rien injecter.
- Le pseudo passe déjà par le filtre des noms : la gravure en hérite.
- Un pseudo modéré efface la gravure.

## 4. Calendrier

Une collection par saison, sur le découpage actuel (solstices et équinoxes).

| Saison         | Dates (astronomiques)  | Collection                                            | Repères dans la saison                                                                    |
| -------------- | ---------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Hiver 2027     | 21 déc. 2026 – 20 mars | **Givre et Feu** (prolonge « Solstice », déjà prévue) | Noël, Nouvel An ; **Korité** (fin du Ramadan, vers début mars 2027, à confirmer)          |
| Printemps 2027 | 21 mars – 20 juin      | **Afrique de l'Ouest**                                | 4 avril (fête de l'indépendance du Sénégal) ; **Tabaski** (vers mi-mai 2027, à confirmer) |
| Été 2027       | 21 juin – 22 sept.     | **Néon**                                              | Fête de la musique (21 juin), vacances d'été                                              |
| Automne 2027   | 23 sept. – 20 déc.     | **Japon**                                             | Rentrée                                                                                   |
| Hiver 2028     | 21 déc. 2027 – 19 mars | **Cosmos**                                            | Noël, Nouvel An ; Korité (vers fin février 2028, à confirmer)                             |
| Printemps 2028 | 20 mars – 20 juin      | **Mythologie**                                        | Tabaski (vers début mai 2028, à confirmer)                                                |

**Fêtes religieuses (Tabaski, Korité) :**

- Ce sont des **cadeaux gratuits** pour tous les comptes, par exemple un cadre ou une emote de
  fête. Aucun objet payant n'y est lié, et aucune promotion commerciale ne s'y accroche.
- Les dates ne sont **jamais codées en dur** : elles dépendent de l'observation de la lune et
  peuvent varier d'un jour. Tu confirmes chaque date avant l'événement.
- Les motifs sont validés par toi, comme pour la collection Afrique de l'Ouest.

**Événements pilotés par une configuration serveur :**

- Une table `events` (identifiant, type, collection, début, fin, statut) remplace les dates de
  `seasons.json`, qui ne garde que la description des saisons.
- Un écran administrateur la modifie sans redéploiement. Changer une variable Railway
  redéploierait le service, donc ce n'est pas une option.
- Le serveur décide seul si un événement est actif, d'après sa propre horloge.
- **À trancher au moment du code :** cette table demande une **migration de base**. Je te
  demanderai ton accord explicite avant de l'appliquer en production.

## 5. Ce que voient les autres

| Élément                     | Aujourd'hui | Proposition                                                                          |
| --------------------------- | ----------- | ------------------------------------------------------------------------------------ |
| Set d'échecs, pions         | Visible     | Inchangé (au Ludo, la couleur du joueur reste toujours la sienne)                    |
| Aura de prise, finisher     | Caché       | **Visible en ligne**, réglage **« Masquer les effets des autres »** (dans le tiroir) |
| Traînée                     | Caché       | Visible, même réglage                                                                |
| Dé, plateau, sons, ambiance | Caché       | Inchangé : chacun garde son plateau et ses sons                                      |
| Gravure                     | —           | Visible (voir section 3)                                                             |

Règles de performance (détaillées au Lot 4) :

- **Côté serveur :** il transmet seulement les identifiants des objets équipés, déjà validés
  comme possédés, jamais de paramètres d'effet.
- **Côté client :**
  - mes effets d'abord, puis ceux des adversaires ;
  - sur mobile, une version allégée des effets des autres ;
  - en mode réduit, aucun effet animé, ni le mien ni celui des autres.

## 6. Bonus de set

- **Déclenchement :** les 4 emplacements d'une même collection sont équipés : plateau, pièces ou
  pions, aura et sons.
- **Ce qu'il ajoute :** une ambiance purement visuelle et sonore, la même qu'en vitrine de
  collection (Lot 6) :
  - lumière teintée ;
  - quelques particules d'ambiance hors du plateau, jamais sur les cases ;
  - une boucle musicale douce.
- **Pour moi seul :** l'adversaire ne voit pas mon ambiance. Il ne voit que mon set, mes pions,
  mes effets et ma gravure.
- **Mode réduit et mobile :** la lumière reste, les particules d'ambiance sont coupées.
- **Calcul côté client** à partir de l'équipement, que le serveur a déjà validé. Rien à arbitrer :
  aucun effet sur le jeu.

## 7. Décisions qui t'appartiennent

1. ~~Écarts de rareté~~ : **décidé, option A** (monter les 9 légendaires ; prix et propriété
   inchangés).
2. **Ordre des collections** du calendrier (section 4), et validation des pistes de chaque
   collection (section 1).
3. **Légendaires réservés aux Éclats :** 1 par saison ?
4. **Carnet de saison :** 30 paliers de 250 XP, épique au palier 15, légendaire au palier 30 ;
   quêtes hebdomadaires en XP seulement.
5. **Effets des autres visibles en ligne**, avec le réglage pour les masquer : oui ?
6. **Dates de Korité et Tabaski 2027 :** tu les confirmes à l'approche, et j'ajoute les
   événements dans la table seulement après ton accord.

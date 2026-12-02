# @jeux/ludo-core

Règles du Ludo, **variante classique unique et figée** (section 3.2 du cahier des charges), en
TypeScript pur : aucun DOM, aucun Three.js, aucun appel réseau. Utilisé par le client, les tests
et, à l'étape E, par le serveur.

## Index figés du plateau

Anneau principal de **52 cases (index 0 à 51)**, parcouru dans le **sens horaire**.
Ordre de jeu horaire : **Rouge, Vert, Jaune, Bleu**.

Les entrées de couloir ont été ramenées de 51/12/25/38 à 50/11/24/37 pour retrouver la géométrie
d'un plateau classique (départ une case en retrait du bout du bras). Ce choix a été validé par le
relecteur : ce sont les index ci-dessous qui sont figés, y compris pour la phase 3.

| Couleur | Départ (sûr) | Étoile (sûre) = départ + 8 | Entrée de couloir (non sûre) |
| ------- | ------------ | -------------------------- | ---------------------------- |
| Rouge   | 0            | 8                          | 50                           |
| Vert    | 13           | 21                         | 11                           |
| Jaune   | 26           | 34                         | 24                           |
| Bleu    | 39           | 47                         | 37                           |

- Cases sûres = les 4 départs et les 4 étoiles **uniquement** : `{0, 8, 13, 21, 26, 34, 39, 47}`.
- Départs, étoiles et entrées n'ont aucun index en commun.
- Géométrie classique : le départ est **une case en retrait** du bout de son bras, l'entrée de
  couloir est la case du milieu du bout de bras, **deux cases avant** le départ. La case d'angle
  entre les deux (index 51, 12, 25, 38) n'est jamais parcourue par cette couleur-là.
- Depuis son départ, un pion fait **exactement 50 pas** pour atteindre sa propre entrée de couloir
  (ex. Vert : 13 → … → 51 → 0 → … → 11). Le pas suivant entre dans le couloir : on ne repasse
  jamais par le départ.
- **Les entrées de couloir (11, 24, 37, 50) ne sont pas sûres** : un pion posé sur son entrée, sur
  le point d'entrer au couloir, peut être pris. Ce n'est pas une contradiction, c'est une
  conséquence des index (test : « l’entrée de couloir (non sûre) peut être prise »).
- Couloir : 5 cases (`homeColumn` 0 à 4), puis l'arrivée (`finished`).

Progression d'un pion (en pas depuis son départ) : 0–50 sur l'anneau, 51–55 dans le couloir,
56 = arrivé. C'est cette progression qui impose le compte exact.

## Règles appliquées

- 2 joueurs : Rouge et Jaune ; 3 joueurs : Rouge, Vert, Jaune ; 4 joueurs : tous. Les couleurs
  absentes n'ont pas de pions. **Rouge joue toujours en premier** (pas de tirage).
- Sortie d'écurie **uniquement sur un 6** : le pion se pose sur son départ (le 6 est consommé).
- Un 6 donne un lancer supplémentaire. Une prise donne un lancer bonus (**un par prise**, même si
  plusieurs pions adverses étaient sur la case). Un 6 qui prend donne donc deux lancers.
- **Trois 6 d'affilée** : les deux premiers sont joués normalement (coups et bonus acquis) ; le
  3ᵉ lancer est annulé, aucun pion ne bouge, le compteur repart à zéro et le tour se termine.
  Un lancer bonus qui n'est pas un 6 casse la série. _Choix documenté_ : un lancer bonus encore
  dû au moment du 3ᵉ six (par exemple après une prise) est perdu, puisque le tour se termine.
- Après un lancer, s'il existe un coup légal, le joueur doit jouer ; sinon le tour passe, sauf
  s'il reste des lancers dus.
- Compte exact pour le couloir et l'arrivée ; un lancer trop grand n'est pas légal pour ce pion.
- Prise : en s'arrêtant sur une case **non sûre** occupée par d'autres couleurs, tous ces pions
  retournent à l'écurie. Pas de prise en passant, pas de prise sur case sûre, ni dans un couloir.
- **Pas de barrière** : un empilement ne bloque pas le passage et ne protège pas d'une prise.
- Le premier joueur qui termine ses 4 pions gagne ; la partie s'arrête alors (`rank` = [gagnant]).

## État et événements

`LudoGameState` (voir `src/types.ts`) est un objet JSON versionné (`schemaVersion: 1`) :
`tokens`, `dice` (`value`, `consecutiveSixes`, `rollsRemaining`), `currentPlayer`,
`phase` (`rolling` | `choosing-token` | `game-over`, **jamais d'« animating »**), `winner`, `rank`
et `events`.

`events` est une file chronologique : chaque élément a un `seq` entier strictement croissant et
un `type` : `game-start`, `turn`, `roll`, `skip`, `enter`, `move` (avec `path`, case par case),
`capture`, `finish`, `extra-turn` (`six` ou `capture`), `third-six-cancelled`, `game-won`.
L'état garde les **200 derniers** événements ; `nextSeq` continue sans jamais revenir à zéro.

## API

| Fonction                          | Rôle                                                         |
| --------------------------------- | ------------------------------------------------------------ |
| `createLudoGame(opts)`            | Nouvelle partie (2, 3 ou 4 joueurs, type de chaque couleur). |
| `rollDie(random)`                 | Tirage 1–6 à partir d'un aléa injecté.                       |
| `roll(state, value)`              | Applique un lancer (valeur tirée hors du moteur de règles).  |
| `legalMoves(state)`               | Coups légaux pendant la phase de choix.                      |
| `chooseToken(state, token)`       | Joue le pion choisi.                                         |
| `chooseAiMove(state, level, rng)` | IA heuristique : choisit un pion parmi les coups légaux.     |
| `restoreLudoGame(raw)`            | Relit une sauvegarde en vérifiant toute sa structure.        |

Toutes les fonctions retournent un **nouvel** état ; les erreurs sont typées
(`wrong-phase`, `invalid-die`, `illegal-move`, `game-over`).

## IA (`src/ai.ts`)

« Normal », dans cet ordre :

1. **Prise.** On écarte une prise qui ferait courir un risque à un pion presque arrivé
   (progression ≥ 45) pour un gain faible (pion adverse renvoyé de progression < 10). Parmi les
   prises restantes, on choisit celle qui renvoie le pion adverse le plus avancé. Une prise
   écartée n'est pas rejouée par les règles suivantes s'il existe un autre coup.
2. **Sortie** d'un pion sur un 6.
3. **Arrivée** d'un pion sur compte exact, sinon **entrée** dans le couloir.
4. **Avancer** le pion le plus avancé, en évitant de s'arrêter sur une case non sûre qu'un
   adversaire peut atteindre au prochain lancer (un demi-coup adverse examiné).

« Facile » : une fois sur deux, un coup légal au hasard ; sinon comme « normal ».
L'IA ne fait que choisir un pion : le dé et l'application du coup passent par les mêmes règles
que pour un humain. Le lancer bonus d'une prise est simplement rejoué ensuite, ce qui exclut
toute boucle.

## Tests

```bash
npm test -w @jeux/ludo-core
```

Les tests couvrent :

- les index ;
- chaque règle de la section 3.2 ;
- l'IA ;
- des parties complètes simulées (2, 3 et 4 joueurs) jusqu'à un gagnant ;
- la restauration d'une sauvegarde.

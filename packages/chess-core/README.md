# @jeux/chess-core

Règles d'échecs **pures** (aucun DOM, aucun Three.js), réutilisables par le client, les tests et,
à l'étape E, le serveur. Wrapper typé autour de [chess.js](https://github.com/jhlywa/chess.js)
1.4.0, qui reste la seule source de vérité pour la légalité et les fins de partie.

## Contrat d'état

`ChessGameState` (voir `src/types.ts`) est un objet JSON versionné (`schemaVersion: 1`). Les
entrées sont `initialFen` + `moves` ; `fen`, `pgn`, `turn`, `status`, `winner`, `inCheck` et
`lastMove` sont dérivés en rejouant les coups avec chess.js (ce qui conserve l'historique
nécessaire à la triple répétition). Toutes les fonctions retournent un **nouvel** état.

## API

| Fonction                                           | Rôle                                                        |
| -------------------------------------------------- | ----------------------------------------------------------- |
| `createGame(opts)`                                 | Nouvelle partie (position standard, ou FEN de test).        |
| `legalMoves(state, from?)`                         | Coups légaux (une entrée par pièce de promotion possible).  |
| `applyMove(state, move)`                           | `{ ok, value: { state, move } }` ou `{ ok: false, error }`. |
| `resign`, `offerDraw`, `acceptDraw`, `declineDraw` | Abandon et nulle par accord.                                |
| `undo(state, plies)`                               | Annulation locale.                                          |
| `restoreGame(raw)`                                 | Relit une sauvegarde en rejouant et revalidant chaque coup. |
| `readPgn(pgn)`                                     | Relit un PGN avec chess.js.                                 |
| `TEST_POSITIONS`                                   | Positions de test documentées dans le README racine.        |

Erreurs typées de `applyMove` : `game-over`, `illegal-move`, `promotion-required`,
`unexpected-promotion`.

## Tests

```bash
npm test -w @jeux/chess-core
```

# Rapport de test de charge — phase 3 (G2, relancé en G3, G5 et G6)

Mesures réelles du 2 décembre 2026, refaites à l'identique avec les commandes ci-dessous. Aucun
chiffre de ce rapport n'est estimé : tout vient de `apps/server/scripts/load-test.mjs`.

## Ce qui est mesuré

Chaque client du test suit **le vrai chemin réseau** d'un joueur connecté :

1. ticket WebSocket demandé en **HTTPS** à `/api/account/ws-ticket` avec son cookie de session ;
2. ouverture d'un **WebSocket sécurisé (wss)** avec ce ticket, à travers le reverse proxy TLS
   (Caddy) ;
3. création ou entrée dans une salle d'échecs, puis partie jouée coup par coup : coups au hasard
   parmi les coups légaux, délai de réflexion de 250 à 750 ms, abandon au 60ᵉ demi-coup pour
   borner la durée ;
4. à la fin, l'enregistrement de la partie en base (`games`, `game_players`) est vérifié.

**Latence d'un coup** : temps entre l'envoi du coup et la réception de l'état officiel qui le
contient (validation par chess-core, diffusion aux deux joueurs).

**Erreurs comptées** : ticket refusé, WebSocket non ouvert, coup refusé, message d'erreur reçu,
fermeture inattendue, délai dépassé.

Les comptes et leurs sessions sont préparés directement dans le processus
(`scripts/load-seed.ts`), car 100 inscriptions depuis une seule adresse seraient, à juste titre,
bloquées par les limites de débit ; l'inscription n'est pas ce que l'on mesure.

## Environnement

- Un seul processus Node (image Docker du projet), un PostgreSQL 17, Caddy 2.11.9 pour le TLS :
  `docker compose -f docker-compose.yml -f docker-compose.tls.yml up --build`.
- Aucun cluster, aucun bus de messages.
- Machine : ordinateur portable, AMD Ryzen 7 4800H (8 cœurs, 16 fils), 15 Go de RAM, Windows 11,
  Docker 29.8 (WSL 2).
- Le client de test tourne sur la même machine : 100 clients dans un seul processus Node. Le
  retard de sa boucle d'événements est mesuré, pour ne pas attribuer au serveur une lenteur du
  client.

## Résultats

### Scénario du cahier des charges : 100 clients, 25 parties en parallèle

100 clients authentifiés et connectés en wss. 50 jouent 25 parties d'échecs en parallèle ; les 50
autres restent connectés sans jouer (ils répondent aux pings).

| Mesure                                   | Résultat           |
| ---------------------------------------- | ------------------ |
| Connexions wss ouvertes                  | 100 / 100 (993 ms) |
| Parties terminées / enregistrées en base | 25 / 25 / 25       |
| Coups joués                              | 1 500 en 35 s      |
| Latence d'un coup p50                    | 13,0 ms            |
| **Latence d'un coup p95**                | **46,1 ms**        |
| Latence d'un coup p99 / max              | 80,8 ms / 125,2 ms |
| **Taux d'erreurs**                       | **0 %** (0 erreur) |
| Retard de boucle du client (p50 / p99)   | 13,3 ms / 28,1 ms  |

### Charge doublée : 100 clients, 50 parties en parallèle

Les 100 clients jouent (50 parties).

| Mesure                                    | Résultat                            |
| ----------------------------------------- | ----------------------------------- |
| Connexions wss ouvertes                   | 100 / 100 (1 070 ms)                |
| Parties terminées / enregistrées en base  | 50 / 50 / 50                        |
| Coups joués                               | 3 000 en 39 s (77 / s)              |
| Latence p50 / **p95** / p99 / max         | 27,6 / **271,1** / 310,5 / 346,2 ms |
| Taux d'erreurs                            | 0 %                                 |
| Retard de boucle du client (p50 / p99)    | 12,5 ms / 26,7 ms                   |
| CPU (pic relevé) : serveur / Caddy / base | 83 % / 83 % / 44 % d'un cœur        |
| Mémoire : serveur / Caddy / base          | 153 Mo / 40 Mo / 71 Mo              |

Le client n'est pas en cause (retard de boucle faible). C'est le serveur qui sature un cœur.

### Contrôles du ticket (à chaque exécution)

| Contrôle                                | Résultat |
| --------------------------------------- | -------- |
| Sans ticket : connexion invité acceptée | OK       |
| Ticket invalide : refusé (HTTP 401)     | OK       |
| Ticket valide : accepté                 | OK       |
| Ticket réutilisé : refusé (HTTP 401)    | OK       |

## Lecture

- **La cible est tenue** : avec 100 joueurs connectés et 25 parties simultanées, p95 de 46 ms et
  aucune erreur, sur un portable et avec un seul processus Node.
- **Le rythme du test est très supérieur au jeu réel** : un coup toutes les 0,25 à 0,75 s par
  joueur, contre plusieurs secondes pour un humain. La charge réelle de 100 joueurs est donc
  nettement plus faible que celle mesurée.
- **Limite observée** : à 77 coups par seconde (charge doublée), le serveur sature un cœur et le
  p95 monte à 271 ms.
  - Cause identifiée dans le code : `chess-core` reconstruit la partie en rejouant tous les coups
    depuis le début, deux fois par coup (vérification de légalité, puis application). Le coût de
    chaque coup grandit donc avec la longueur de la partie.
  - L'état complet est aussi renvoyé aux deux joueurs à chaque coup.
  - Piste, si un jour nécessaire : garder dans la salle l'instance chess.js de la partie en cours.
  - Rien à faire pour la cible de 100 joueurs ; aucun cluster n'est envisagé.
- **Pas encore mesuré** : les écritures dans le ledger de monnaie (relance en G6). La diffusion
  du statut d'amis est mesurée depuis G3 (section suivante) ; les écritures de fin de partie
  (`games`, `game_players`) le sont depuis G2 : 25/25 et 50/50.

## Relance en G3 : avec la diffusion du statut d'amis

Mesure du 2 décembre 2026, même environnement et même scénario (100 clients authentifiés en wss,
25 parties, 50 clients connectés sans jouer). Chaque compte de test est maintenant **ami avec 20
autres**, avec la confidentialité par défaut (« amis seulement »). Chaque connexion, chaque début
et chaque fin de partie diffuse donc le statut aux amis connectés.

| Mesure                                                    | Résultat                         |
| --------------------------------------------------------- | -------------------------------- |
| Connexions wss ouvertes                                   | 100 / 100 (1 594 ms)             |
| Parties terminées / enregistrées en base                  | 25 / 25 / 25                     |
| Latence d'un coup p50 / **p95** / p99                     | 12,9 / **48,2** / 74,4 ms        |
| **Taux d'erreurs**                                        | **0 %**                          |
| Messages de statut d'amis reçus                           | 3 042                            |
| Avis « en partie » mesurés (ami connecté × joueur)        | 1 000                            |
| Délai rejoindre une partie → amis prévenus, p50 / **p95** | 151,8 / **204,8** ms (max 209,1) |
| Retard de boucle du client (p50 / p99)                    | 15,3 ms / 24,9 ms                |

Lecture :

- **Pas d'effet sur le jeu** : la latence des coups reste au niveau de G2 (p95 48 ms contre
  46 ms), sans aucune erreur.
- **Diffusion du statut** : les amis apprennent qu'un joueur est « en partie » en 0,2 s au pire,
  bien que les 25 parties démarrent toutes au même instant. Chaque diffusion lit en base la
  liste d'amis et la confidentialité du joueur ; cette rafale de 50 diffusions simultanées
  explique ces 150 à 200 ms.
- **Piste si besoin** (sans objet à cette échelle) : garder en mémoire la liste d'amis des
  joueurs connectés.

## Relance en G5 : avec la persistance des parties

Depuis G5, chaque partie en ligne est écrite en base au démarrage, pendant la partie (instantané
au plus une fois par seconde et par partie) et à la fin. Même scénario que ci-dessus (100 clients,
25 parties, 20 amis chacun) :

| Mesure                                       | Résultat                  |
| -------------------------------------------- | ------------------------- |
| Parties terminées / enregistrées en base     | 25 / 25 / 25              |
| Latence d'un coup p50 / **p95** / p99        | 12,9 / **40,5** / 59,0 ms |
| **Taux d'erreurs**                           | **0 %**                   |
| Statut « en partie » reçu par les amis (p95) | 216,9 ms                  |

L'écriture des positions en cours de partie ne dégrade pas la latence des coups : elle reste au
niveau de G2 et G3, et l'écriture a lieu hors du chemin du coup.

## Relance en G6 : avec les écritures au grand livre

C'est le scénario complet demandé par le cahier des charges : 100 clients authentifiés en wss,
25 parties d'échecs en parallèle, diffusion du statut d'amis (20 amis par compte) **et écritures
de fin de partie au grand livre**.

Pour que chaque partie soit **éligible** aux gains (au moins 20 demi-coups ET 2 minutes), les
parties sont tenues 130 s avant l'abandon final (option `--hold 130`). Chacune donne ainsi lieu à
6 écritures : le gain de partie et les premiers succès, pour le gagnant comme pour le perdant.

| Mesure                                       | Résultat                                   |
| -------------------------------------------- | ------------------------------------------ |
| Parties terminées / enregistrées en base     | 25 / 25 / 25                               |
| **Écritures au grand livre**                 | **150** (4 625 Jetons, le montant attendu) |
| Latence d'un coup p50 / **p95** / p99        | 12,4 / **43,6** / 71,5 ms                  |
| **Taux d'erreurs**                           | **0 %**                                    |
| Statut « en partie » reçu par les amis (p95) | 213,9 ms                                   |

Gains et succès sont calculés après l'écriture de la fin de partie, dans la file d'écriture de
cette partie : ils ne ralentissent pas le jeu.

## Refaire le test

```bash
docker compose -f docker-compose.yml -f docker-compose.tls.yml up --build -d
docker compose -f docker-compose.yml -f docker-compose.tls.yml cp \
  proxy:/data/caddy/pki/authorities/local/root.crt deploy/caddy-root.crt
cd apps/server && npx tsx --env-file=../../.env scripts/load-seed.ts 100 https://localhost:8443 && cd ../..
NODE_EXTRA_CA_CERTS=deploy/caddy-root.crt node --env-file=.env \
  apps/server/scripts/load-test.mjs --clients 100 --games 25 --hold 130
# Nettoyage des comptes et parties du test :
cd apps/server && npx tsx --env-file=../../.env scripts/load-seed.ts --cleanup
```

Le résultat détaillé de chaque exécution est écrit dans `.loadtest/result-<date>.json` (ignoré
par git).

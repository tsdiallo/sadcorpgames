# Jeu en ligne entre amis éloignés : étape 0 (étude, aucun code)

Date de l'étude : 3 décembre 2026. Branche : `en-ligne-0-etude`.
Ce document répond à l'étape 0. Rien n'est codé, déployé, créé ni réglé tant que ce plan n'est pas validé.

## 1. Ce que fait le code aujourd'hui

| Sujet                | État actuel                                                                                                                                                                                                 | Fichiers                                                    |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Salles               | Des classes `Room` en mémoire, une par partie (`ChessRoom`, `LudoRoom`), dans un seul processus Node.                                                                                                       | `apps/server/src/rooms.ts`, `chess-room.ts`, `ludo-room.ts` |
| WebSocket            | Une connexion par onglet. Le serveur envoie un ping toutes les 15 s. Chaque coup renvoie l'**état complet** (`game_state`), pas un delta.                                                                   | `packages/protocol/src/index.ts`                            |
| Journal d'événements | Ludo garde `events[]` avec un numéro de séquence. Les échecs rejouent `moves[]`.                                                                                                                            | `ludo-room.ts`                                              |
| Sauvegarde           | Les parties **commencées** sont écrites en base (`games.snapshot`) au plus une fois par intervalle, et vidées sur `SIGTERM`.                                                                                | `games/record.ts`, `index.ts`                               |
| Reprise au démarrage | `restoreActiveGames` recrée les parties en cours depuis la base.                                                                                                                                            | `games/restore.ts`                                          |
| Délais de siège      | Un invité garde son siège 3 min. Un compte le garde 24 h. Ensuite, aux échecs la partie est interrompue ; au Ludo, le siège passe à l'IA (`seat_replaced_by_ai`).                                           | `TIMINGS` dans `protocol`                                   |
| Inactivité au trait  | Avertissement après 4 min, abandon à 5 min, pour tous les modes.                                                                                                                                            | `rooms.ts:523`                                              |
| Jeton de siège       | Il est rangé dans `sessionStorage`. Une copie dans `localStorage`, valable 90 s, sert de secours. Un verrou `BroadcastChannel` attend 200 ms.                                                               | `apps/web/src/net/identity.ts`                              |
| Siège déjà pris      | Pour un compte, le dernier onglet reprend le siège (`moved-elsewhere`). Pour un invité, le serveur répond `seat-taken`.                                                                                     | `rooms.ts`                                                  |
| Reconnexion client   | Les délais vont de 0,5 s à environ 30 s, **sans gigue**.                                                                                                                                                    | `apps/web/src/net/client.ts`                                |
| Version du protocole | **Il n'y en a pas.** Un client ancien qui reçoit un message inconnu échoue au contrôle zod.                                                                                                                 | —                                                           |
| API pour les invités | `hub.ts:146` appelle `/api/friends`. `invitations.ts:78` appelle `/api/invites/room/…`. `client.ts:25` et `presence.ts:87` appellent `ws-ticket`. Ces appels partent même sans session et reçoivent un 401. | `apps/web/src/…`                                            |

### Pistes déjà repérées pour le lot 1

- **Jeton de siège partagé entre deux onglets.** Cause probable : quand un 2ᵉ onglet ouvre le même lien moins de 90 s après le 1ᵉʳ, il relit la copie `localStorage` du 1ᵉʳ. Si le verrou `BroadcastChannel` ne répond pas en 200 ms (onglet en arrière-plan ralenti), le 2ᵉ onglet prend le même siège. Autre cause possible : « Dupliquer l'onglet » copie aussi `sessionStorage`. Correctif proposé : un identifiant d'onglet tiré à l'ouverture, et une copie de secours rattachée à cet identifiant (jamais reprise par un autre onglet vivant). Test à deux onglets à écrire.
- **Ludo, IA qui prend la main « après ~25 s ».** Je ne le retrouve pas dans le code : l'IA ne remplace un humain qu'après la perte du siège (3 min pour un invité, 24 h pour un compte). Aucun envoi de `leave` au masquage de la page. À reproduire en lot 1 avant toute correction.

## 2. Railway : région, plan, consommation, risque de facture

### Constats (lus avec la CLI et le MCP Railway, sans rien modifier)

- **Région du service `jeux` : `iad`, c'est-à-dire l'est des États-Unis.** Ce n'est pas l'Europe de l'Ouest.
- **Usage de la période en cours** (25 nov. au 3 déc.) : **0,0157 $**.
- **Plafonds :**
  - aucune limite souple ni stricte n'est réglée sur l'espace de travail ;
  - seul l'agent Railway a une limite stricte de 1,50 $.
- **Ressources sur 7 jours :**
  - CPU négligeable ;
  - RAM au plus ~0,15 Go ;
  - réseau négligeable ;
  - disque Postgres ~0,12 Go.
- **Plan :** l'espace est personnel et n'est pas Pro (une sauvegarde manuelle a été refusée pour cette raison). Un usage aussi bas sur 8 jours (0,15 Go de RAM en continu coûterait ~0,40 $) laisse penser à un **plan Free**, dont les services s'endorment sans trafic. **À confirmer sur la page « Plans » du tableau de bord.** Je n'ai pas accès à l'information de facturation.

### Ce que disent les sources

- [railway.com/pricing](https://railway.com/pricing), plan Free :
  - « includes $5 of usage credits every month, with no credit card required » ;
  - services en veille après 5 à 10 min sans trafic sortant ; une WebSocket ouverte les garde éveillés ;
  - 0,5 Go de RAM et 1 vCPU par service ;
  - **régions mondiales : « Trial only »**.
- Hobby : 5 $/mois, 5 $ d'usage inclus, l'excédent est facturé. Il faut une carte.
- Tarifs à l'usage :
  - sortie réseau : 0,05 $/Go ;
  - RAM : 0,00000386 $/Go/s ;
  - CPU : 0,00000772 $/vCPU/s.
- [Cost Control](https://docs.railway.com/pricing/cost-control) : la limite stricte se règle dans _Workspace → Usage → Set Usage Limits_, ou avec `railway usage limit set --target workspace --soft X --hard Y`. Atteindre la limite stricte **met les services hors ligne**. La CLI accepte `0` ou un montant entier à partir de **10 $**.

### Conséquences

1. **Sans carte (plan Free), il n'y a aucun risque de facture.** Si les 5 $ de crédits sont épuisés, les services s'arrêtent ; rien n'est prélevé. La limite stricte ne sert donc que si vous passez un jour à Hobby. Dans ce cas, réglez-la vous-même, par exemple souple 5 $ et stricte 10 $ (le minimum), dans _Usage → Set Usage Limits_. **Je ne la règle pas.**
2. **Région : passer en Europe de l'Ouest ne semble pas possible en Free** (« Trial only »), et le changement doit venir de vous.
   - Pour des jeux au tour par tour, ~80 à 120 ms d'aller-retour depuis l'Europe ou l'Afrique de l'Ouest restent confortables.
   - La voix passe en pair-à-pair et ne traverse pas Railway.
   - Je propose donc de rester en `iad` et de mesurer la latence p95 réelle au lot 3.
3. **Consommation estimée** avec 4 joueurs (ordre de grandeur, à mesurer au lot 6) :

| Poste                      | Estimation                                                                                    | Coût Railway           |
| -------------------------- | --------------------------------------------------------------------------------------------- | ---------------------- |
| Ludo à 4, une partie       | ~400 actions × 4 destinataires × ~3 Ko d'état complet ≈ **5 Mo**                              | ~0,00025 $             |
| Échecs, une partie         | ~80 coups × 2 × ~4 Ko ≈ **0,6 Mo**                                                            | négligeable            |
| Pings et présence          | < 0,1 Mo/h par joueur                                                                         | négligeable            |
| Premier chargement du site | ~4,4 Mo hors cartes de sources, dont Stockfish 1,8 Mo seulement en partie contre l'ordinateur | ~0,0002 $ par visiteur |
| **Voix**                   | **0 octet sur Railway** : pair-à-pair, ou relais TURN tiers                                   | 0 $                    |
| Mémoire                    | +~5 Mo par salle active : 50 salles tiennent dans 0,5 Go                                      | dans les 5 $           |

1 000 parties de Ludo par mois feraient environ 5 Go de sortie, soit 0,25 $. Envoyer des deltas au lieu de l'état complet (lot 6) diviserait ce chiffre par 10 environ.

## 3. État des salles et redéploiement

### Aujourd'hui

- **Les parties commencées survivent :**
  - le serveur écrit l'état en base et le vide sur `SIGTERM` ;
  - au démarrage, il recrée les salles ;
  - un compte retrouve son siège pendant 24 h ;
  - un invité a 3 min.
- **Les salles d'attente sont perdues** : elles ne sont qu'en mémoire.
- **Ce que voient les joueurs :** une coupure de quelques secondes à une minute pendant le démarrage du nouveau conteneur, sans explication.
- **À vérifier sur Railway :** le chevauchement des déploiements. Pendant un chevauchement, deux instances pourraient servir la même partie ; il faut une seule réplique et aucun chevauchement.

### Proposition à coût nul

1. **Sauvegarder aussi les salles d'attente dans la base existante** :
   - option A, une table `waiting_rooms` (code, jeu, options, sièges, expiration) ;
   - option B, la ligne `games` existante avec un statut `waiting`.

   Au démarrage, on les restaure avec leur expiration de 15 min. C'est une migration ; elle ne sera appliquée en production qu'avec votre accord.

2. **Bandeau de redémarrage.**
   - Sur `SIGTERM`, le serveur envoie `server_restarting { etaSeconds: 60 }` à tous, puis vide les sauvegardes.
   - Le client affiche « Mise à jour dans 1 min, la partie reprendra seule » et se reconnecte seul, avec un délai croissant et de la gigue.
   - Les sièges sont gardés : le délai de grâce compte à partir du redémarrage, pas de la coupure.
3. **Test :** un redémarrage du serveur en pleine partie, à 2 navigateurs et en Ludo à 4, sera fait à chaque lot qui touche au réseau.

## 4. Version du protocole

**But :** un client ancien qui parle à un serveur neuf doit au moins afficher « Nouvelle version, recharge la page », sans perdre sa partie.

- **Une constante `PROTOCOL_VERSION`** (entier) dans `packages/protocol`. Le client l'envoie dans l'URL de la WebSocket (`?v=2`).
- **Clients d'avant ce changement** : ils n'envoient pas `v`. Le serveur les traite comme `v=1`.
  - S'il ne peut plus les servir, il leur répond avec un message qu'ils comprennent déjà, `{ type: 'error', code: 'server-error', message: 'Nouvelle version, recharge la page.' }`.
  - Il **garde le siège** : la connexion compte comme une déconnexion ordinaire, avec son délai de grâce.
  - Après rechargement, le nouveau client reprend la partie grâce à son jeton.
- **Clients suivants :**
  - un code d'erreur dédié, `outdated-client`, déclenche un bandeau avec un bouton « Recharger » ;
  - le client **ignore les messages de type inconnu** au lieu d'échouer, pour que les ajouts compatibles n'imposent pas de changer de version.
- **Service worker (lot 6)** : le nom du cache contient `PROTOCOL_VERSION`. Une version qui change vide l'ancien cache au rechargement.
- **Tests :**
  - un client `v=1` simulé reçoit le message attendu et garde son siège ;
  - un client à jour n'est pas gêné.

## 5. Services externes : vérifiés, aucun utilisé à ce stade

| Service                                        | Offre gratuite (source)                                                                                                                                                                                                                                                           | Carte bancaire                                                                                                  | Risque de facture                              | Avis                                                                                                                              |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **STUN Google** `stun.l.google.com:19302`      | Public, sans compte                                                                                                                                                                                                                                                               | Non                                                                                                             | Aucun                                          | Oui, en premier                                                                                                                   |
| **STUN Cloudflare** `stun.cloudflare.com:3478` | « free and unlimited » ([FAQ](https://developers.cloudflare.com/realtime/turn/faq/))                                                                                                                                                                                              | Sans compte                                                                                                     | Aucun                                          | Oui, en secours                                                                                                                   |
| **TURN Open Relay (Metered)**                  | **20 Go/mois**, ports 80 et 443, TURNS, TCP et UDP. Compte gratuit et clé d'API. API REST qui fournit des identifiants ([page](https://www.metered.ca/tools/openrelay/))                                                                                                          | Non demandée sur la page (à confirmer à l'inscription)                                                          | Aucun annoncé ; au-delà du quota, relais coupé | **Recommandé**, si vous créez le compte vous-même                                                                                 |
| **TURN ExpressTURN**                           | **1 000 Go/mois**, mais seulement le port 3478 en TCP et UDP sur l'offre gratuite ([page](https://www.expressturn.com/))                                                                                                                                                          | Non précisé (à confirmer)                                                                                       | Aucun annoncé                                  | Secours possible. Le port 3478 est souvent bloqué en entreprise ou à l'école                                                      |
| **TURN Cloudflare Realtime**                   | 1 000 Go/mois, puis **0,05 $/Go facturés** ([tarifs](https://developers.cloudflare.com/realtime/sfu/platform/pricing/))                                                                                                                                                           | Non vérifié                                                                                                     | **Oui, au-delà du quota**                      | **Écarté** : contraire à « aucune dépendance qui peut facturer »                                                                  |
| **coturn auto-hébergé**                        | Gratuit en logiciel, mais il faut un VPS                                                                                                                                                                                                                                          | Selon l'hébergeur (Oracle Always Free demande en général une carte pour vérifier l'identité, non revérifié ici) | Celui du VPS                                   | Seulement si vous avez **déjà** un VPS. Il faut ouvrir UDP 3478 et 49152–65535, avoir un certificat TLS et faire les mises à jour |
| **Web Push (VAPID)**                           | Les navigateurs livrent gratuitement par leur propre service (FCM pour Chrome, autopush pour Firefox, Apple pour Safari). La [tarification Firebase](https://firebase.google.com/pricing) classe Cloud Messaging « No-cost ». Avec VAPID, aucun compte Firebase n'est nécessaire. | Non                                                                                                             | Aucun                                          | Possible ; la paire de clés VAPID irait en variable d'environnement Railway. À confirmer avant le lot 3                           |

### Volume de voix (Opus mono 24 à 32 kb/s, environ 40 kb/s avec les en-têtes)

- Maillage à 4 : chaque joueur envoie 3 flux et en reçoit 3, soit **~240 kb/s, ~110 Mo/h par joueur**.
- Mode économie (Opus à 16 kb/s) : ~65 Mo/h par joueur.
- **Relais TURN** (seulement quand le pair-à-pair échoue, souvent 10 à 20 % des liaisons) :
  - pire cas, les 4 joueurs relayés : ~0,4 Go/h, donc **20 Go font ~50 h** ;
  - cas courant, un joueur relayé : ~0,1 Go/h, donc ~200 h.
- **Quand le quota est atteint**, la voix se coupe proprement (« Vocal indisponible, le chat reste ouvert »). Il n'y a pas de facture.

### Identifiants TURN

- La clé d'API reste **côté serveur**, en variable d'environnement Railway.
- Le serveur obtient des identifiants **temporaires** (Open Relay les fournit par son API) et ne les remet qu'aux joueurs **connectés à un compte** qui ont accepté le vocal, après l'avertissement sur l'adresse IP.
- Rien dans le dépôt ni dans le code client.

## 6. Plan court

Une branche par lot, avec des tests, des captures avant/après, et votre validation entre chaque lot.

| Lot | Contenu principal                                                                                                                                                                                                                                                                                              | Points à trancher                |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| 1   | Identifiant par onglet et test à deux onglets. Plus d'appels protégés pour les invités. Textes. Déconnexion et inactivité selon le mode. Premier clic des échecs ignoré. Proposition de nulle. Actions idempotentes avec un identifiant d'action. Version du protocole et bandeau de redémarrage (§ 3 et § 4). | —                                |
| 2   | Lisibilité du Ludo : plateau orienté vers chaque joueur, pions jouables surlignés, coup automatique s'il n'y en a qu'un, piles, prises animées, bug du 6, journal des coups, dé partagé tiré par le serveur avec graine révélée, aperçu du trajet.                                                             | —                                |
| 3   | Présence : bandeaux joueurs, pastilles, qualité du réseau, heure locale sur option. Latence p95. Pendules. Alerte de tour. Salle d'attente (couleur, « Lancer la partie », partage, Open Graph, verrou et exclusion). Fin de partie (revanche, belle, PGN).                                                    | Web Push (§ 5)                   |
| 4   | Chat texte et réactions, phrases toutes faites (dont des phrases en wolof que vous validerez), consentement, limites de débit, sourdine et signalement.                                                                                                                                                        | Durée de conservation à proposer |
| 5   | Voix WebRTC en maillage : STUN, TURN avec identifiants temporaires, comptes seulement, avec consentement explicite et avertissement IP. Réglages Opus, appuyer pour parler, test du micro, dégradation par pair.                                                                                               | **Choix du TURN**                |
| 6   | Réseau : `events[]` et séquence réutilisés, deltas, reconnexion avec gigue, mode économie de données, service worker lié à la version, tests de réseau simulé, test de charge k6 **en local** sur 50 salles.                                                                                                   | —                                |
| 7   | Observabilité gratuite : journaux structurés sans donnée personnelle, page d'administration.                                                                                                                                                                                                                   | —                                |
| 8   | Seulement après validation des lots 1 à 7.                                                                                                                                                                                                                                                                     | —                                |

## 7. Décisions attendues de votre part

1. **Plan Railway** : confirmez-vous qu'il s'agit du plan Free (page _Plans_) ? Si oui, il n'y a pas de facture possible. On reste en région `iad`.
2. **TURN** : Open Relay (20 Go, ports 80/443, compte gratuit **créé par vous**), ExpressTURN (1 000 Go, port 3478 seulement), ou un VPS que vous avez déjà pour coturn ?
3. **Redémarrage** : sauvegarder les salles d'attente en base (une migration) et afficher le bandeau « Mise à jour dans 1 min » ?
4. **Maquette** de l'écran de partie en ligne (`docs/en-ligne/maquette.html`) : la disposition vous convient-elle ?

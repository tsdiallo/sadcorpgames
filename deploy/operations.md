# Exploitation de SadCorpGames

## Avant la mise en production

Le workflow de tests démarre une base PostgreSQL jetable. Vérifier la compilation des deux applications et les tests avant de fusionner. La CI seule ne bloque pas la fusion. Configurer la protection de branche si nécessaire.

Le fichier railway.toml cible le service jeux qui utilise ce dépôt. Au déploiement, Railway attend un HTTP 200 sur /ready pendant 90 secondes au maximum. La sonde vérifie PostgreSQL. /health reste disponible pour contrôler le processus. En cas de retour à une ancienne version dépourvue de /ready, rétablir /health dans la configuration du déploiement.

Après SIGTERM, le serveur dispose par défaut de 10 secondes pour terminer ses écritures. Garder le délai Railway supérieur à SHUTDOWN_TIMEOUT_MS (exprimé en millisecondes), actuellement 15 secondes côté Railway. Tester en préproduction en jouant un coup puis en redémarrant le service. Contrôler la reprise du dernier coup et les journaux d'arrêt.

## Surveillance

Une fois le workflow operations.yml sur main et Actions activé, GitHub vérifie /health aux minutes 13 et 43. Après le premier déploiement réussi, définir HEALTH_URL sur l'URL HTTPS complète de /ready pour inclure la base. Activer les notifications d'échec Actions pour les personnes d'astreinte. Les tâches planifiées peuvent être retardées et ne remplacent pas un suivi en temps réel.

## Exports PostgreSQL chiffrés

Le workflow est désactivé pour les exports tant que BACKUP_ENABLED ne vaut pas true. Aucun secret de production ne doit être commité. L'export transite par un runner GitHub, puis GitHub conserve uniquement le fichier chiffré pendant 28 jours au maximum. Valider cet hébergement et les coûts de stockage et de trafic avant activation.

1. Générer une paire de clés hors ligne avec age-keygen. Conserver la clé privée dans un coffre indépendant et mettre uniquement la clé publique dans la variable Actions AGE_RECIPIENT.
2. Créer un compte PostgreSQL de sauvegarde avec accès en lecture aux données nécessaires. Enregistrer son URL accessible depuis le runner, avec TLS requis, dans le secret Actions BACKUP_DATABASE_URL. Ne pas utiliser une adresse privée Railway depuis un runner public. Si la connexion sécurisée est indisponible, laisser les exports désactivés.
3. Définir la variable Actions BACKUP_ENABLED à true. Déclencher manuellement le workflow sur main et contrôler le job backup. Ensuite, export quotidien à 03 h 27 UTC. Une exécution verte du seul job health ne confirme aucune sauvegarde.
4. Télécharger et extraire l'artefact puis tester mensuellement la restauration dans une base vide isolée sans accès aux services de production. Utiliser PostgreSQL 18 pour lire cette archive. Ne jamais viser la base source.

```bash
set -eo pipefail
age -d -i "$AGE_KEY_FILE" jeux.dump.age |
  pg_restore --exit-on-error --single-transaction --no-owner --no-acl --dbname="$RESTORE_TEST_URL"
```

Vérifier le nombre de parties, le registre des gains et les migrations. Les rôles PostgreSQL et les secrets Railway ne sont pas inclus. Le premier test de restauration réussi valide la chaîne de sauvegarde.

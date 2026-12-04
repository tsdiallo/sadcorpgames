# Licences des fichiers de cosmétiques

Chaque fichier placé dans `packages/cosmetics/assets/` (modèle glTF, texture, son, voix) doit avoir
une ligne dans le tableau ci-dessous. Un test fait échouer la CI si un fichier n'y figure pas, si
une ligne désigne un fichier absent, ou si la licence n'est pas l'une de : `CC0-1.0`, `CC-BY-4.0`,
`MIT`, `OFL-1.1`. Les licences NC (non commercial), ND (pas de modification) et « usage
personnel » sont refusées. Pour une voix de synthèse, la licence est celle du **modèle de voix**,
vérifiée voix par voix.

| Fichier | Licence | Auteur | Source |
| ------- | ------- | ------ | ------ |

Aucun fichier pour l'instant : tous les cosmétiques sont générés par le code du dépôt (GPL-3.0).

## Code tiers utilisé pour le rendu (pas un fichier d'`assets/`)

- **RoomEnvironment** (Three.js, licence MIT) : environnement lumineux de studio calculé dans le
  navigateur pour les reflets des finitions (`apps/web/src/scene/skin-material.ts`). Aucune image.

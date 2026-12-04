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

- **Fraunces** (The Fraunces Project Authors, licence **OFL-1.1**) : police des titres du site
  (Lot 2bis-b), graisse 600, jeu latin, 18 Ko, servie depuis `apps/web/public/fonts/` (aucun appel
  à un service de polices). Source : paquet `@fontsource/fraunces` 5.3.0. Licence :
  `licenses/fraunces.OFL.txt`.

- **qrcode-generator** 2.0.4 (Kazuhiko Arase, licence MIT) : QR code du lien de la salle
  d'attente (Lot 2b), dessiné en SVG dans le navigateur. Chargé seulement à l'affichage du QR
  code. Notice : `licenses/qrcode-generator.LICENSE.txt`, copiée dans `dist/licenses/` au build.

- **RoomEnvironment** (Three.js, licence MIT) : environnement lumineux de studio calculé dans le
  navigateur pour les reflets des finitions (`apps/web/src/scene/skin-material.ts`). Aucune image.

## Voix (Lot 5) : aucun fichier distribué

- Les packs Commentateur, Robot et Griot sont lus par la **synthèse vocale du navigateur**
  (`speechSynthesis`), avec les voix déjà installées sur l'appareil du joueur. Le dépôt ne
  contient et ne télécharge aucun enregistrement ni modèle de voix ; aucun service de voix en
  ligne n'est appelé. Le bip du Robot et les leitmotivs sont générés par WebAudio.
- « Ma voix » : enregistrements faits par le joueur, gardés dans le navigateur (IndexedDB), jamais
  envoyés ni inclus dans le dépôt.
- Si un jour des voix pré-enregistrées sont ajoutées dans `packages/cosmetics/assets/`, chacune
  aura sa ligne dans le tableau ci-dessus, avec la licence du modèle de voix vérifiée.

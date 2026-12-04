import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * Conserve les notices de licence des bibliothèques embarquées dans le bundle
 * (chess.js BSD-2-Clause, Three.js MIT) : elles sont copiées dans dist/licenses/.
 */
function thirdPartyLicenses(packages: string[]): Plugin {
  return {
    name: 'third-party-licenses',
    apply: 'build',
    generateBundle() {
      for (const pkg of packages) {
        // Certains paquets n'exposent pas package.json dans leur champ "exports" :
        // on cherche le dossier du paquet dans les node_modules de l'app puis de la racine.
        // Paquet sans fichier LICENSE (licence dans l'en-tête du code) : notice gardée dans
        // licenses/ à la racine du dépôt.
        const candidates = [
          ...[here, join(here, '..', '..')].map((d) => join(d, 'node_modules', pkg, 'LICENSE')),
          join(here, '..', '..', 'licenses', `${pkg}.LICENSE.txt`),
        ];
        const file = candidates.find((f) => existsSync(f));
        if (!file) this.error(`Licence introuvable pour ${pkg}`);
        this.emitFile({
          type: 'asset',
          fileName: `licenses/${pkg.replace(/[^a-z0-9.-]/gi, '_')}.LICENSE.txt`,
          source: readFileSync(file, 'utf8'),
        });
      }
    },
  };
}

/**
 * appType 'spa' (valeur par défaut, rendue explicite) : en dev comme en `vite preview`,
 * toute route inconnue (/chess, /ludo…) renvoie index.html. Un rechargement ne donne donc pas de 404.
 * Pour un autre hébergement statique, configurer la même réécriture vers /index.html (voir README).
 */
/**
 * Isolation cross-origin (bonus Stockfish multi-thread) : COOP + COEP rendent
 * SharedArrayBuffer disponible. Mêmes en-têtes que le serveur de jeu (apps/server/src/static.ts).
 * Toutes les ressources de l'app sont servies par la même origine : rien n'est bloqué.
 */
const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  appType: 'spa',
  plugins: [thirdPartyLicenses(['chess.js', 'three', 'qrcode-generator'])],
  build: {
    target: 'es2022',
    sourcemap: true,
    // Three.js seul pèse ~600 ko non compressés ; il n'est chargé qu'à l'entrée dans un jeu.
    chunkSizeWarningLimit: 800,
  },
  // Développement : le WebSocket /ws et l'API /api (comptes) sont relayés vers le serveur de jeu
  // (npm run server, port 8080). Le cookie de session reste ainsi sur la même origine.
  server: {
    host: true,
    headers: isolationHeaders,
    proxy: {
      '/ws': { target: 'ws://localhost:8080', ws: true },
      '/api': { target: 'http://localhost:8080', changeOrigin: false },
    },
  },
  preview: {
    host: true,
    headers: isolationHeaders,
    proxy: {
      '/ws': { target: 'ws://localhost:8080', ws: true },
      '/api': { target: 'http://localhost:8080', changeOrigin: false },
    },
  },
});

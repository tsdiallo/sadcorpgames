// Copie le moteur Stockfish (stockfish@19.0.1) dans public/stockfish/ : la variante lite-single
// (utilisée partout) et la variante lite multi-thread (bonus, niveau Expert sur page isolée).
// Lancé automatiquement après `npm install` (postinstall) et avant `dev` / `build`
// (predev, prebuild). Idempotent : ne recopie que si la taille ou la date diffère.
//
// Fichiers copiés : le .js et le .wasm côte à côte (le .js charge le .wasm voisin),
// plus la licence GPL-3.0 du moteur.
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const EXPECTED_VERSION = '19.0.1';
const FILES = [
  ['bin/stockfish-19-lite-single.js', 'stockfish-19-lite-single.js'],
  ['bin/stockfish-19-lite-single.wasm', 'stockfish-19-lite-single.wasm'],
  ['bin/stockfish-19-lite.js', 'stockfish-19-lite.js'],
  ['bin/stockfish-19-lite.wasm', 'stockfish-19-lite.wasm'],
  ['Copying.txt', 'COPYING.txt'],
];

const here = dirname(fileURLToPath(import.meta.url));
const target = join(here, '..', 'public', 'stockfish');

// Le paquet est hoisté à la racine par les npm workspaces ; on cherche aussi localement.
const require = createRequire(import.meta.url);
const candidates = [
  join(here, '..', 'node_modules', 'stockfish'),
  join(here, '..', '..', '..', 'node_modules', 'stockfish'),
];
const source = candidates.find((dir) => existsSync(join(dir, 'package.json')));
if (!source) {
  console.error('[stockfish] paquet « stockfish » introuvable : lance `npm install`.');
  process.exit(1);
}

const { version } = require(join(source, 'package.json'));
if (version !== EXPECTED_VERSION) {
  console.error(`[stockfish] version ${version} trouvée, ${EXPECTED_VERSION} attendue.`);
  process.exit(1);
}

mkdirSync(target, { recursive: true });
let copied = 0;
for (const [from, to] of FILES) {
  const src = join(source, from);
  const dst = join(target, to);
  const s = statSync(src);
  if (existsSync(dst)) {
    const d = statSync(dst);
    if (d.size === s.size && d.mtimeMs >= s.mtimeMs) continue;
  }
  copyFileSync(src, dst);
  copied++;
}
console.log(
  `[stockfish] ${copied ? `${copied} fichier(s) copié(s)` : 'à jour'} dans public/stockfish/`,
);

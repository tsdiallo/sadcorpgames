// Assemble le serveur en un seul fichier (dist/server.mjs) avec ses paquets internes,
// pour une image Docker minimale. Format ESM (attente de premier niveau au démarrage) ;
// `require` est recréé pour les dépendances CommonJS qui en ont besoin (ws, pg).
//
// Les notices de licence de chaque paquet tiers embarqué sont copiées dans dist/licenses/
// (liste tirée du métafichier d'esbuild), avec celle du module natif Argon2 (externe).
//
// Les données des cosmétiques (manifestes JSON, saisons, fichiers d'assets et leurs licences) sont
// copiées dans dist/cosmetics/ : le serveur les lit au démarrage, à côté de server.mjs.
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const NATIVE = '@node-rs/argon2';

const result = await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/server.mjs',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  metafile: true,
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
  external: [
    // Dépendances natives optionnelles de `ws` et `pg` : absentes, repli en JavaScript pur.
    'bufferutil',
    'utf-8-validate',
    'pg-native',
    // Argon2id : module natif (binaire par plateforme), installé à côté du bundle dans l'image.
    NATIVE,
  ],
  logLevel: 'info',
});

// --- Données des cosmétiques ----------------------------------------------------------------------
const cosmeticsSrc = join(here, '..', '..', 'packages', 'cosmetics');
const cosmeticsOut = join(here, 'dist', 'cosmetics');
mkdirSync(cosmeticsOut, { recursive: true });
cpSync(join(cosmeticsSrc, 'manifests'), join(cosmeticsOut, 'manifests'), { recursive: true });
copyFileSync(join(cosmeticsSrc, 'seasons.json'), join(cosmeticsOut, 'seasons.json'));
if (existsSync(join(cosmeticsSrc, 'assets'))) {
  cpSync(join(cosmeticsSrc, 'assets'), join(cosmeticsOut, 'assets'), { recursive: true });
}
copyFileSync(
  join(here, '..', '..', 'ASSETS_LICENCES.md'),
  join(cosmeticsOut, 'ASSETS_LICENCES.md'),
);
console.log(
  `[cosmétiques] ${readdirSync(join(cosmeticsOut, 'manifests')).length} manifestes copiés dans dist/cosmetics/`,
);

// --- Notices de licence des paquets embarqués --------------------------------------------------
const packages = new Set([NATIVE]);
for (const input of Object.keys(result.metafile.inputs)) {
  const m = /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(input.replaceAll('\\', '/'));
  if (m?.[1]) packages.add(m[1]);
}
const roots = [join(here, 'node_modules'), join(here, '..', '..', 'node_modules')];
const outDir = join(here, 'dist', 'licenses');
mkdirSync(outDir, { recursive: true });
const summary = [];
for (const pkg of [...packages].sort()) {
  const dir = roots.map((r) => join(r, pkg)).find((d) => existsSync(join(d, 'package.json')));
  if (!dir) continue;
  const meta = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.|$)/i.test(f));
  const safe = pkg.replace(/[^a-z0-9.-]/gi, '_');
  if (file) copyFileSync(join(dir, file), join(outDir, `${safe}.LICENSE.txt`));
  summary.push(
    `${pkg}@${meta.version} — ${meta.license ?? 'licence non déclarée'}${file ? '' : ' (fichier de licence absent du paquet)'}`,
  );
}
writeFileSync(
  join(outDir, 'README.txt'),
  `Paquets tiers embarqués dans server.mjs :\n${summary.join('\n')}\n`,
);
console.log(`[licences] ${summary.length} paquets tiers, notices dans dist/licenses/`);

// Assemble le serveur en un seul fichier (dist/server.cjs) avec ses paquets internes,
// pour une image Docker minimale. Format CommonJS : la bibliothèque `ws` charge ses
// dépendances optionnelles avec require().
import { build } from 'esbuild';

await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/server.cjs',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  sourcemap: true,
  // Dépendances natives optionnelles de `ws` : absentes, `ws` se rabat sur du JavaScript pur.
  external: ['bufferutil', 'utf-8-validate'],
  logLevel: 'info',
});

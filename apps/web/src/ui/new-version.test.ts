import { describe, expect, it } from 'vitest';
import { entryScriptOf, isNewVersion } from './new-version';

const page = (name: string): string =>
  `<!doctype html><head><script type="module" crossorigin src="/assets/index-${name}.js"></script>` +
  `<link rel="modulepreload" href="/assets/rolldown-runtime-x.js"></head>`;

describe('avis de nouvelle version', () => {
  it('lit le script principal de la page', () => {
    expect(entryScriptOf(page('BLmTAk8C'))).toBe('/assets/index-BLmTAk8C.js');
    expect(entryScriptOf('<script type="module" src="/src/main.ts"></script>')).toBeNull();
  });

  it('nouvelle version seulement si les deux noms sont connus et différents', () => {
    expect(isNewVersion('/assets/index-a.js', '/assets/index-b.js')).toBe(true);
    expect(isNewVersion('/assets/index-a.js', '/assets/index-a.js')).toBe(false);
    expect(isNewVersion('/assets/index-a.js', null)).toBe(false);
    expect(isNewVersion(null, '/assets/index-b.js')).toBe(false);
  });
});

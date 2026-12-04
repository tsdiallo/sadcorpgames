import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALLOWED_LICENCES, seasonSchema, type Manifest, type Season } from './schema';
import { validateManifest } from './validate';

/** Racine du paquet (manifests/, assets/, seasons.json, ASSETS_LICENCES.md à la racine du dépôt). */
export const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
export const MANIFESTS_DIR = join(PACKAGE_DIR, 'manifests');
export const ASSETS_DIR = join(PACKAGE_DIR, 'assets');
export const LICENCES_FILE = join(PACKAGE_DIR, '..', '..', 'ASSETS_LICENCES.md');

export function loadSeasons(file = join(PACKAGE_DIR, 'seasons.json')): Season[] {
  return seasonSchema.array().parse(JSON.parse(readFileSync(file, 'utf8')));
}

export interface LicenceEntry {
  file: string;
  licence: string;
  author: string;
  source: string;
}

/** Lit le tableau de ASSETS_LICENCES.md : | Fichier | Licence | Auteur | Source |. */
export function readLicences(file = LICENCES_FILE): LicenceEntry[] {
  if (!existsSync(file)) return [];
  const rows = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim().startsWith('|'))
    .map((l) =>
      l
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((c) => c.trim().replace(/^`|`$/g, '')),
    );
  // Ligne d'en-tête et séparateur exclus.
  return rows
    .filter((r) => r[0] && r[0] !== 'Fichier' && !/^-+$/.test(r[0].replace(/:/g, '')))
    .map(([file = '', licence = '', author = '', source = '']) => ({
      file,
      licence,
      author,
      source,
    }));
}

/** Tous les fichiers sous `assets/` (chemins relatifs, séparateur /). */
export function listAssetFiles(dir = ASSETS_DIR): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(relative(dir, p).split(sep).join('/'));
    }
  };
  walk(dir);
  return out.sort();
}

export interface LoadResult {
  manifests: Manifest[];
  /** Manifestes refusés : signalés, jamais fatals (le serveur démarre sans eux). */
  rejected: { file: string; errors: string[] }[];
}

/** Charge et valide tous les manifestes d'un dossier. Ne lève jamais d'exception. */
export function loadManifests(dir = MANIFESTS_DIR): LoadResult {
  const result: LoadResult = { manifests: [], rejected: [] };
  let seasons: Season[] = [];
  try {
    seasons = loadSeasons();
  } catch (e) {
    result.rejected.push({ file: 'seasons.json', errors: [String(e)] });
  }
  const licensed = new Set(readLicences().map((l) => l.file));
  const seen = new Set<string>();
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()) {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    } catch (e) {
      result.rejected.push({ file, errors: [`JSON illisible : ${String(e)}`] });
      continue;
    }
    const r = validateManifest(raw, {
      fileId: file.slice(0, -'.json'.length),
      seasons,
      licensedAssets: licensed,
    });
    if (!r.ok) {
      result.rejected.push({ file, errors: r.errors });
    } else if (seen.has(r.manifest.id)) {
      result.rejected.push({ file, errors: [`identifiant en double « ${r.manifest.id} »`] });
    } else {
      seen.add(r.manifest.id);
      result.manifests.push(r.manifest);
    }
  }
  return result;
}

/**
 * Contrôle des licences (CI) : chaque fichier de `assets/` a une entrée dans ASSETS_LICENCES.md,
 * avec une licence autorisée (CC0, CC-BY, MIT, OFL), un auteur et une source ; chaque entrée
 * désigne un fichier présent. Les licences NC, ND ou « usage personnel » sont refusées.
 */
export function checkLicences(
  files: readonly string[],
  entries: readonly LicenceEntry[],
  allowed: readonly string[] = ALLOWED_LICENCES,
): string[] {
  const errors: string[] = [];
  const byFile = new Map(entries.map((e) => [e.file, e]));
  for (const f of files) {
    if (f.split('/').some((part) => part.startsWith('.'))) continue; // .gitkeep, fichiers cachés
    const e = byFile.get(f);
    if (!e) errors.push(`${f} : absent de ASSETS_LICENCES.md`);
  }
  for (const e of entries) {
    if (!files.includes(e.file)) errors.push(`${e.file} : listé mais introuvable dans assets/`);
    if (!allowed.includes(e.licence)) errors.push(`${e.file} : licence « ${e.licence} » refusée`);
    if (!e.author) errors.push(`${e.file} : auteur manquant`);
    if (!e.source) errors.push(`${e.file} : source manquante`);
  }
  return errors;
}

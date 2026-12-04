import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { budgetLimits } from './budgets';
import { checkLicences, listAssetFiles, loadManifests, loadSeasons, readLicences } from './node';
import { contrast, qualityWarnings } from './quality';
import type { Manifest } from './schema';
import { validateManifest } from './validate';

const { manifests, rejected } = loadManifests();
const seasons = loadSeasons();
const byId = (id: string): Manifest => {
  const m = manifests.find((x) => x.id === id);
  if (!m) throw new Error(`manifeste ${id} introuvable`);
  return m;
};
/** Copie modifiable d'un manifeste valide, pour fabriquer des cas invalides. */
const copy = (id: string): Record<string, unknown> =>
  JSON.parse(JSON.stringify(byId(id))) as Record<string, unknown>;
const errorsOf = (raw: unknown, fileId?: string): string[] => {
  const r = validateManifest(raw, {
    seasons,
    licensedAssets: new Set(),
    ...(fileId ? { fileId } : {}),
  });
  return r.ok ? [] : r.errors;
};

describe('manifestes du catalogue', () => {
  it('les 57 manifestes sont valides, sans doublon', () => {
    expect(rejected).toEqual([]);
    expect(manifests).toHaveLength(57);
    expect(new Set(manifests.map((m) => m.id)).size).toBe(57);
  });

  it('ordre d’affichage unique', () => {
    expect(new Set(manifests.map((m) => m.order)).size).toBe(manifests.length);
  });

  it('chaque emplacement a exactement un objet de base, gratuit', () => {
    const defaults = manifests.filter((m) => m.isDefault);
    expect(new Set(defaults.map((m) => m.category)).size).toBe(defaults.length);
    for (const d of defaults) expect(d.price).toEqual({ jetons: 0, eclats: null });
  });

  it('chaque Légendaire a un leitmotiv de 3 notes, tous différents', () => {
    const legendaries = manifests.filter((m) => m.rarity === 'legendaire');
    expect(legendaries.length).toBeGreaterThan(0);
    const motifs = legendaries.map((m) => m.leitmotiv?.notes.join(' '));
    expect(motifs.every((x) => x !== undefined)).toBe(true);
    expect(new Set(motifs).size).toBe(legendaries.length);
    for (const m of manifests.filter((x) => x.rarity !== 'legendaire')) {
      expect(m.leitmotiv, m.id).toBeUndefined();
    }
  });

  it('chaque effet a un comportement en mode réduit', () => {
    for (const m of manifests) {
      for (const event of Object.keys(m.effects)) expect(m.reduced, m.id).toHaveProperty(event);
    }
  });

  it('les effets tiennent dans le budget de particules', () => {
    for (const m of manifests) {
      if (m.look.slot === 'aura' || m.look.slot === 'trail' || m.look.slot === 'finisher') {
        expect(m.look.particles.count).toBeLessThanOrEqual(
          budgetLimits(m.category, m.rarity).particles,
        );
      }
    }
  });
});

describe('validateur', () => {
  it('refuse un identifiant différent du nom de fichier', () => {
    expect(errorsOf(copy('aura-couronne'), 'aura-autre')).toEqual([
      'id « aura-couronne » différent du nom de fichier « aura-autre »',
    ]);
  });

  it('refuse un champ inconnu (faute de frappe)', () => {
    const raw = { ...copy('aura-couronne'), rarete: 'rare' };
    expect(errorsOf(raw)[0]).toMatch(/rarete/);
  });

  it('refuse une couleur mal écrite', () => {
    const raw = copy('default-chess-board');
    (raw.look as Record<string, unknown>).light = 'beige';
    expect(errorsOf(raw).join()).toMatch(/look\.light/);
  });

  it('refuse un look qui ne correspond pas à l’emplacement', () => {
    const raw = { ...copy('aura-couronne'), category: 'trail' };
    expect(errorsOf(raw).join()).toMatch(/différent de category/);
  });

  it('refuse une saison inconnue', () => {
    const raw = { ...copy('aura-couronne'), season: 'printemps-2030' };
    expect(errorsOf(raw)).toContain('saison inconnue « printemps-2030 »');
  });

  it('refuse un objet payant vendu en Jetons', () => {
    const raw = { ...copy('aura-couronne'), price: { jetons: 3000, eclats: 900 } };
    expect(errorsOf(raw)).toContain('objet payant : prix en Éclats seulement');
  });

  it('refuse un budget dépassé', () => {
    const raw = copy('aura-couronne');
    (raw.budget as Record<string, number>).drawCalls = 5;
    expect(errorsOf(raw).join()).toMatch(/budget\.drawCalls 5 au-delà de 2/);
  });

  it('refuse un effet sans comportement en mode réduit', () => {
    const raw = { ...copy('aura-couronne'), reduced: {} };
    expect(errorsOf(raw)).toContain('effet onCapture sans comportement en mode réduit');
  });

  it('refuse des veines (kintsugi) sans l’effet de prise qui va avec, et l’inverse', () => {
    const raw = copy('set-kintsugi');
    raw.effects = {};
    raw.reduced = {};
    expect(errorsOf(raw)).toContain(
      'veines (kintsugi) et effet onCapture « kintsugi » vont ensemble',
    );
    const plain = copy('set-staunton-laque');
    plain.effects = { onCapture: { preset: 'kintsugi' } };
    plain.reduced = { onCapture: 'static' };
    expect(errorsOf(plain)).toContain(
      'veines (kintsugi) et effet onCapture « kintsugi » vont ensemble',
    );
  });

  it('refuse des veines sur des pions de Ludo', () => {
    const raw = copy('tokens-cauris');
    (raw.look as { mat: Record<string, unknown> }).mat.veins = '#e0b040';
    expect(errorsOf(raw)).toContain('veines (kintsugi) réservées aux pièces d’échecs');
  });

  it('refuse un grain ou un motif inconnu', () => {
    const raw = copy('set-bois-ivoire');
    (raw.look as { white: { grain: { kind: string } } }).white.grain.kind = 'tartan';
    expect(errorsOf(raw).join()).toMatch(/look\.white\.grain\.kind/);
    const board = copy('board-bogolan');
    (board.look as { motif: { kind: string } }).motif.kind = 'logo';
    expect(errorsOf(board).join()).toMatch(/look\.motif\.kind/);
  });

  it('refuse un fichier non déclaré dans ASSETS_LICENCES.md', () => {
    const raw = {
      ...copy('aura-couronne'),
      assets: ['sons/couronne.ogg'],
      licence: { type: 'assets', licences: ['CC0-1.0'] },
    };
    expect(errorsOf(raw)).toContain('fichier « sons/couronne.ogg » absent de ASSETS_LICENCES.md');
  });

  it('refuse une licence non autorisée (NC, ND…)', () => {
    const raw = {
      ...copy('aura-couronne'),
      assets: ['a.ogg'],
      licence: { type: 'assets', licences: ['CC-BY-NC-4.0'] },
    };
    expect(errorsOf(raw).join()).toMatch(/licence/);
  });
});

describe('règles de qualité (bible visuelle)', () => {
  it('contraste WCAG : Solstice franc, noir sur blanc maximal', () => {
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrast('#e8f1f8', '#3b5778')).toBeGreaterThan(6);
  });

  it('aucun nouvel avertissement : seuls les objets existants connus en ont', () => {
    // Objets existants hors règles, à reprendre au Lot 2 (aucun nouvel objet ne s'ajoute ici).
    // Contrastes mesurés : bois clair 2,41 ; classique 2,97 ; sable d'été 3,15 ; bois sombre 3,64.
    const KNOWN: Record<string, string[]> = {
      'board-bois-clair': ['contraste-cases'],
      'board-bois-sombre': ['contraste-cases'],
      'board-sable-ete': ['contraste-cases'],
      'default-chess-board': ['contraste-cases'],
    };
    const found: Record<string, string[]> = {};
    for (const m of manifests) {
      const w = qualityWarnings(m);
      if (w.length) found[m.id] = w.map((x) => x.rule);
    }
    expect(found).toEqual(KNOWN);
  });
});

describe('licences des fichiers (ASSETS_LICENCES.md)', () => {
  it('chaque fichier de assets/ est déclaré avec une licence autorisée', () => {
    expect(checkLicences(listAssetFiles(), readLicences())).toEqual([]);
  });

  it('un fichier ajouté sans entrée fait échouer le contrôle', () => {
    expect(checkLicences(['textures/bois.png'], [])).toEqual([
      'textures/bois.png : absent de ASSETS_LICENCES.md',
    ]);
  });

  it('une licence NC ou un auteur manquant fait échouer le contrôle', () => {
    const dir = mkdtempSync(join(tmpdir(), 'licences-'));
    const file = join(dir, 'ASSETS_LICENCES.md');
    writeFileSync(
      file,
      [
        '| Fichier | Licence | Auteur | Source |',
        '| --- | --- | --- | --- |',
        '| `sons/gong.ogg` | CC-BY-NC-4.0 |  | https://exemple.invalid/gong |',
      ].join('\n'),
    );
    expect(checkLicences(['sons/gong.ogg'], readLicences(file))).toEqual([
      'sons/gong.ogg : licence « CC-BY-NC-4.0 » refusée',
      'sons/gong.ogg : auteur manquant',
    ]);
  });
});

import { budgetLimits } from './budgets';
import { manifestSchema, type Manifest, type Season } from './schema';

export interface ValidationContext {
  /** Nom du fichier sans extension : doit être l'identifiant. */
  fileId?: string;
  seasons: readonly Season[];
  /** Fichiers déclarés dans ASSETS_LICENCES.md (chemins relatifs à `assets/`). */
  licensedAssets?: ReadonlySet<string>;
}

export type ValidationResult =
  { ok: true; manifest: Manifest } | { ok: false; id: string; errors: string[] };

/** Valide un manifeste brut (JSON lu) : schéma puis règles du catalogue. */
export function validateManifest(raw: unknown, ctx: ValidationContext): ValidationResult {
  const fallbackId =
    ctx.fileId ??
    (typeof raw === 'object' && raw !== null && typeof (raw as { id?: unknown }).id === 'string'
      ? (raw as { id: string }).id
      : '?');
  const parsed = manifestSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      id: fallbackId,
      errors: parsed.error.issues.map((i) => `${i.path.join('.') || '(racine)'} : ${i.message}`),
    };
  }
  const m = parsed.data;
  const errors: string[] = [];

  if (ctx.fileId !== undefined && ctx.fileId !== m.id) {
    errors.push(`id « ${m.id} » différent du nom de fichier « ${ctx.fileId} »`);
  }
  if (m.look.slot !== m.category) {
    errors.push(`look.slot « ${m.look.slot} » différent de category « ${m.category} »`);
  }
  if (!ctx.seasons.some((s) => s.id === m.season)) {
    errors.push(`saison inconnue « ${m.season} »`);
  }

  // Lot 5 : chaque Légendaire a son leitmotiv, et lui seul en a un.
  if (m.rarity === 'legendaire' && !m.leitmotiv) errors.push('légendaire sans leitmotiv');
  if (m.rarity !== 'legendaire' && m.leitmotiv) errors.push('leitmotiv réservé aux légendaires');

  // Prix : jamais de boîte opaque, et cohérence avec le type d'objet.
  if (m.isDefault) {
    if (m.price.jetons !== 0 || m.price.eclats !== null || m.limited || m.payingOnly) {
      errors.push('objet de base : gratuit (0 Jeton), ni limité ni payant');
    }
  } else if (m.included) {
    if (m.price.jetons !== null || m.price.eclats !== null || m.limited || m.payingOnly) {
      errors.push('objet inclus : sans prix, ni limité ni payant');
    }
  } else if (m.payingOnly) {
    if (m.price.jetons !== null || !m.price.eclats) {
      errors.push('objet payant : prix en Éclats seulement');
    }
  } else if (!m.price.jetons) {
    errors.push('objet vendu : prix en Jetons attendu');
  }

  // Budget propre de l'objet.
  const limits = budgetLimits(m.category, m.rarity);
  for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
    if (m.budget[key] > limits[key]) {
      errors.push(`budget.${key} ${m.budget[key]} au-delà de ${limits[key]} (${m.category})`);
    }
  }
  if (m.look.slot === 'aura' || m.look.slot === 'trail' || m.look.slot === 'finisher') {
    if (m.budget.particles < m.look.particles.count) {
      errors.push(
        `budget.particles ${m.budget.particles} < particules du look ${m.look.particles.count}`,
      );
    }
  }

  // Licences : procédural sans fichier, ou chaque fichier déclaré.
  if (m.licence.type === 'procedural' && m.assets.length > 0) {
    errors.push('licence procédurale mais des fichiers sont listés dans assets');
  }
  if (m.licence.type === 'assets' && m.assets.length === 0) {
    errors.push('licence « assets » sans fichier');
  }
  if (ctx.licensedAssets) {
    for (const a of m.assets) {
      if (!ctx.licensedAssets.has(a)) errors.push(`fichier « ${a} » absent de ASSETS_LICENCES.md`);
    }
  }

  // Kintsugi (Lot 4) : les veines sont un effet de prise des pièces d'échecs, déclaré comme tel.
  const veined =
    m.look.slot === 'chess-set' &&
    (m.look.white.veins !== undefined || m.look.black.veins !== undefined);
  if (m.look.slot === 'ludo-tokens' && m.look.mat.veins !== undefined) {
    errors.push('veines (kintsugi) réservées aux pièces d’échecs');
  }
  if (veined !== (m.effects.onCapture?.preset === 'kintsugi')) {
    errors.push('veines (kintsugi) et effet onCapture « kintsugi » vont ensemble');
  }

  // Mode réduit : chaque effet dit ce qu'il devient.
  for (const event of Object.keys(m.effects)) {
    if (!(event in m.reduced)) errors.push(`effet ${event} sans comportement en mode réduit`);
  }
  const particleSlot = m.category === 'aura' || m.category === 'trail' || m.category === 'finisher';
  if (particleSlot && Object.keys(m.effects).length === 0) {
    errors.push('effet sans événement déclencheur (effects vide)');
  }

  return errors.length ? { ok: false, id: m.id, errors } : { ok: true, manifest: m };
}

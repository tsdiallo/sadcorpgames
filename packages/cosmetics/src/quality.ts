import type { Manifest, MatStyle } from './schema';

/**
 * Règles de qualité tirées des objets réussis (plan du Lot 0, § 1). Ce sont des AVERTISSEMENTS :
 * les objets existants qui ne les respectent pas sont listés dans les tests (à reprendre au Lot 2),
 * mais aucun NOUVEL objet ne peut en ajouter.
 */

export interface QualityWarning {
  id: string;
  rule: 'contraste-cases' | 'emissif-sur-clair';
  message: string;
}

/** Luminance relative (WCAG 2) d'une couleur #rrggbb. */
export function luminance(hex: string): number {
  const v = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (v[0] ?? 0) + 0.7152 * (v[1] ?? 0) + 0.0722 * (v[2] ?? 0);
}

/** Rapport de contraste WCAG entre deux couleurs (1 à 21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

export const MIN_SQUARE_CONTRAST = 4.5;
/** Au-delà, une couleur est « claire » : un émissif dessus ne se lit pas (règle de Météore). */
const LIGHT_LUMINANCE = 0.4;
const VISIBLE_EMISSIVE = 0.25;

function emissiveOnLight(m: MatStyle): boolean {
  return (
    m.emissive !== undefined &&
    (m.emissiveIntensity ?? 0.3) >= VISIBLE_EMISSIVE &&
    m.color !== undefined &&
    luminance(m.color) > LIGHT_LUMINANCE
  );
}

export function qualityWarnings(m: Manifest): QualityWarning[] {
  const out: QualityWarning[] = [];
  const look = m.look;
  if (look.slot === 'chess-board') {
    const c = contrast(look.light, look.dark);
    if (c < MIN_SQUARE_CONTRAST) {
      out.push({
        id: m.id,
        rule: 'contraste-cases',
        message: `contraste des cases ${c.toFixed(2)} pour 1, minimum ${MIN_SQUARE_CONTRAST}`,
      });
    }
  }
  const lit =
    (look.slot === 'chess-set' && (emissiveOnLight(look.white) || emissiveOnLight(look.black))) ||
    (look.slot === 'ludo-tokens' && emissiveOnLight(look.mat)) ||
    (look.slot === 'dice' && look.glow !== undefined && luminance(look.body) > LIGHT_LUMINANCE);
  if (lit) {
    out.push({
      id: m.id,
      rule: 'emissif-sur-clair',
      message: 'lueur posée sur une couleur claire : elle ne se lit pas',
    });
  }
  return out;
}

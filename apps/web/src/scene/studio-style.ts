import { readJson, writeJson } from '../persist/storage';

const KEY = 'studio-style';

// Le premier choix de chaque liste est le style initial.
export const STUDIO_OPTIONS = {
  chess: [
    ['ebene', 'Ébène'],
    ['jade', 'Jade'],
    ['cosmos', 'Nuit polaire'],
    ['aurore', 'Aurore'],
    ['catalogue', 'Catalogue'],
  ],
  ludo: [
    ['pop', 'Pop'],
    ['terre', 'Bogolan'],
    ['astro', 'Orbite'],
    ['jardin', 'Sakura'],
    ['catalogue', 'Catalogue'],
  ],
  token: [
    ['pilote', 'Pilote'],
    ['orbite', 'Orbite'],
    ['prisme', 'Prisme'],
    ['lion', 'Lion'],
    ['fusee', 'Fusée'],
    ['lotus', 'Lotus'],
    ['catalogue', 'Catalogue'],
  ],
  angle: [
    [32, '32°'],
    [15, '15°'],
    [48, '48°'],
    ['classic', 'Vue classique'],
  ],
} as const;

export type StudioStyle = {
  -readonly [K in keyof typeof STUDIO_OPTIONS]: (typeof STUDIO_OPTIONS)[K][number][0];
};

function choice<T extends string | number>(
  options: readonly (readonly [T, string])[],
  value: unknown,
): T {
  return (options.find(([id]) => id === value) ?? options[0]!)[0];
}

export function getStudioStyle(): StudioStyle {
  const saved = readJson(KEY);
  const fields = saved && typeof saved === 'object' ? (saved as Record<string, unknown>) : {};
  return {
    chess: choice(STUDIO_OPTIONS.chess, fields.chess),
    ludo: choice(STUDIO_OPTIONS.ludo, fields.ludo),
    token: choice(STUDIO_OPTIONS.token, fields.token),
    angle: choice<StudioStyle["angle"]>(STUDIO_OPTIONS.angle, fields.angle),
  };
}

export function setStudioStyle(style: StudioStyle): boolean {
  return writeJson(KEY, style);
}

import { CanvasTexture, SRGBColorSpace } from 'three';
import { getStudioStyle } from '../scene/studio-style';
import { decorateBoard, STUDIO_BOARDS } from './studio-board';
import type { Color, Square } from '@jeux/chess-core';

/**
 * Géométrie de l'échiquier : une case = 1 unité, centre de l'échiquier à l'origine.
 * Colonne a → x = -3.5 … colonne h → x = +3.5 ; rangée 1 → z = +3.5 … rangée 8 → z = -3.5.
 * Les Blancs regardent depuis +Z.
 */
export const BORDER = 0.55;
export const BOARD_EXTENT = 8 + 2 * BORDER;

const FILES = 'abcdefgh';

export function squareToWorld(square: Square): { x: number; z: number } {
  const file = FILES.indexOf(square[0] ?? 'a');
  const rank = Number(square[1]);
  return { x: file - 3.5, z: 3.5 - (rank - 1) };
}

export function worldToSquare(x: number, z: number): Square | null {
  const file = Math.floor(x + 4);
  const rankIdx = Math.floor(4 - z);
  if (file < 0 || file > 7 || rankIdx < 0 || rankIdx > 7) return null;
  return `${FILES[file]}${rankIdx + 1}` as Square;
}

export const BOARD_COLORS = {
  light: '#d9c196',
  dark: '#8b6544',
  frame: '#3a2a1f',
  coords: '#eadbbd',
} as const;

const SIZE = 1024;

/**
 * Dessine l'échiquier (cases, cadre, coordonnées) dans un canvas 2D utilisé comme texture.
 * Haut du canvas = rangée 8 (côté -Z). Les lettres et chiffres sont retournés pour rester
 * lisibles depuis le camp qui a la vue.
 */
export function drawBoard(
  canvas: HTMLCanvasElement,
  options: {
    showCoordinates: boolean;
    viewFrom: Color;
    /** G7 : couleurs du plateau équipé (cosmétique). */
    colors?: { light: string; dark: string; frame: string } | null;
  },
): void {
  const style = options.colors ? 'catalogue' : getStudioStyle().chess;
  const palette = style === 'catalogue' ? BOARD_COLORS : STUDIO_BOARDS[style];
  const colors = options.colors ?? palette;
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const unit = SIZE / BOARD_EXTENT;
  const origin = BORDER * unit;

  ctx.fillStyle = colors.frame;
  ctx.fillRect(0, 0, SIZE, SIZE);
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      // row 0 = rangée 8 ; a8 est une case claire.
      ctx.fillStyle = (row + col) % 2 === 0 ? colors.light : colors.dark;
      ctx.fillRect(origin + col * unit, origin + row * unit, unit + 0.5, unit + 0.5);
    }
  }

  if (style !== 'catalogue') decorateBoard(ctx, style, unit, BORDER);
  if (!options.showCoordinates) return;
  ctx.fillStyle = palette.coords;
  ctx.font = `600 ${Math.round(unit * 0.3)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const flip = options.viewFrom === 'b';
  const glyph = (text: string, x: number, y: number): void => {
    ctx.save();
    ctx.translate(x, y);
    if (flip) ctx.rotate(Math.PI);
    ctx.fillText(text, 0, 0);
    ctx.restore();
  };
  const mid = BORDER * unit * 0.5;
  for (let i = 0; i < 8; i++) {
    const c = origin + (i + 0.5) * unit;
    const letter = FILES[i] ?? '';
    glyph(letter, c, SIZE - mid); // bas (côté rangée 1)
    glyph(letter, c, mid); // haut (côté rangée 8)
    const number = String(8 - i);
    glyph(number, mid, c); // gauche
    glyph(number, SIZE - mid, c); // droite
  }
}

export function createBoardTexture(canvas: HTMLCanvasElement): CanvasTexture {
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

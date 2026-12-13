import type { getStudioStyle } from '../scene/studio-style';

type Style = Exclude<ReturnType<typeof getStudioStyle>['chess'], 'catalogue'>;
type Context = CanvasRenderingContext2D;

export const STUDIO_BOARDS = {
  ebene: {
    light: '#e5c4a4',
    dark: '#805038',
    frame: '#482a20',
    coords: '#fff2d6',
    accent: '#e3a34b',
  },
  jade: {
    light: '#cddad2',
    dark: '#197b70',
    frame: '#18736b',
    coords: '#ffffff',
    accent: '#e5ab59',
  },
  cosmos: {
    light: '#c3d9ed',
    dark: '#335c8b',
    frame: '#0d2038',
    coords: '#e8faff',
    accent: '#8feaff',
  },
  aurore: {
    light: '#ffdfde',
    dark: '#a76cb0',
    frame: '#ffdbd9',
    coords: '#652435',
    accent: '#aa602b',
  },
} as const;

// Bruit déterministe : le veinage reste fixe quand on change de point de vue.
function grain(x: number, y: number): number {
  const h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  return (Math.imul(h ^ (h >>> 13), 1274126177) >>> 0) / 4294967296;
}

function noise(x: number, y: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const u = x - i;
  const v = y - j;
  const p = u * u * (3 - 2 * u);
  const q = v * v * (3 - 2 * v);
  const a = grain(i, j) * (1 - p) + grain(i + 1, j) * p;
  const b = grain(i, j + 1) * (1 - p) + grain(i + 1, j + 1) * p;
  return a * (1 - q) + b * q;
}

// Un seul calque de 320 × 320 conservé, sans texture GPU supplémentaire.
let cached: { style: Style; canvas: HTMLCanvasElement } | undefined;

function veins(style: 'jade' | 'ebene'): HTMLCanvasElement {
  if (cached?.style === style) return cached.canvas;
  const canvas = document.createElement('canvas');
  const size = 320;
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const pixels = ctx.createImageData(size, size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = i / size;
      const y = j / size;
      const k = (j * size + i) * 4;
      if (style === 'jade') {
        const warp = noise(x * 13, y * 17) + 0.32 * noise(x * 39, y * 51);
        const value = noise(x * 6 + warp, y * 9 + warp) + 0.19 * noise(x * 21, y * 29);
        const line = Math.max(0, 1 - Math.abs(value - 0.58) * 7);
        // Une même veine serpente sous les cases claires et foncées.
        const pale = i >= 20 && i < 300 && j >= 20 && j < 300 &&
          (Math.floor((i - 20) / 35) + Math.floor((j - 20) / 35)) % 2 === 0;
        pixels.data[k] = pale ? 73 : 181;
        pixels.data[k + 1] = pale ? 125 : 220;
        pixels.data[k + 2] = pale ? 112 : 174;
        pixels.data[k + 3] = line * (pale ? 48 : 91);
      } else {
        const wave = noise(x * 3, y * 8) * 4;
        const value = noise(x * 4, y * 117 + wave) + grain(i, j) * 0.18;
        pixels.data[k] = 100;
        pixels.data[k + 1] = 38;
        pixels.data[k + 2] = 6;
        pixels.data[k + 3] = value * value * 53;
      }
    }
  }
  ctx.putImageData(pixels, 0, 0);
  cached = { style, canvas };
  return canvas;
}

export function decorateBoard(ctx: Context, style: Style, unit: number, border: number): void {
  const { accent, frame } = STUDIO_BOARDS[style];
  const mid = border / 2;
  const width = 8 + 2 * border;
  ctx.save();
  ctx.scale(unit, unit);
  if (style === 'jade' || style === 'ebene') {
    ctx.drawImage(veins(style), 0, 0, width, width);
  }
  // Joint discret au bord des carreaux.
  ctx.strokeStyle = '#0a14211a';
  ctx.lineWidth = 0.008;
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 8; j++) {
      ctx.strokeRect(border + i, border + j, 1, 1);
    }
  }
  ctx.strokeStyle = accent;
  ctx.lineWidth = 0.026;
  for (const inset of [0.07, border - 0.043]) {
    ctx.strokeRect(inset, inset, width - 2 * inset, width - 2 * inset);
  }
  ctx.strokeStyle = '#162031b0';
  ctx.strokeRect(border - 0.013, border - 0.013, 8.026, 8.026);

  function disc(x: number, y: number, radius: number, fill: string | CanvasGradient): void {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  }
  function diamond(x: number, w: number, h: number, fill: string): void {
    ctx.beginPath();
    ctx.moveTo(x, mid - h);
    ctx.lineTo(x + w, mid);
    ctx.lineTo(x, mid + h);
    ctx.lineTo(x - w, mid);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  for (let side = 0; side < 4; side++) {
    if (style === 'ebene') {
      diamond(mid, 0.205, 0.205, accent);
      diamond(mid, 0.15, 0.15, frame);
      diamond(mid, 0.078, 0.078, accent);
    } else if (style === 'jade') {
      disc(mid, mid, 0.164, accent);
      disc(mid, mid, 0.126, '#113337');
      const gem = ctx.createRadialGradient(mid - 0.04, mid - 0.05, 0, mid, mid, 0.104);
      gem.addColorStop(0, '#d3ffe4');
      gem.addColorStop(0.35, '#47c9a9');
      gem.addColorStop(1, '#075143');
      disc(mid, mid, 0.104, gem);
    } else if (style === 'cosmos') {
      disc(mid, mid, 0.169, accent);
      disc(mid, mid, 0.145, frame);
      diamond(mid, 0.14, 0.048, accent);
      diamond(mid, 0.048, 0.14, accent);
    } else {
      for (let k = 0; k < 6; k++) {
        const a = (k * Math.PI) / 3;
        disc(mid + 0.102 * Math.cos(a), mid + 0.102 * Math.sin(a), 0.077, '#fffdf5');
      }
      disc(mid, mid, 0.066, accent);
    }
    for (let i = 1; i < 8; i++) {
      const x = border + i;
      if (style === 'ebene') diamond(x, 0.034, 0.075, accent);
      if (style === 'cosmos' || style === 'aurore') disc(x, mid, 0.032, accent);
      if (style === 'cosmos') {
        disc(x - 0.08, mid, 0.016, accent);
        disc(x + 0.08, mid, 0.016, accent);
      }
    }
    ctx.translate(width, 0);
    ctx.rotate(Math.PI / 2);
  }
  ctx.restore();
}

/** Les unités locales sont les cases du jeu. Tous les décors partagent les mêmes logements. */
export const palettes = {
  pop: { frame: '#4274bf', paper: '#fffaf0', rim: '#fffafa', star: '#4374bc' },
  terre: { frame: '#47281f', paper: '#fff0d6', rim: '#dda652', star: '#4b281f' },
  astro: { frame: '#08152a', paper: '#52698b', rim: '#a2edff', star: '#bbf5ff' },
  jardin: { frame: '#751f2b', paper: '#fff6e9', rim: '#e9b564', star: '#801f32' },
};

export type YardStyle = keyof typeof palettes;
type Ctx = CanvasRenderingContext2D;

export function studioYard(
  ctx: Ctx,
  style: YardStyle,
  team: string,
  label: string,
  facing: number,
  active: boolean,
): void {
  const { frame, rim } = palettes[style];
  const ivory = '#fff4df';
  const pop = style === 'pop';
  const astro = style === 'astro';
  const circle = (x: number, y: number, r: number, color: string) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  };
  const path = (color: string, ...coords: number[]) => {
    ctx.beginPath();
    for (let k = 0; k < coords.length; k += 2) {
      ctx.lineTo(coords[k] ?? 0, coords[k + 1] ?? 0);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  };
  const diamond = (x: number, y: number, w: number, h: number, color: string) =>
    path(color, x - w, y, x, y - h, x + w, y, x, y + h);
  const panel = (r: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(-r, -r, 2 * r, 2 * r);
  };
  const flower = (x: number, y: number, r: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = ivory;
    for (let i = 0; i < 5; i++) {
      ctx.rotate((2 * Math.PI) / 5);
      ctx.beginPath();
      ctx.ellipse(0, r / 2, r * 0.32, r / 2, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    circle(0, 0, r * 0.22, rim);
    ctx.restore();
  };

  if (pop) {
    ctx.fillStyle = team;
    ctx.beginPath();
    ctx.roundRect(-2.95, -2.95, 5.9, 5.9, 0.3);
    ctx.fill();
    circle(0, 0, 2.67, ivory);
    circle(0, 0, 2.53, team);
    circle(0, 0, 2.48, ivory);
    circle(0, 0, 0.84, team);
  } else if (astro) {
    panel(2.91, team);
    for (const [r, fill] of [[2.78, rim], [2.73, '#385172'], [2.59, frame]] as const) {
      const d = r - 0.65;
      path(fill, -d,-r, d,-r, r,-d, r,d, d,r, -d,r, -r,d, -r,-d);
    }
  } else {
    panel(2.89, rim);
    if (style === 'terre') {
      panel(2.84, frame);
      panel(2.45, ivory);
      panel(2.4, frame);
    }
    panel(style === 'terre' ? 2.35 : 2.83, team);
  }

  for (let q = 0; q < 4; q++) {
    ctx.rotate(Math.PI / 2);
    if (style === 'terre') {
      diamond(2.64, 2.64, 0.18, 0.18, rim);
      for (let k = -5; k <= 5; k++) {
        diamond(k * 0.44, 2.64, 0.2, 0.15, k % 2 ? '#c97639' : ivory);
        diamond(k * 0.44, 2.64, 0.09, 0.07, frame);
      }
      ctx.fillStyle = frame;
      ctx.fillRect(-0.4, 1.21, 0.8, 0.52);
      ctx.fillRect(-0.26, 1, 0.52, 0.94);
      diamond(0, 1.47, 0.39, 0.86, frame);
      diamond(0, 1.47, 0.33, 0.56, ivory);
      diamond(0, 1.47, 0.23, 0.4, frame);
      diamond(0, 1.47, 0.16, 0.29, rim);
      diamond(0, 1.47, 0.09, 0.16, team);
    } else if (style === 'jardin') {
      for (let row = 0; row < 2; row++) {
        for (let i = 0; i < 3 - row; i++) {
          for (const r of [0.4, 0.27]) {
            ctx.beginPath();
            ctx.arc((i - 1 + row / 2) * 0.8, 2.73 - row * 0.24, r, Math.PI, 2 * Math.PI);
            ctx.strokeStyle = r === 0.4 ? rim : ivory;
            ctx.lineWidth = 0.035;
            ctx.stroke();
          }
        }
      }
      path(frame, 1.35,2.77, 2.1,2.44, 2.58,2, 2.13,2.52, 1.57,2.77);
      flower(2.27, 2.29, 0.42);
      flower(1.66, 2.55, 0.22);
      flower(2.52, 1.77, 0.21);
      path(ivory, -0.16,1.28, 0.1,1.45, 0.02,1.69, -0.17,1.55);
      diamond(0.13, 1.12, 0.09, 0.16, rim);
    } else if (astro) {
      path(team, .4,.7, .7,.4, 1.94,.4, 2.36,.83, 2.36,1.91, 1.91,2.36, .83,2.36, .4,1.94);
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(s * 0.08, 0.81);
        ctx.lineTo(s * 0.19, 0.94);
        ctx.lineTo(s * 0.19, 1.55);
        ctx.lineTo(s * 0.09, 1.65);
        ctx.lineTo(s * 0.09, 2);
        ctx.lineWidth = 0.05;
        ctx.strokeStyle = team;
        ctx.stroke();
      }
      path(rim, -.18,2.3, 0,2.16, .18,2.3, .18,2.4, 0,2.27, -.18,2.4);
      circle(2.62, 2.62, 0.1, frame);
      circle(2.62, 2.62, 0.05, rim);
    } else {
      circle(2.5, 2.5, 0.18, ivory);
      circle(2.5, 2.5, 0.11, team);
      circle(0, 0.79, 0.22, team);
      circle(0, 2.35, 0.045, team);
      circle(1.25, 1.25, 1, team);
    }

    // Logements concentriques, même rayon sur les quatre plateaux.
    circle(1.25, 1.25, 0.82, rim);
    circle(1.25, 1.25, 0.76, pop ? '#80aeef' : frame);
    circle(1.25, 1.25, 0.69, team);
    circle(1.25, 1.25, 0.64, pop ? ivory : frame);
  }

  circle(0, 0, 0.62, rim);
  circle(0, 0, 0.55, frame);
  if (label) {
    ctx.rotate(-facing);
    ctx.fillStyle = '#fff';
    ctx.font = '800 0.57px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 0, 0.04);
    ctx.rotate(facing);
  }
  if (active) {
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 0.11;
    ctx.shadowColor = team;
    ctx.shadowBlur = 20;
    ctx.beginPath();
    ctx.roundRect(-2.88, -2.88, 5.76, 5.76, pop ? 0.3 : 0.09);
    ctx.stroke();
  }
}

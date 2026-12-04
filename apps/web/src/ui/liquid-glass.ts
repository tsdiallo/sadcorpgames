/**
 * Verre liquide (refonte UI, inspirée du « Liquid Glass » d'Apple et de sa reprise web Glisse ;
 * aucun code repris, réimplémenté en CSS et SVG). Les surfaces flottantes (barre de navigation,
 * pastilles, menu, dé) réfractent légèrement ce qu'elles recouvrent, avec un bord lumineux.
 *
 * - Partout : flou léger, saturation, reflet et liseré (CSS, classe `.lg`).
 * - Navigateurs qui acceptent un filtre SVG en `backdrop-filter` (Chromium) et appareil à
 *   pointeur fin : vraie réfraction, par un `feDisplacementMap` sur du bruit très doux. Classe
 *   `lg-refract` sur <html>. Jamais sur téléphone (coût GPU) ni en partie (le plateau 3D garde
 *   ses images), ni en mouvement réduit : le verre reste, la déformation non.
 */
const FILTER_ID = 'lg-refract';

/** La réfraction SVG peut-elle s'appliquer ici ? (fonction pure, testée) */
export function canRefract(env: {
  supportsUrlBackdrop: boolean;
  finePointer: boolean;
  reducedMotion: boolean;
}): boolean {
  return env.supportsUrlBackdrop && env.finePointer && !env.reducedMotion;
}

export function initLiquidGlass(): void {
  if (typeof document === 'undefined' || document.getElementById(FILTER_ID)) return;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.position = 'absolute';
  // Bruit très basse fréquence → déplacement doux, comme l'épaisseur irrégulière d'un verre.
  svg.innerHTML = `<filter id="${FILTER_ID}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
<feTurbulence type="fractalNoise" baseFrequency="0.006 0.009" numOctaves="2" seed="7" result="n"/>
<feGaussianBlur in="n" stdDeviation="2" result="s"/>
<feDisplacementMap in="SourceGraphic" in2="s" scale="26" xChannelSelector="R" yChannelSelector="G"/>
</filter>`;
  document.body.prepend(svg);

  const media = (q: string): MediaQueryList | null =>
    typeof matchMedia === 'function' ? matchMedia(q) : null;
  const fine = media('(pointer: fine)');
  const reduced = media('(prefers-reduced-motion: reduce)');
  const apply = (): void => {
    const on = canRefract({
      supportsUrlBackdrop:
        typeof CSS !== 'undefined' && CSS.supports('backdrop-filter', `url(#${FILTER_ID})`),
      finePointer: fine?.matches ?? false,
      reducedMotion: reduced?.matches ?? false,
    });
    document.documentElement.classList.toggle('lg-refract', on);
  };
  fine?.addEventListener('change', apply);
  reduced?.addEventListener('change', apply);
  apply();
}

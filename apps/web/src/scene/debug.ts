import { h } from '../ui/dom';

/**
 * Overlay de diagnostic, masqué par défaut, activé par `?debug=1` (et gardé pour la session ;
 * `?debug=0` le désactive). Affiche les FPS mesurés pendant les animations, la densité de pixels
 * et la mémoire GPU suivie par Three.js (géométries, textures) pour repérer une fuite.
 *
 * Le module de rendu (donc Three.js) n'est chargé que si l'overlay est actif : l'accueil reste
 * léger (section 4.5).
 */
const SESSION_KEY = 'boardgames:debug';

export async function initDebugOverlay(): Promise<void> {
  const param = new URLSearchParams(location.search).get('debug');
  try {
    if (param === '1') sessionStorage.setItem(SESSION_KEY, '1');
    if (param === '0') sessionStorage.removeItem(SESSION_KEY);
    if (sessionStorage.getItem(SESSION_KEY) !== '1') return;
  } catch {
    if (param !== '1') return;
  }
  const box = h('div', { class: 'debug-overlay', 'aria-hidden': 'true' });
  document.body.append(box);
  const { currentFps, rendererStats } = await import('./renderer');
  const { fxStats, MAX_SYSTEMS } = await import('./effects');
  window.setInterval(() => {
    const stats = rendererStats();
    const fps = currentFps();
    box.textContent = stats
      ? `FPS (animation) : ${fps ? fps.toFixed(0) : '–'} · densité ${stats.pixelRatio}${stats.degraded ? ' (plafonnée)' : ''} · géométries ${stats.geometries} · textures ${stats.textures} · appels ${stats.calls} · effets ${fxStats.running}/${MAX_SYSTEMS} (pic ${fxStats.peak}, ignorés ${fxStats.dropped}, particules ${fxStats.particles})`
      : 'Rendu 3D non démarré';
  }, 500);
}

import { cupPanel } from './cup';
import { readJson, writeJson } from '../persist/storage';
import type { ScreenFactory } from '../router';
import { h, replace } from '../ui/dom';
import { loadResults, matches, standings } from './tournament';

export const tournamentScreen: ScreenFactory = (root, { params }) => {
  const chess = params.get('jeu') !== 'ludo';
  const game = chess ? 'chess' : 'ludo';
  const key = 'tournoi-' + game;
  const scores = loadResults(readJson(key), chess);
  const board = h('section', { class: 'panel-box', 'aria-live': 'polite' });
  const warning = h('p', { role: 'alert' });
  const display = () => {
    const rows = standings(scores);
    const count = scores.filter(Boolean).length;
    replace(
      board,
      h('h2', {}, count === 6 ? 'Classement final' : 'Classement · ' + count + '/6'),
      ...rows.map(({ seat, played, points }) => {
        const rank = rows.findIndex((row) => row.points === points) + 1;
        const label = count === 6 && rank === 1 ? '🏆 ' : '';
        return h('p', {}, label + rank + '. J' + seat + ' · ' +
          points.toLocaleString('fr') + ' pt · ' + played + '/3 matchs');
      }),
    );
  };
  const save = () => {
    warning.textContent = writeJson(key, scores) ? '' : 'Stockage indisponible sur cet appareil.';
    display();
  };
  const fields = matches.map(([a, b], i) => {
    const select = h('select', {},
      h('option', { value: '' }, 'À jouer'),
      h('option', { value: 'first' }, 'Victoire J' + a),
      h('option', { value: 'second' }, 'Victoire J' + b),
      chess && h('option', { value: 'draw' }, 'Nulle'),
    );
    select.value = scores[i]!;
    select.onchange = () => {
      scores[i] = loadResults([select.value], chess)[0]!;
      save();
    };
    return select;
  });
  const reset = () => {
    if (!window.confirm('Effacer les résultats de ce tournoi local ?')) return;
    scores.fill('');
    fields.forEach((field) => { field.value = ''; });
    save();
  };
  display();
  replace(root, h('div', { class: 'page' },
    h('div', { class: 'page-header' },
      h('a', { class: 'btn', href: '/', 'data-link': true }, '← Accueil'),
      h('h1', {}, 'Tournois · ' + (chess ? 'Échecs' : 'Ludo'))),
    h('section', { class: 'panel-box' },
      h('a', { class: 'btn', 'data-link': true, href: chess ? '/tournoi?jeu=ludo' : '/tournoi' },
        chess ? 'Voir le Ludo' : 'Voir les échecs'),
      h('h2', {}, 'Tournoi local à quatre'),
      h('p', {}, 'Choisissez vos numéros de J1 à J4. Jouez en duel puis indiquez le résultat ici. ' +
        (chess ? 'Le premier joue les blancs. Une nulle vaut ½ point. ' : '') +
        'Une victoire vaut 1 point. Résultats sur cet appareil uniquement, sans récompenses.'),
      h('a', { class: 'btn btn-primary', href: '/' + game, 'data-link': true }, 'Configurer un duel')),
    cupPanel(game),
    warning, board,
    ...[0, 2, 4].map((start) => h('section', { class: 'panel-box' },
      h('h2', {}, 'Ronde ' + (start / 2 + 1)),
      ...[start, start + 1].map((i) => {
        const [a, b] = matches[i]!;
        return h('p', {}, h('label', {}, 'J' + a + ' contre J' + b + '  ', fields[i]));
      }))),
    h('button', { class: 'btn', onclick: reset }, 'Réinitialiser ce tournoi'),
  ));
  return { unmount: () => replace(root) };
};

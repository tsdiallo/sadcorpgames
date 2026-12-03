import type { ScreenFactory } from '../router';
import { h, replace } from '../ui/dom';
import { formatPrice, paymentsApi, type LegalInfo } from './api';

/**
 * Pages légales minimales (G8) : mentions légales, CGV / CGU, confidentialité.
 * BROUILLONS à faire relire par un conseil avant toute mise en ligne. L'identité de l'éditeur
 * vient de la configuration du serveur (LEGAL_*) ; à défaut, des emplacements entre crochets.
 */
type Kind = 'mentions' | 'cgv' | 'confidentialite';

const TITLES: Record<Kind, string> = {
  mentions: 'Mentions légales',
  cgv: 'Conditions générales de vente et d’utilisation',
  confidentialite: 'Politique de confidentialité',
};

const section = (title: string, ...paras: (string | Node)[]) =>
  h(
    'section',
    {},
    h('h2', {}, title),
    ...paras.map((p) => (typeof p === 'string' ? h('p', {}, p) : p)),
  );

function body(kind: Kind, info: LegalInfo): Node[] {
  const s = info.seller;
  switch (kind) {
    case 'mentions':
      return [
        section('Éditeur', `${s.publisher}`, `${s.address}`, `Contact : ${s.contactEmail}`),
        section('Hébergeur', s.host),
        section(
          'Logiciel',
          'Le code source est un logiciel libre distribué sous licence GNU GPL-3.0. Les composants tiers et leurs licences sont listés dans le fichier README du dépôt.',
        ),
      ];
    case 'cgv':
      return [
        h(
          'p',
          { class: 'notice' },
          'Brouillon à faire relire par un conseil avant la mise en ligne.',
        ),
        section(
          '1. Objet',
          `Les présentes conditions régissent l’utilisation du service de jeux en ligne édité par ${s.publisher} et la vente de lots d’Éclats, monnaie servant uniquement à obtenir des objets cosmétiques.`,
        ),
        section(
          '2. Compte',
          'La création d’un compte est ouverte à partir de 15 ans. Les achats avec de l’argent réel sont réservés aux personnes de 18 ans et plus, titulaires d’une adresse e-mail vérifiée.',
        ),
        section(
          '3. Monnaies et contenus',
          'Les Jetons se gagnent uniquement en jouant et ne s’achètent pas. Les Éclats se gagnent (succès) ou s’achètent par lots. Jetons et Éclats ne se convertissent pas entre eux ni en argent. Aucun objet ne donne d’avantage de jeu. Il n’existe aucun tirage au sort payant : chaque lot et chaque objet a un contenu et un prix affichés.',
        ),
        section(
          '4. Lots et prix',
          h(
            'ul',
            {},
            ...info.packs.map((p) => h('li', {}, `${p.label} : ${formatPrice(p.priceCents)} TTC`)),
          ),
          'Les prix sont indiqués en euros toutes taxes comprises. [Mentions de TVA et de facturation à compléter.]',
        ),
        section(
          '5. Paiement et livraison',
          'Le paiement s’effectue par carte sur la page sécurisée du prestataire de paiement ; aucune donnée de carte n’est conservée par l’éditeur. Les Éclats sont crédités dès la confirmation du paiement par le prestataire. Un reçu est disponible dans « Mes achats ».',
        ),
        section(
          '6. Droit de rétractation',
          'Les Éclats sont un contenu numérique fourni immédiatement. Avant le paiement, le client demande expressément cette exécution immédiate et reconnaît perdre son droit de rétractation, par une case à cocher distincte et non pré-cochée (code de la consommation, art. L. 221-28 13°). Le texte accepté est le suivant :',
          h('blockquote', {}, info.consent.text),
          'Le formulaire type de rétractation est joint à chaque reçu.',
        ),
        section(
          '7. Remboursements et réclamations',
          `Une demande de remboursement peut être faite depuis « Mes achats » ou à ${s.contactEmail}. En cas de remboursement ou de contestation bancaire, les Éclats du lot encore disponibles sont retirés ; pendant une contestation, les Éclats du compte sont gelés.`,
        ),
        section(
          '8. Médiation et droit applicable',
          '[Médiateur de la consommation à désigner.] Droit français. [Clause à compléter par un conseil.]',
        ),
      ];
    case 'confidentialite':
      return [
        h(
          'p',
          { class: 'notice' },
          'Brouillon à faire relire par un conseil avant la mise en ligne.',
        ),
        section('Responsable du traitement', `${s.publisher}, ${s.address} — ${s.contactEmail}`),
        section(
          'Données traitées',
          h(
            'ul',
            {},
            h('li', {}, 'Compte : pseudo, adresse e-mail, année de naissance, avatar, réglages.'),
            h('li', {}, 'Jeu : parties en ligne, coups, résultats, succès, soldes, objets.'),
            h(
              'li',
              {},
              'Achats : lot, montant, état, reçu, consentement (texte, version, date), tentatives refusées (motif). Aucune donnée de carte : elles restent chez le prestataire de paiement.',
            ),
            h('li', {}, 'Sécurité : sessions, journal des événements du compte.'),
          ),
        ),
        section(
          'Finalités et bases légales',
          'Fournir le service et les parties (exécution du contrat) ; vendre et rembourser les lots, tenir la comptabilité (contrat, obligation légale) ; prévenir la fraude et protéger les mineurs (intérêt légitime, obligation légale).',
        ),
        section(
          'Destinataires',
          'Prestataire de paiement, hébergeur, prestataire d’envoi d’e-mails, chacun pour sa seule mission. [Liste et localisation à compléter.]',
        ),
        section('Durées de conservation', '[À compléter : compte, pièces comptables, journaux.]'),
        section(
          'Vos droits',
          'Accès, rectification, effacement, portabilité, opposition, limitation. L’écran « Mon compte » permet d’exporter vos données et de supprimer votre compte. Vous pouvez aussi saisir la CNIL.',
        ),
        section(
          'Cookies',
          'Un seul cookie de session, nécessaire à la connexion. Aucun cookie publicitaire ni de mesure d’audience.',
        ),
      ];
  }
}

export const legalScreen =
  (kind: Kind): ScreenFactory =>
  (root) => {
    let disposed = false;
    const header = h(
      'header',
      { class: 'page-header' },
      h('a', { class: 'btn', href: '/', 'data-link': true }, '← Accueil'),
      h('h1', {}, TITLES[kind]),
    );
    replace(root, h('div', { class: 'page account legal' }, header, h('p', {}, 'Chargement…')));
    void paymentsApi.legal().then((r) => {
      if (disposed) return;
      replace(
        root,
        h(
          'div',
          { class: 'page account legal' },
          header,
          h(
            'article',
            { class: 'panel-box' },
            ...(r.ok
              ? body(kind, r.data)
              : [h('p', {}, 'Page indisponible : serveur injoignable.')]),
          ),
          h(
            'p',
            { class: 'muted' },
            h('a', { href: '/mentions-legales', 'data-link': true }, 'Mentions légales'),
            ' · ',
            h('a', { href: '/cgv', 'data-link': true }, 'CGV / CGU'),
            ' · ',
            h('a', { href: '/confidentialite', 'data-link': true }, 'Confidentialité'),
          ),
        ),
      );
    });
    return { unmount: () => (disposed = true) };
  };

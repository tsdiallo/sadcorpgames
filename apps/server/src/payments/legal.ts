/**
 * Identité de l'éditeur et textes légaux minimaux (G8). Aucune donnée réelle dans le dépôt :
 * les valeurs viennent de l'environnement (LEGAL_PUBLISHER, LEGAL_ADDRESS, LEGAL_CONTACT_EMAIL,
 * LEGAL_HOST) ; à défaut, des emplacements entre crochets, visibles, à remplir avant la mise en
 * ligne. Les CGV / CGU sont un brouillon à faire relire par un conseil.
 */
export interface LegalIdentity {
  publisher: string;
  address: string;
  contactEmail: string;
  host: string;
}

export function loadLegalIdentity(env: NodeJS.ProcessEnv = process.env): LegalIdentity {
  return {
    publisher: env['LEGAL_PUBLISHER']?.trim() || '[Nom de l’éditeur]',
    address: env['LEGAL_ADDRESS']?.trim() || '[Adresse postale de l’éditeur]',
    contactEmail: env['LEGAL_CONTACT_EMAIL']?.trim() || '[Adresse e-mail de contact]',
    host: env['LEGAL_HOST']?.trim() || '[Nom et adresse de l’hébergeur]',
  };
}

/**
 * Modèle de formulaire de rétractation (annexe à l'article R. 221-1 du code de la consommation,
 * directive 2011/83/UE, annexe I B), joint à chaque reçu (article L. 221-13).
 */
export function withdrawalForm(identity: LegalIdentity): string {
  return [
    'Modèle de formulaire de rétractation',
    '(Veuillez compléter et renvoyer le présent formulaire uniquement si vous souhaitez vous rétracter du contrat.)',
    `— À l’attention de ${identity.publisher}, ${identity.address}, ${identity.contactEmail} :`,
    '— Je/Nous (*) vous notifie/notifions (*) par la présente ma/notre (*) rétractation du contrat portant sur la vente du bien (*)/pour la prestation de services (*) ci-dessous :',
    '— Commandé le (*)/reçu le (*) :',
    '— Nom du (des) consommateur(s) :',
    '— Adresse du (des) consommateur(s) :',
    '— Signature du (des) consommateur(s) (uniquement en cas de notification du présent formulaire sur papier) :',
    '— Date :',
    '(*) Rayez la mention inutile.',
  ].join('\n');
}

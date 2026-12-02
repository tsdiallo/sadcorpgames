/**
 * Envoi d'e-mails transactionnels (lien magique, vérification d'adresse, réinitialisation).
 *
 * Le prestataire n'est pas encore choisi (point ouvert du cahier des charges) : l'interface est
 * isolée ici, sans aucune clé dans le dépôt. Deux implémentations :
 * - DevMailbox : garde les derniers messages EN MÉMOIRE et les expose sur /api/dev/mailbox pour
 *   les tests manuels. Refusée en production.
 * - DisabledMailer : n'envoie rien et le signale ; les parcours qui ont besoin d'un e-mail
 *   échouent alors proprement.
 * Rien n'est écrit dans les journaux (pas d'adresse, pas de lien).
 */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /** Lien d'action contenu dans le message (affiché à part dans la boîte de dev). */
  link: string;
}

export interface Mailer {
  readonly kind: 'dev' | 'none';
  send(message: MailMessage): Promise<void>;
}

export class MailUnavailableError extends Error {
  constructor() {
    super('Envoi d’e-mail indisponible : aucun prestataire configuré.');
    this.name = 'MailUnavailableError';
  }
}

export class DevMailbox implements Mailer {
  readonly kind = 'dev' as const;
  private readonly messages: (MailMessage & { at: string })[] = [];

  constructor(private readonly capacity = 50) {}

  send(message: MailMessage): Promise<void> {
    this.messages.unshift({ ...message, at: new Date().toISOString() });
    this.messages.length = Math.min(this.messages.length, this.capacity);
    return Promise.resolve();
  }

  /** Messages reçus, du plus récent au plus ancien ; filtrés par destinataire si fourni. */
  list(to?: string): readonly (MailMessage & { at: string })[] {
    const wanted = to?.trim().toLowerCase();
    return wanted ? this.messages.filter((m) => m.to.toLowerCase() === wanted) : this.messages;
  }
}

export class DisabledMailer implements Mailer {
  readonly kind = 'none' as const;
  send(): Promise<void> {
    return Promise.reject(new MailUnavailableError());
  }
}

export function createMailer(kind: 'dev' | 'none', production: boolean): Mailer {
  if (kind === 'dev' && production) {
    throw new Error('MAIL_TRANSPORT=dev est interdit en production.');
  }
  return kind === 'dev' ? new DevMailbox() : new DisabledMailer();
}

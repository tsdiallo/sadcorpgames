import type { createFriendsRoutes } from '../friends/routes.js';
import type { createInvitesRoutes } from '../invites/routes.js';

/**
 * Points d'extension de la couche comptes, remplis au démarrage par le serveur (index.ts) une
 * fois les salles et la présence créées : évite une dépendance circulaire entre modules.
 */
export interface AccountHooks {
  /** Routes /api/friends (G3). */
  friends?: ReturnType<typeof createFriendsRoutes>;
  /** Routes /api/invites (G4). */
  invites?: ReturnType<typeof createInvitesRoutes>;
  /** Un compte a modifié son profil (par ex. la visibilité de son statut). */
  onUserUpdated?: (userId: string) => void;
}

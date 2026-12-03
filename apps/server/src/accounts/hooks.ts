import type { createFriendsRoutes } from '../friends/routes.js';
import type { createGamesRoutes } from '../games/routes.js';
import type { createInvitesRoutes } from '../invites/routes.js';
import type { createCosmeticsRoutes } from '../cosmetics/routes.js';
import type { createRewardsRoutes } from '../rewards/routes.js';
import type { createPaymentsRoutes } from '../payments/routes.js';
import type { createAdminRoutes } from '../admin/routes.js';

/**
 * Points d'extension de la couche comptes, remplis au démarrage par le serveur (index.ts) une
 * fois les salles et la présence créées : évite une dépendance circulaire entre modules.
 */
export interface AccountHooks {
  /** Routes /api/friends (G3). */
  friends?: ReturnType<typeof createFriendsRoutes>;
  /** Routes /api/invites (G4). */
  invites?: ReturnType<typeof createInvitesRoutes>;
  /** Routes /api/games (G5 : historique, reprise, revisionnage). */
  games?: ReturnType<typeof createGamesRoutes>;
  /** Routes /api/rewards (G6 : soldes, succès). */
  rewards?: ReturnType<typeof createRewardsRoutes>;
  /** Routes /api/cosmetics (G7 : boutique, inventaire, équipement). */
  cosmetics?: ReturnType<typeof createCosmeticsRoutes>;
  /** Routes /api/payments (G8 : lots d'Éclats, reçus) ; le webhook est servi à part. */
  payments?: ReturnType<typeof createPaymentsRoutes>;
  /** Routes /api/admin (administration du déploiement de test). */
  admin?: ReturnType<typeof createAdminRoutes>;
  /** Catalogue public (sans compte) : GET /api/catalog. */
  publicCatalog?: () => Promise<unknown>;
  /** Un compte a modifié son profil (par ex. la visibilité de son statut). */
  onUserUpdated?: (userId: string) => void;
}

# Image du jeu : un seul processus Node sert le front, /health, le WebSocket /ws et l'API des
# comptes (/api/auth, /api/account), avec PostgreSQL (service « db » de docker-compose.yml).
# Pas de TLS ici : le déploiement public en WSS arrive en G2.

# --- Construction -------------------------------------------------------------------------
FROM node:24-alpine AS build
WORKDIR /app

# Dépendances d'abord (cache Docker) ; les scripts d'installation tournent plus bas.
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY apps/server/package.json apps/server/
COPY packages/chess-core/package.json packages/chess-core/
COPY packages/ludo-core/package.json packages/ludo-core/
COPY packages/protocol/package.json packages/protocol/
COPY packages/cosmetics/package.json packages/cosmetics/
RUN npm ci --ignore-scripts

COPY . .
# prebuild du front : copie du moteur Stockfish dans public/stockfish/
RUN npm run build -w @jeux/web && npm run build -w @jeux/server

# --- Exécution ----------------------------------------------------------------------------
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0 \
    WEB_DIST=/app/web
COPY --from=build /app/apps/server/dist/server.mjs ./server.mjs
COPY --from=build /app/apps/server/dist/licenses ./licenses
# Cosmétiques : manifestes JSON, saisons et licences, lus au démarrage (à côté de server.mjs).
COPY --from=build /app/apps/server/dist/cosmetics ./cosmetics
# Argon2id : seul module natif, laissé hors du bundle (binaire musl installé par npm ci).
COPY --from=build /app/node_modules/@node-rs ./node_modules/@node-rs
COPY --from=build /app/apps/web/dist ./web
COPY COPYING.txt ./
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/health || exit 1
CMD ["node", "server.mjs"]

# Image du jeu pour un usage local / LAN (étape E) : un seul processus Node sert le front,
# /health et le WebSocket /ws. Pas de TLS : déploiement public en WSS hors périmètre.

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
COPY --from=build /app/apps/server/dist/server.cjs ./server.cjs
COPY --from=build /app/apps/web/dist ./web
COPY COPYING.txt ./
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/health || exit 1
CMD ["node", "server.cjs"]

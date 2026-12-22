# syntax=docker/dockerfile:1

# Image de production de l'API KoraHire (AdonisJS).
#
# Étapes :
#   1. deps    — dépendances complètes via bun (bun.lock fait foi)
#   2. build   — compilation TypeScript (`node ace build`) + dépendances de prod
#   3. runtime — image minimale Node qui ne contient que le build et ses dépendances
#
# Bun sert à l'installation et au build (comme npm dans le guide Tenkai) ;
# le serveur tourne ensuite avec Node, comme le recommande AdonisJS.

ARG NODE_VERSION=24
ARG BUN_VERSION=1.4.3

# ---------------------------------------------------------------------------
# 1. Dépendances
# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS deps

ARG BUN_VERSION

# Outils de compilation : filet de sécurité si un module natif n'a pas de
# binaire précompilé pour cette plateforme (better-sqlite3 notamment).
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates python3 make g++ \
  && rm -rf /var/lib/apt/lists/* \
  && npm install --global bun@${BUN_VERSION}

WORKDIR /app

# Couche de cache : elle ne bouge que si les manifestes changent.
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

# ---------------------------------------------------------------------------
# 2. Compilation
# ---------------------------------------------------------------------------
FROM deps AS build

COPY . .

# `node ace build` produit le dossier build/ (JS compilé, ace.js, etc.).
RUN bun run build

# Dépendances de production uniquement, installées dans build/ : l'image
# finale n'embarque pas ESLint, Prettier ni hot-hook (Bun réinstalle
# toutefois certaines peer dependencies du build).
COPY bun.lock build/bun.lock
RUN cd build && bun install --production --frozen-lockfile

# ---------------------------------------------------------------------------
# 3. Image finale
# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS runtime

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    LOG_LEVEL=info \
    SESSION_DRIVER=cookie \
    DB_CONNECTION=postgres \
    TZ=UTC

WORKDIR /app

# tini sert de PID 1 pour propager correctement SIGTERM au process Node.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*

COPY --from=build /app/build ./

# Le disque `fs` d'AdonisJS écrit dans storage/ et les uploads passent par
# tmp/. On les crée et on donne la main à l'utilisateur non-root.
RUN mkdir -p storage tmp \
  && chown -R node:node storage tmp

USER node

EXPOSE 8080

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "bin/server.js"]

# Stage 1: Build TypeScript server
FROM node:22-alpine AS builder
WORKDIR /app

COPY server/package.json server/package-lock.json ./server/
RUN cd server && npm ci

COPY shared/adapters ./shared/adapters
COPY server/tsconfig.json ./server/tsconfig.json
COPY server/src ./server/src
RUN cd server && npm run build

# Stage 2: Minimal production runtime (Node 22 built-in node:sqlite, zero native addons)
FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    PORT=8787 \
    DB_PATH=/app/data/stamp.db

COPY server/package.json server/package-lock.json ./server/
RUN cd server && npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/server/dist ./server/dist

RUN mkdir -p /app/data && chown -R node:node /app
USER node

EXPOSE 8787
CMD ["node", "server/dist/server/src/index.js"]

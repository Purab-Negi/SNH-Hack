# Continuum: one Node process serves the app, the sync WebSocket and the REST API.
# Build:  docker build -t continuum .
# Run:    docker run -p 8787:8787 -v continuum-data:/data continuum

# ---- build the client bundle
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npx vite build

# ---- runtime: server source (Node runs TypeScript natively) + built client + production deps only
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8787 \
    CONTINUUM_DATA=/data
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY shared ./shared
COPY --from=build /app/dist ./dist
# Accounts and workspace logs live here: mount a persistent volume or disk at /data.
RUN mkdir -p /data
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:${PORT}/api/health || exit 1
CMD ["node", "server/main.ts"]

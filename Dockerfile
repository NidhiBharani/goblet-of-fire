# Every TypeScript service. Each has its own target: api, gateway, egress-proxy,
# canned-model and web.

FROM node:26.15.1-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS node

FROM node AS build
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# package.json holds the pnpm version, so it is typed once.
RUN npm install --global "$(node -p "require('./package.json').packageManager")"
COPY apps/api/package.json apps/api/prisma.config.ts apps/api/
COPY apps/api/prisma apps/api/prisma
COPY apps/gateway/package.json apps/gateway/
COPY apps/egress-proxy/package.json apps/egress-proxy/
COPY apps/canned-model/package.json apps/canned-model/
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
COPY packages/testing/package.json packages/testing/
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages/contracts packages/contracts
COPY apps apps
RUN pnpm --recursive build \
  && pnpm --filter @goblet/api deploy --legacy --prod /out/api \
  && pnpm --filter @goblet/gateway deploy --legacy --prod /out/gateway \
  && pnpm --filter @goblet/egress-proxy deploy --legacy --prod /out/egress-proxy \
  && pnpm --filter @goblet/canned-model deploy --legacy --prod /out/canned-model

# What setup reads of each harness's folder: its manifest, and the tasks tests drive it with.
FROM node AS harnesses
COPY python/harnesses /harnesses
RUN find /harnesses -type f ! -name manifest.json ! -name test-tasks.json ! -name capabilities.json ! -name kit-results.json ! -name normalization.json -delete

FROM node AS api
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out/api ./
COPY --from=harnesses /harnesses ./harnesses
COPY docs/reference/capability-map ./capability-map
USER node
CMD ["node", "dist/main.js"]

FROM node AS gateway
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out/gateway ./
USER node
CMD ["node", "dist/main.js"]

FROM node AS egress-proxy
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out/egress-proxy ./
USER node
CMD ["node", "dist/main.js"]

FROM node AS canned-model
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out/canned-model ./
# Each harness's own scripts, in one folder: a script's name starts with its harness's.
COPY python/harnesses/*/scripts/*.json ./harness-scripts/
USER node
# Here and not in compose.yaml, because the adapter test kit runs this image without Compose.
HEALTHCHECK --interval=5s --timeout=3s --retries=12 --start-period=30s --start-interval=500ms \
  CMD ["node", "--eval", "if (!(await fetch('http://127.0.0.1:3000/health')).ok) process.exit(1)"]
CMD ["node", "dist/main.js"]

FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 AS web
COPY apps/web/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/web/dist /srv
USER nobody

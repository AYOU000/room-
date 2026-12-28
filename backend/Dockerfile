# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
FROM base AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=secret,id=proxy_ca \
    if [ -f /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    npm ci --strict-ssl=true --no-audit --no-fund
# One build step avoids duplicating node_modules on VFS-based runners.
RUN --mount=type=bind,target=/source \
    cp -R /source/prisma /source/scripts /source/src /source/tsconfig.json . && \
    npm run db:generate && npm run build && rm -rf src tsconfig.json

FROM base
ENV NODE_ENV=production PORT=4000
WORKDIR /app
COPY --from=build --chown=node:node /app/ ./
USER node
EXPOSE 4000
CMD ["node", "dist/index.js"]

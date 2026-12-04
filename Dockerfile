# syntax=docker/dockerfile:1
#
# Azure Key Vault Explorer: React Router app on Node, nothing else.
#
# You sign in inside the app ("Sign in with Microsoft", the same browser flow as
# `az login`); no Azure CLI is needed in the image or on your machine. The
# sign-in (token cache), saved secret lists and recent vaults live in the /data
# volume. Publish the port on 127.0.0.1 only, and open the app via localhost:
# Microsoft returns you to http://localhost:<port> after signing in.
#
#   docker run -d -p 127.0.0.1:4280:3000 -v kv-explorer-data:/data <image>
#
# Multi-platform: the JavaScript build is architecture-independent (no native
# addons in production dependencies), so it runs once on the build machine's
# own platform; only the final stage is per target platform.

ARG NODE_VERSION=26
ARG PNPM_VERSION=12.23.0

# --- build (on the build machine's platform) ---------------------------------
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-trixie-slim AS build
ARG PNPM_VERSION
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm run build \
 && rm -rf node_modules \
 && pnpm install --frozen-lockfile --prod

# --- runtime -----------------------------------------------------------------
FROM node:${NODE_VERSION}-alpine

WORKDIR /app
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build ./build

ENV NODE_ENV=production \
    PORT=3000 \
    # Sign-in, saved secret lists and recent vaults: mount a volume at /data.
    KEYVAULT_CACHE_DIR=/data/keyvault

VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD node -e "fetch('http://localhost:'+process.env.PORT+'/').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

CMD ["node", "node_modules/@react-router/serve/bin.cjs", "build/server/index.js"]
